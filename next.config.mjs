import { withPayload } from "@payloadcms/next/withPayload";
// Bind deployed builds to a known origin even when the dashboard still
// contains the local development URL. Never derive a trusted origin from a request.
const publicURL = process.env.NEXT_PUBLIC_SERVER_URL?.trim();
const deploymentURL =
  process.env.VERCEL_ENV === "production"
    ? publicURL &&
      !["localhost", "127.0.0.1", "[::1]"].includes(new URL(publicURL).hostname)
      ? new URL(publicURL).origin
      : "https://pans-uy59.vercel.app"
    : process.env.VERCEL_ENV === "preview" && process.env.VERCEL_URL
      ? "https://" + process.env.VERCEL_URL
      : undefined;
if (deploymentURL) process.env.NEXT_PUBLIC_SERVER_URL = deploymentURL;
const nextConfig = {
  ...(deploymentURL ? { env: { NEXT_PUBLIC_SERVER_URL: deploymentURL } } : {}),
  reactStrictMode: true,
  devIndicators: false,
  poweredByHeader: false,
  serverExternalPackages: ["nodemailer"],
  experimental: { serverActions: { bodySizeLimit: "2mb" } },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
        ],
      },
    ];
  },
};
export default withPayload(nextConfig);
