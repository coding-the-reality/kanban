import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  serverExternalPackages: ["better-sqlite3", "chokidar"],
  // drizzle migrations are read from disk at runtime; ship them with the standalone output
  // the same for the markdown /llms.txt serves and the script /hook.sh serves
  outputFileTracingIncludes: { "/**": ["./drizzle/**/*", "./LLMS.md", "./SETUP_PROJECT.md", "./AGENT_PROTOCOL.md", "./hooks/kanban-messages.sh"] },
};

export default nextConfig;
