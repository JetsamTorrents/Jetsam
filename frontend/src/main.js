import { createApp } from "vue";
import { createPinia } from "pinia";
import App from "./App.vue";
import router from "./router";

function initTheme() {
  let saved = null;
  try { saved = localStorage.getItem("jetsam-theme"); } catch (_) {}
  const light = saved ? saved === "light" : window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches;
  document.documentElement.classList.toggle("light", !!light);
  document.documentElement.style.colorScheme = light ? "light" : "dark";
}
initTheme();
import { applyDeviceClass } from "./utils/device.js";
applyDeviceClass();

const app = createApp(App);
app.use(createPinia());
app.use(router);
app.mount("#app");
window.__jetsamBooted = true;
if (window.__jetsamLegacyTimer) clearTimeout(window.__jetsamLegacyTimer);
const legacyFallback = document.getElementById("legacy-fallback");
if (legacyFallback) legacyFallback.style.display = "none";
