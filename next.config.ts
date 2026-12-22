import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  serverExternalPackages: ["better-sqlite3", "chokidar"],
  // drizzle migrations are read from disk at runtime; ship them with the standalone output
  // the same for the markdown /llms.txt serves
  outputFileTracingIncludes: { "/**": ["./drizzle/**/*", "./LLMS.md", "./SETUP_PROJECT.md", "./AGENT_PROTOCOL.md"] },
};

export default nextConfig;
