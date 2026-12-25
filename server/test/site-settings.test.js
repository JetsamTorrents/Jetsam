/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createSiteSettings } = require("../src/services/siteSettings");

function makeSettings(rows = {}) {
  const writes = [];
  const db = {
    prepare(sql) {
      return {
        async get(key) {
          if (sql.includes("SELECT value FROM site_settings")) return Object.hasOwn(rows, key) ? { value: rows[key] } : undefined;
          throw new Error("Unexpected query: " + sql);
        },
        async run(...args) {
          writes.push({ sql, args });
        },
      };
    },
  };
  return { db, writes };
}

test("missing settings use explicit defaults", async () => {
  const { db } = makeSettings();
  const limits = [];
  const settings = createSiteSettings(db, { setLimits: (...args) => limits.push(args) });

  assert.equal(await settings.getSetting("announcement", ""), "");
  await settings.applyRuntimeSettings();
  assert.deepEqual(limits, [[4, 2]]);
});

test("database errors are not converted into configuration defaults", async () => {
  const db = {
    prepare() {
      return { async get() { throw new Error("database unavailable"); } };
    },
  };
  const settings = createSiteSettings(db, { setLimits() {} });

  await assert.rejects(settings.getSetting("max_sessions", "4"), /database unavailable/);
  await assert.rejects(settings.applyRuntimeSettings(), /database unavailable/);
});

test("invalid runtime limits fail clearly instead of silently applying defaults", async () => {
  const { db } = makeSettings({ max_sessions: "4sessions", max_encodes: "2" });
  let called = false;
  const settings = createSiteSettings(db, { setLimits() { called = true; } });

  await assert.rejects(settings.applyRuntimeSettings(), /Invalid site setting max_sessions/);
  assert.equal(called, false);
});

test("site settings are stored as strings", async () => {
  const { db, writes } = makeSettings();
  const settings = createSiteSettings(db, { setLimits() {} });

  await settings.setSetting("announcement", null);
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].args, ["announcement", ""]);
});
