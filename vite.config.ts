import { fileURLToPath } from "node:url";
import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";
import vinext from "vinext";

const local = (file: string) => fileURLToPath(new URL(file, import.meta.url));

export default defineConfig({
  plugins: [
    vinext(),
    cloudflare({ viteEnvironment: { name: "rsc", childEnvironments: ["ssr"] } }),
  ],
  resolve: {
    alias: [
      { find: "@/server/music-request", replacement: local("./cloudflare/music-request.ts") },
      { find: "@/server/agent-prompt", replacement: local("./src/server/agent-prompt.worker.ts") },
      { find: "better-sqlite3", replacement: local("./src/server/durable-native-stub.ts") },
      { find: "@", replacement: local("./src") },
    ],
  },
});
