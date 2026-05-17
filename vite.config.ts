import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ isSsrBuild }) => ({
  plugins: isSsrBuild ? [] : [react()],
  build: {
    target: "es2022",
    rollupOptions: {
      external: isSsrBuild ? ["electron"] : [],
      output: {
        entryFileNames: "[name].js"
      }
    }
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: false
  },
  ssr: {
    noExternal: true
  }
}));
