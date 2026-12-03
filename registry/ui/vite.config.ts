// The registry UI's dev server and build.
//
//   npm run ui          # dev server on http://127.0.0.1:5300, with the backend's API proxied
//   npm run ui:build    # registry/ui/dist, which the backend serves on http://127.0.0.1:5301
//
// The dev server passes /registry and /app to the registry's backend, so the page and its API
// share one origin. Start the backend first: npm run backend.

import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const backend = process.env["REGISTRY_BACKEND"] ?? "http://127.0.0.1:5301";
const here = fileURLToPath(new URL(".", import.meta.url));
// The example's root: the UI imports the token's ids and values from shared/.
const example = fileURLToPath(new URL("../..", import.meta.url));

export default defineConfig({
  root: here,
  oxc: { jsx: { runtime: "automatic", importSource: "react" } },
  // The dApp SDK imports WalletConnect's client, an optional peer, even for remote wallets.
  resolve: { alias: { "@walletconnect/sign-client": fileURLToPath(new URL("src/walletconnect-stub.ts", import.meta.url)) } },
  server: {
    host: "127.0.0.1",
    port: 5300,
    proxy: { "/registry": backend, "/app": backend },
    fs: { allow: [example] },
  },
  preview: { host: "127.0.0.1", port: 5300 },
  // The dApp SDK is one large chunk, loaded only when you connect a wallet.
  build: { outDir: "dist", emptyOutDir: true, chunkSizeWarningLimit: 1000 },
});
