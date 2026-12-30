/* SPDX-License-Identifier: GPL-3.0-or-later */

import assert from "node:assert/strict";
import test from "node:test";
import { normalizeDiscordInviteUrl } from "../src/utils/discordInvite.js";

test("accepts canonical HTTPS Discord invite URLs", () => {
  assert.equal(normalizeDiscordInviteUrl("https://discord.gg/example-code"), "https://discord.gg/example-code");
  assert.equal(normalizeDiscordInviteUrl("https://discord.com/invite/example-code/"), "https://discord.com/invite/example-code");
  assert.equal(normalizeDiscordInviteUrl("https://www.discord.com/invite/example-code"), "https://www.discord.com/invite/example-code");
});

test("allows an empty invite to disable the redirect", () => {
  assert.equal(normalizeDiscordInviteUrl("  "), "");
});

test("rejects non-Discord, non-HTTPS, and malformed invite URLs", () => {
  for (const value of [
    "http://discord.gg/example-code",
    "https://discord.gg.evil.example/example-code",
    "https://example.com/invite/example-code",
    "https://discord.com/channels/@me",
    "https://discord.gg/",
    "https://discord.com/invite/",
    "https://user:pass@discord.gg/example-code",
    "https://discord.gg/example-code?next=https://example.com",
  ]) {
    assert.equal(normalizeDiscordInviteUrl(value), null, value);
  }
});
