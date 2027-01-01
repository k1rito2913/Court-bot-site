import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// Прокси на API.
export default defineConfig({
  plugins: [react()],
  publicDir: fileURLToPath(new URL("../../packages/ui/public", import.meta.url)),
  server: {
    port: 5173,
    proxy: { "/api": { target: "http://localhost:3001", changeOrigin: true } },
  },
});
