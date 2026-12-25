import { designReady } from "@/lib/design-ready";
import { randomUUID } from "node:crypto";
import type { Payload, PayloadRequest } from "payload";
import {
  calculateCart,
  verifyPayment,
  verifyPaymentIdentity,
  assert,
  relationID,
  isAdmin,
  PaymentStatusError,
  type Actor,
  type ID,
  type RecordData,
} from "@/lib/domain";
import { transaction, lockTransaction } from "@/lib/transactions";
import { notify } from "./notifications";
import { paystack } from "@/lib/paystack";
import {
  assertOrderPaymentMode,
  assertPaymentsConfigured,
  assertProviderMode,
  paymentMode,
  paystackCheckoutURL,
} from "@/lib/payment-config";
export async function grant(
  payload: Payload,
  owner: ID,
  item: { product?: ID; course?: ID; file?: ID },
  order: ID | undefined,
  req: PayloadRequest,
) {
  const key =
    owner +
    ":" +
    (item.product ? "product:" + item.product : "course:" + item.course);
  const existing = await payload.find({
    collection: "entitlements",
    where: { key: { equals: key } },
    limit: 1,
    overrideAccess: true,
    req,
  });
  const data = {
    owner,
    product: item.product,
    course: item.course,
    files: item.file ? [item.file] : [],
    order,
    active: true,
  };
  if (existing.docs[0])
    await payload.update({
      collection: "entitlements",
      id: existing.docs[0].id,
      data,
      overrideAccess: true,
      req,
    });
  else
    await payload.create({
      collection: "entitlements",
      data: { key, ...data },
      overrideAccess: true,
      req,
    });
  if (item.course) {
    const enrollmentKey = owner + ":" + item.course;
    const found = await payload.find({
      collection: "enrollments",
      where: { key: { equals: enrollmentKey } },
      limit: 1,
      overrideAccess: true,
      req,
    });
    if (!found.totalDocs)
      await payload.create({
        collection: "enrollments",
        data: { key: enrollmentKey, owner, course: item.course },
        overrideAccess: true,
        req,
      });
  }
}
async function complete(
  payload: Payload,
  order: RecordData,
  req: PayloadRequest,
) {
  if (["paid", "refund-pending", "refunded"].includes(order.paymentStatus))
    return order;
  assert(
    ["pending", "cancelled"].includes(order.paymentStatus),
    "This order cannot be fulfilled.",
    409,
  );
  const items = order.items || [];
  const physical = items.filter((item: any) => item.type === "physical");
  const stock = await Promise.all(
    physical.map((item: any) =>
      payload.findByID({
        collection: "products",
        id: relationID(item.product)!,
        overrideAccess: true,
        req,
      }),
    ),
  );
  const needsAttention =
    !order.stockReserved &&
    physical.some(
      (item: any, index: number) => (stock[index].stock || 0) < item.quantity,
    );
  for (const item of items) {
    if (item.type === "physical" && !order.stockReserved && !needsAttention) {
      const product = await payload.findByID({
        collection: "products",
        id: relationID(item.product)!,
        overrideAccess: true,
        req,
      });
      assert(
        (product.stock || 0) >= item.quantity,
        "Payment received, but stock needs staff attention. Please contact PANS.",
        409,
      );
      await payload.update({
        collection: "products",
        id: product.id,
        data: { stock: (product.stock || 0) - item.quantity },
        overrideAccess: true,
        req,
        context: { system: true },
      });
    }
    if (item.type !== "physical")
      await grant(
        payload,
        relationID(order.owner)!,
        {
          product: relationID(item.product),
          course: relationID(item.course),
          file: relationID(item.file),
        },
        order.id,
        req,
      );
  }
  const result = await payload.update({
    collection: "orders",
    id: order.id,
    data: {
      paymentStatus: "paid",
      stockReserved: physical.length > 0 && !needsAttention,
      fulfilment: needsAttention
        ? "needs-attention"
        : items.some((x: any) => x.type === "physical")
          ? "pending"
          : "complete",
    },
    overrideAccess: true,
    req,
  });
  // Remove only purchased quantities, exactly once. Reopening an old order must
  // never empty a customer's current basket. Use the basket writer's lock too.
  // This lock is acquired by transaction() on the same database transaction.
  await removePurchasedBasketItems(payload, order, req);
  await payload.create({
    collection: "audit-log",
    data: {
      action: "payment-confirmed",
      collection: "orders",
      record: String(order.id),
    },
    overrideAccess: true,
    context: { skipAudit: true },
    req,
  });
  await notify(
    payload,
    relationID(order.owner)!,
    "Your PANS order is confirmed",
    needsAttention
      ? "Your payment has been received. The PANS team will contact you about availability of your physical items. Digital purchases are available in your account."
      : "Your payment has been confirmed. Your purchases are available in your account.",
    "/account/orders/" + order.id,
    req,
  );
  return result;
}

