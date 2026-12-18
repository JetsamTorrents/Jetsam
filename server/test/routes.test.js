/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const registerRoutes = require("../src/routes");

function collectRoutes() {
  const routes = [];
  const app = new Proxy({}, {
    get(_target, method) {
      return (routePath, ...handlers) => {
        routes.push({ method: String(method).toUpperCase(), path: routePath, handlers });
      };
    },
  });
  const context = new Proxy({
    adminGuards: [function adminGuard() {}],
    config: { paths: { storageRoot: ".", database: ":memory:" }, integrations: {} },
    db: { prepare() { return { get() {}, all() { return []; }, run() { return { changes: 0 }; } }; }, exec() {} },
    express: { raw: () => function rawParser() {} },
    IMG_DIR: ".",
    logActivity() {},
    streams: { runtime: new Map() },
    subtitles: {},
  }, {
    get(target, key) {
      if (key in target) return target[key];
      return function dependencyStub() {};
    },
  });

  registerRoutes(app, context);
  return routes;
}

test("route modules register the expected endpoints exactly once", () => {
  const routes = collectRoutes();
  assert.equal(routes.length, 93);

  const keys = routes.map(({ method, path }) => method + " " + path);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(routes.every(({ handlers }) => handlers.length > 0));
});

test("party invite routes are registered before the dynamic party-code route", () => {
  const routes = collectRoutes();
  const invites = routes.findIndex((route) => route.method === "GET" && route.path === "/api/party/invites");
  const dynamic = routes.findIndex((route) => route.method === "GET" && route.path === "/api/party/:code");

  assert.ok(invites >= 0);
  assert.ok(dynamic > invites);
});

test("Kids Mode preference endpoints are registered", () => {
  const routes = collectRoutes();
  const getState = routes.find((route) => route.method === "GET" && route.path === "/api/kids-mode");
  const saveState = routes.find((route) => route.method === "POST" && route.path === "/api/kids-mode");

  assert.ok(getState);
  assert.ok(saveState);
  assert.ok(getState.handlers.length >= 2);
  assert.ok(saveState.handlers.length >= 3);
});
