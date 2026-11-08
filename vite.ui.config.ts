import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Local frontend with a proxy to the isolated local Worker and database.
export default defineConfig({
  root: "preview",
  cacheDir: "../.sites-runtime/ui-vite",
  plugins: [react()],
  css: { postcss: { plugins: [] } },
  server: { host: "127.0.0.1", port: 5175, strictPort: true, proxy: { "/api": "http://127.0.0.1:8788" } },
  preview: { host: "127.0.0.1", port: 5175, strictPort: true },
  build: { outDir: "../outputs/laundry-ui", emptyOutDir: true },
});
