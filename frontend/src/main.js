/* SPDX-License-Identifier: GPL-3.0-or-later */
import { createApp } from "vue";
import { createPinia } from "pinia";
import App from "./App.vue";
import router from "./router";
import { completeBoot } from "./bootstrap/legacyFallback.js";
import { initTheme } from "./bootstrap/theme.js";
import { applyDeviceClass } from "./utils/device.js";

initTheme();
applyDeviceClass();

const app = createApp(App);
app.use(createPinia());
app.use(router);
app.mount("#app");
completeBoot();
