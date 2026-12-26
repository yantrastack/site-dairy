import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@site/db", "@site/ai", "@site/shared", "@site/i18n", "@site/planner", "@pascal-app/editor", "@pascal-app/ifc-converter"],
  // Pascal's scene store must run as plain Node, not bundled for React Server Components.
  serverExternalPackages: ["@libsql/client", "libsql", "web-ifc", "@pascal-app/mcp", "@pascal-app/core", "@modelcontextprotocol/client", "@modelcontextprotocol/server"],
  experimental: { serverActions: { bodySizeLimit: "12mb" } },
  images: { unoptimized: true },
  // Pascal's editor asks for its UI icons at /icons/*; any we don't serve ourselves come from Pascal's site.
  rewrites: async () => ({ beforeFiles: [], afterFiles: [], fallback: [{ source: "/icons/:path*", destination: "https://editor.pascal.app/icons/:path*" }] }),
  // The service worker must never be served stale, or a fix can't reach installed phones.
  headers: async () => [{ source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache" }, { key: "Service-Worker-Allowed", value: "/" }] }],
  outputFileTracingIncludes: { "/api/house/excel": ["./lib/house/house-estimate.xlsx"], "/api/v1/**": ["./node_modules/web-ifc/web-ifc-node.wasm"], "/api/telegram": ["./node_modules/web-ifc/web-ifc-node.wasm"] },
};
export default config;
