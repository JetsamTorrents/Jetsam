/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { parseCookies } = require("../src/utils/cookies");

test("cookie parser decodes values and ignores malformed segments", () => {
  assert.deepEqual(parseCookies({ headers: { cookie: "session=a%20b; theme=dark; invalid; =empty" } }), {
    session: "a b",
    theme: "dark",
  });
});

test("malformed percent escapes do not throw or break other cookies", () => {
  assert.deepEqual(parseCookies({ headers: { cookie: "bad=%E0%A4%A; good=ok" } }), {
    bad: "%E0%A4%A",
    good: "ok",
  });
});
