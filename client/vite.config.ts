import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "tailwindcss";
import autoprefixer from "autoprefixer";

const apiTarget = process.env.VITE_API_PROXY_TARGET || "http://localhost:4000";

export default defineConfig({
  plugins: [react()],
  css: {
    postcss: {
      plugins: [tailwindcss(), autoprefixer()],
    },
  },
  server: {
    host: true,
    // Docker on Windows does not forward file-change events into the container,
    // so poll for changes instead.
    watch: { usePolling: true, interval: 300 },
    proxy: {
      "/api": apiTarget,
      "/uploads": apiTarget,
      "/socket.io": { target: apiTarget, ws: true },
    },
  },
});
