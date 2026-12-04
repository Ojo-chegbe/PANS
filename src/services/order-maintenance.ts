import type { Payload } from "payload";
import { cancelOrder, reconcileOrderRefund } from "./commerce";
import { relationID } from "@/lib/domain";
import { paymentConfigurationError, paymentMode } from "@/lib/payment-config";
async function* maintenanceOrders(
  payload: Payload,
  status: "pending" | "refund-pending",
) {
  let after = 0;
  while (true) {
    const orders = await payload.find({
      collection: "orders",
      where: {
        and: [
          { paymentStatus: { equals: status } },
          { reference: { like: "PANS-" + paymentMode() + "-" } },
          { id: { greater_than: after } },
          ...(status === "pending"
            ? [
                {
                  reservationExpiresAt: { less_than: new Date().toISOString() },
                },
              ]
            : []),
        ],
      },
      limit: 25,
      sort: "id",
      depth: 0,
      overrideAccess: true,
    });
    if (!orders.docs.length) return;
    after = orders.docs[orders.docs.length - 1].id;
    for (const order of orders.docs) yield order;
  }
}
export async function expireReservations(payload: Payload) {
  if (paymentConfigurationError()) return;
  for await (const order of maintenanceOrders(payload, "pending")) {
    const owner = relationID(order.owner);
    if (owner)
      try {
        await cancelOrder(payload, { id: owner }, order.id, true);
      } catch {
        payload.logger.warn(
          "Could not reconcile an expired order; it will be retried.",
        );
      }
  }
}

export async function reconcilePendingRefunds(payload: Payload) {
  if (paymentConfigurationError()) return;
  for await (const order of maintenanceOrders(payload, "refund-pending")) {
    try {
      await reconcileOrderRefund(payload, order);
    } catch {
      payload.logger.warn(
        "A pending refund could not be reconciled; staff should check Paystack.",
      );
    }
  }
}
