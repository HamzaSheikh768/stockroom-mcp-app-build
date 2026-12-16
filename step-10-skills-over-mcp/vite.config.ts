import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

export default defineConfig({
  server: { port: 5173, strictPort: true },
  plugins: [cloudflare()],
});