async function removePurchasedBasketItems(
  payload: Payload,
  order: RecordData,
  req: PayloadRequest,
) {
  const owner = relationID(order.owner)!;
  await lockTransaction(payload, req, "basket:" + owner);
  const found = await payload.find({
    collection: "carts",
    where: { owner: { equals: owner } },
    limit: 1,
    depth: 0,
    overrideAccess: true,
    req,
  });
  const cart = found.docs[0];
  if (!cart) return;
  const items = (cart.items || []).flatMap((line) => {
    const purchased = order.items.find(
      (item: any) => relationID(item.product) === relationID(line.product),
    );
    const quantity = line.quantity - (purchased?.quantity || 0);
    return quantity > 0
      ? [{ product: relationID(line.product)!, quantity }]
      : [];
  });
  await payload.update({
    collection: "carts",
    id: cart.id,
    data: { items },
    overrideAccess: true,
    req,
  });
}
export async function checkout(
  payload: Payload,
  user: Actor,
  input: { items: { product: ID; quantity: number }[]; expectedTotal?: number },
) {
  assert(input.items?.length, "Your basket is empty.");
  const products = await payload.find({
    collection: "products",
    where: { id: { in: input.items.map((x) => x.product) } },
    limit: 40,
    depth: 0,
    overrideAccess: false,
    user: user as any,
  });
  if (products.docs.some((product) => product.price > 0))
    assertPaymentsConfigured();
  const order = await transaction(payload, "checkout", async (req) => {
    const latest = await payload.find({
      collection: "products",
      where: { id: { in: input.items.map((x) => x.product) } },
      limit: 40,
      depth: 0,
      overrideAccess: true,
      req,
    });
    const orders = await payload.find({
      collection: "orders",
      where: {
        and: [
          { owner: { equals: user.id } },
          { paymentStatus: { equals: "pending" } },
          {
            reservationExpiresAt: {
              greater_than: new Date().toISOString(),
            },
          },
        ],
      },
      limit: 100,
      depth: 0,
      overrideAccess: true,
      req,
    });
    const same = orders.docs.find(
      (o: any) =>
        o.reference.startsWith("PANS-" + paymentMode() + "-") &&
        JSON.stringify(
          o.items.map((x: any) => [relationID(x.product), x.quantity]).sort(),
        ) ===
          JSON.stringify(
            input.items.map((x) => [x.product, x.quantity]).sort(),
          ),
    );
    if (same) {
      assert(
        input.expectedTotal === undefined || same.total === input.expectedTotal,
        "Your existing order has a different total. Review it in your orders before paying.",
        409,
      );
      return same;
    }
    assert(
      orders.totalDocs < 10,
      "You have several unfinished orders. Check your orders before starting another payment.",
      409,
    );
    const cart = calculateCart(latest.docs as RecordData[], input.items);
    assert(
      input.expectedTotal === undefined || input.expectedTotal === cart.total,
      "A product price has changed. Refresh your basket and review the total before paying.",
      409,
    );
    if (cart.total > 0) assertPaymentsConfigured();
    for (const item of cart.items) {
      if (item.type !== "physical") {
        const owned = await payload.find({
          collection: "entitlements",
          where: {
            and: [
              { owner: { equals: user.id } },
              { active: { equals: true } },
              {
                or: [
                  { product: { equals: item.product } },
                  ...(item.course ? [{ course: { equals: item.course } }] : []),
                ],
              },
            ],
          },
          limit: 1,
          depth: 0,
          overrideAccess: true,
          req,
        });
        if (owned.docs[0]) {
          const previous = relationID(owned.docs[0].order);
          if (cart.items.length === 1 && previous)
            return payload.findByID({
              collection: "orders",
              id: previous,
              depth: 0,
              overrideAccess: true,
              req,
            });
          assert(
            false,
            "You already have access to " +
              item.title +
              ". Remove it from your basket.",
          );
        }
      }
      if (item.type === "course") {
        if (
          latest.docs.find((p) => p.id === item.product)?.slug === "web-design"
        ) {
          assert(
            item.course &&
              (await designReady(payload, Number(item.course), req)),
            "This course is not ready for enrolment yet.",
          );
          continue;
        }
        const count = await payload.count({
          collection: "lessons",
          where: {
            and: [
              { course: { equals: item.course } },
              { _status: { equals: "published" } },
              { reviewStatus: { equals: "approved" } },
            ],
          },
          overrideAccess: true,
          req,
        });
        assert(
          count.totalDocs > 0,
          "This course is not ready for enrolment yet.",
        );
      }
    }
    for (const line of cart.items) {
      if (line.type === "physical") {
        const product = latest.docs.find((p) => p.id === line.product)!;
        await payload.update({
          collection: "products",
          id: product.id,
          data: { stock: (product.stock || 0) - line.quantity },
          overrideAccess: true,
          req,
          context: { system: true },
        });
      }
    }
    const created = await payload.create({
      collection: "orders",
      data: {
        owner: user.id,
        reference: "PANS-" + paymentMode() + "-" + randomUUID(),
        customerEmail: user.email!,
        ...cart,
        stockReserved: true,
        reservationExpiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
      },
      overrideAccess: true,
      req,
    });
    if (cart.total === 0) return complete(payload, created as RecordData, req);
    return created;
  });
  return transaction(payload, "checkout", async (req) => {
    // Re-read after taking the cross-process lock: two concurrent checkout
    // requests must not initialize the same order twice or use cancelled stock.
    const current = await payload.findByID({
      collection: "orders",
      id: order.id,
      depth: 0,
      overrideAccess: true,
      req,
    });
    if (current.paymentStatus === "paid")
      return { redirect: "/account/orders/" + current.id };
    assert(
      current.paymentStatus === "pending",
      "This order is no longer available for payment.",
      409,
    );
    assertOrderPaymentMode(current);
    assertPaymentsConfigured();
    assert(
      current.reservationExpiresAt &&
        new Date(current.reservationExpiresAt).getTime() > Date.now(),
      "This order reservation has expired. Check your orders before trying again.",
      409,
    );
    if (current.checkoutURL)
      return { redirect: paystackCheckoutURL(current.checkoutURL) };
    const response = await paystack("/transaction/initialize", "POST", {
      email: current.customerEmail,
      amount: current.total,
      currency: "NGN",
      reference: current.reference,
      callback_url: new URL(
        "/payment/return",
        process.env.NEXT_PUBLIC_SERVER_URL || "http://localhost:3000",
      ).href,
      metadata: { order_id: current.id },
    });
    const checkoutURL = paystackCheckoutURL(response.authorization_url);
    await payload.update({
      collection: "orders",
      id: order.id,
      data: { checkoutURL },
      overrideAccess: true,
      req,
    });
    return { redirect: checkoutURL };
  });
}
export async function confirmPayment(
  payload: Payload,
  reference: string,
  user?: Actor,
) {
  const found = await payload.find({
    collection: "orders",
    where: { reference: { equals: reference } },
    limit: 1,
    depth: 0,
    overrideAccess: true,
  });
  const order = found.docs[0];
  assert(order, "This order is not available.", 404);
  if (user)
    assert(
      String(relationID(order.owner)) === String(user.id),
      "This order is not available.",
      404,
    );
  assertOrderPaymentMode(order);
  if (
    ["paid", "refund-pending", "refunded"].includes(order.paymentStatus || "")
  )
    return order;
  const payment = await paystack(
    "/transaction/verify/" + encodeURIComponent(reference),
  );
  assertProviderMode(payment);
  verifyPaymentIdentity(order as RecordData, payment);
  if (payment.status !== "success")
    throw new PaymentStatusError(payment.status);
  verifyPayment(order as RecordData, payment);
  assert(
    Number.isSafeInteger(payment.id) && payment.id > 0,
    "The provider transaction could not be verified.",
    409,
  );
  return transaction(payload, "checkout", async (req) => {
    const latest = await payload.findByID({
      collection: "orders",
      id: order.id,
      depth: 0,
      overrideAccess: true,
      req,
    });
    assert(
      !latest.providerID || latest.providerID === String(payment.id),
      "The provider transaction does not match this order.",
      409,
    );
    if (payment.id)
      await payload.update({
        collection: "orders",
        id: latest.id,
        data: { providerID: String(payment.id) },
        overrideAccess: true,
        req,
      });
    return complete(payload, latest as RecordData, req);
  });
}
export async function cancelOrder(
  payload: Payload,
  user: Actor,
  id: ID,
  expired = false,
) {
  return transaction(payload, "checkout", async (req) => {
    const order = await payload.findByID({
      collection: "orders",
      id,
      depth: 0,
      overrideAccess: true,
      req,
    });
    assert(
      String(relationID(order.owner)) === String(user.id),
      "This order is not available.",
      403,
    );
    assert(
      order.paymentStatus === "pending",
      "Only an unpaid order can be cancelled.",
      409,
    );
    assertOrderPaymentMode(order);
    if (order.total > 0) {
      const payment = await paystack(
        "/transaction/verify/" + encodeURIComponent(order.reference),
      );
      assertProviderMode(payment);
      verifyPaymentIdentity(order as RecordData, payment);
      if (payment.status === "success") {
        verifyPayment(order as RecordData, payment);
        assert(
          Number.isSafeInteger(payment.id) &&
            payment.id > 0 &&
            (!order.providerID || order.providerID === String(payment.id)),
          "The provider transaction does not match this order.",
          409,
        );
        await payload.update({
          collection: "orders",
          id: order.id,
          data: { providerID: String(payment.id) },
          overrideAccess: true,
          req,
        });
        await complete(payload, order as RecordData, req);
        return {
          message:
            "Payment was already received. Your order has been confirmed.",
        };
      }
      assert(
        expired ||
          !["ongoing", "pending", "processing", "queued"].includes(
            payment.status,
          ),
        "Payment is still processing. Please check again shortly.",
        409,
      );
    }
    if (order.stockReserved)
      for (const item of order.items || []) {
        if (item.type === "physical") {
          const p = await payload.findByID({
            collection: "products",
            id: relationID(item.product)!,
            overrideAccess: true,
            req,
          });
          await payload.update({
            collection: "products",
            id: p.id,
            data: { stock: (p.stock || 0) + item.quantity },
            overrideAccess: true,
            req,
            context: { system: true },
          });
        }
      }
    await payload.update({
      collection: "orders",
      id,
      data: {
        paymentStatus: "cancelled",
        fulfilment: "cancelled",
        stockReserved: false,
      },
      overrideAccess: true,
      req,
    });
    return { message: "Your order has been cancelled." };
  });
}
export async function issueRefund(payload: Payload, user: Actor, id: ID) {
  assert(
    isAdmin(user),
    "Administrator access is required to issue a refund.",
    403,
  );
  const request = await transaction(payload, "checkout", async (req) => {
    const order = await payload.findByID({
      collection: "orders",
      id,
      depth: 0,
      overrideAccess: true,
      req,
    });
    assertOrderPaymentMode(order);
    assertPaymentsConfigured();
    if (["refund-pending", "refunded"].includes(order.paymentStatus || ""))
      return { order, submit: false };
    assert(
      order.paymentStatus === "paid" && order.total > 0,
      "Only a paid order can be refunded.",
      409,
    );
    await payload.update({
      collection: "orders",
      id,
      data: { paymentStatus: "refund-pending" },
      overrideAccess: true,
      req,
    });
    // Commit the intent BEFORE contacting Paystack. A crash or timeout must
    // never roll this back to paid and invite a second independent refund.
    await payload.create({
      collection: "audit-log",
      data: {
        actor: user.id,
        action: "refund-requested",
        collection: "orders",
        record: String(id),
      },
      overrideAccess: true,
      context: { skipAudit: true },
      req,
    });
    await notify(
      payload,
      relationID(order.owner)!,
      "Your refund has been requested",
      "The PANS team has requested your refund. Your order will be updated after the payment provider confirms it.",
      "/account/orders/" + id,
      req,
    );
    return { order, submit: true };
  });
  if (request.order.paymentStatus === "refunded")
    return { message: "This refund is already confirmed." };
  const alreadySubmitted = request.submit
    ? false
    : await reconcileOrderRefund(payload, request.order);
  if (!alreadySubmitted) {
    try {
      await paystack("/refund", "POST", {
        transaction: request.order.reference,
        amount: request.order.total,
        currency: request.order.currency,
        reference: refundReference(request.order),
      });
    } catch {
      // An uncertain outcome is retained durably and reconciled by reference.
      // Never create a new refund reference or assume a timeout means failure.
      payload.logger.warn(
        "Refund submission needs reconciliation; the request remains pending.",
      );
    }
  }
  await reconcileOrderRefund(payload, request.order).catch(() => {
    payload.logger.warn(
      "Refund status could not be reconciled; it remains pending.",
    );
  });
  return {
    message:
      "The refund request is recorded. Check its provider status before taking further action.",
    redirect: "/admin/collections/orders/" + id,
  };
}

