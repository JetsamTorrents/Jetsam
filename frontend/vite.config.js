import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
export default defineConfig({
  plugins: [vue()],
  build: {
    // Transpile newer syntax down so older WebKit/Chromium browsers
    // (PlayStation 4 browser, older Safari) can at least parse and run the app.
    target: "es2018",
  },
  server: {
    host: "0.0.0.0",
    port: 5173,
  },
});
