const api = process.env.API_URL ?? "http://127.0.0.1:4000";
const csp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'" + (process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""),
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "worker-src 'self' blob:",
].join("; ");
export default {
  poweredByHeader: false,
  reactStrictMode: true,
  devIndicators: false,
  experimental: { cpus: 3 },
  transpilePackages: ["@loreanai/chrome-ui", "@prodspan/ui", "@prodspan/query-lang", "@prodspan/idea-gtm"],
  webpack(config) {
    config.resolve.extensionAlias = { ...config.resolve.extensionAlias, ".js": [".js", ".ts", ".tsx"] };
    return config;
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
  async rewrites() {
    return { beforeFiles: [{ source: "/v1/:path*", destination: api + "/v1/:path*" }] };
  },
};