function refundReference(order: { id?: number; reference?: unknown }) {
  assert(
    typeof order.reference === "string" &&
      /^[a-zA-Z0-9_-]{1,52}$/.test(order.reference),
    "The order refund reference is invalid.",
    409,
  );
  return "PANS-REFUND-" + order.reference;
}

export async function reconcileOrderRefund(
  payload: Payload,
  order: RecordData,
) {
  assertOrderPaymentMode(order);
  const refunds = await paystack(
    "/refund?reference=" + encodeURIComponent(refundReference(order)),
  );
  assert(
    Array.isArray(refunds),
    "The refund status could not be verified.",
    502,
  );
  const refund = refunds.find(
    (item: any) => item.reference === refundReference(order),
  );
  if (!refund) {
    payload.logger.warn(
      "A recorded refund has no provider match. Staff must review it in Paystack before retrying.",
    );
    return false;
  }
  assertProviderMode(refund);
  assert(
    refund.amount === order.total && refund.currency === order.currency,
    "The refund does not match this order.",
    409,
  );
  if (refund.status === "processed") await reconcileRefund(payload, refund.id);
  if (["failed", "needs-attention"].includes(refund.status))
    payload.logger.warn(
      "A refund requires staff attention in the Paystack dashboard.",
    );
  return true;
}
export async function reconcileRefund(
  payload: Payload,
  refundID: string | number,
) {
  const refund = await paystack(
    "/refund/" + encodeURIComponent(String(refundID)),
  );
  assertProviderMode(refund);
  if (refund.status !== "processed") return;
  const payment =
    typeof refund.transaction === "object"
      ? refund.transaction
      : await paystack(
          "/transaction/" + encodeURIComponent(String(refund.transaction)),
        );
  const found = await payload.find({
    collection: "orders",
    where: { reference: { equals: payment.reference } },
    limit: 1,
    depth: 0,
    overrideAccess: true,
  });
  const order = found.docs[0];
  assert(
    order &&
      refund.currency === order.currency &&
      Number(refund.amount) > 0 &&
      Number(refund.amount) <= order.total,
    "The refund does not match a local order.",
    409,
  );
  assertOrderPaymentMode(order);
  assertProviderMode(payment);
  assert(
    Number.isSafeInteger(payment.id) && payment.id > 0,
    "The refund transaction could not be verified.",
    409,
  );
  assert(
    !order.providerID || String(payment.id) === order.providerID,
    "The refund transaction does not match this order.",
    409,
  );
  if (Number(refund.amount) !== order.total) return; // Partial refunds retain access until the agreed policy says otherwise.
  await transaction(payload, "checkout", async (req) => {
    const current = await payload.findByID({
      collection: "orders",
      id: order.id,
      depth: 0,
      overrideAccess: true,
      req,
    });
    if (current.paymentStatus === "refunded") return;
    assert(
      ["pending", "cancelled", "paid", "refund-pending"].includes(
        current.paymentStatus || "",
      ),
      "This order cannot be marked refunded.",
      409,
    );
    await payload.update({
      collection: "entitlements",
      where: { order: { equals: current.id } },
      data: { active: false },
      overrideAccess: true,
      req,
    });
    if (current.stockReserved && current.fulfilment !== "collected")
      for (const item of current.items || [])
        if (item.type === "physical") {
          const product = await payload.findByID({
            collection: "products",
            id: relationID(item.product)!,
            overrideAccess: true,
            req,
          });
          await payload.update({
            collection: "products",
            id: product.id,
            data: { stock: (product.stock || 0) + item.quantity },
            overrideAccess: true,
            req,
            context: { system: true },
          });
        }
    await payload.update({
      collection: "orders",
      id: current.id,
      data: {
        paymentStatus: "refunded",
        providerID: String(payment.id),
        stockReserved: false,
        fulfilment:
          current.fulfilment === "collected" ? "collected" : "cancelled",
      },
      overrideAccess: true,
      req,
    });
    await notify(
      payload,
      relationID(current.owner)!,
      "Your refund is confirmed",
      "The payment provider has confirmed your refund. Access associated with this purchase has been removed.",
      "/account/orders/" + current.id,
      req,
    );
    await payload.create({
      collection: "audit-log",
      data: {
        action: "refund-confirmed",
        collection: "orders",
        record: String(current.id),
      },
      overrideAccess: true,
      context: { skipAudit: true },
      req,
    });
  });
}
