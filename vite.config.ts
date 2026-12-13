import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "path";

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;
// @ts-expect-error process is a nodejs global
const isTauri = Boolean(process.env.TAURI_ENV_DEBUG || process.env.TAURI_PLATFORM);

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  base: "./",
  plugins: [react()],

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port 1420 in tauri mode, but allow standard ports in web/landing mode
  server: {
    port: isTauri ? 1420 : 5173,
    strictPort: isTauri,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
  build: {
    outDir: mode === "landing" ? "dist-landing" : "dist",
    copyPublicDir: mode !== "landing",
    rollupOptions: {
      input: resolve(import.meta.dirname, mode === "landing" ? "landing.html" : "index.html"),
    },
  },
}));
