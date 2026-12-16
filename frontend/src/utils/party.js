/* SPDX-License-Identifier: GPL-3.0-or-later */
// Watch party client helper.
// Guests are identified by a random token kept in localStorage, so anyone with
// a party link can join without an account. Signed-in users are recognised by
// the server from the session cookie; the guest id is still sent and ignored.
const GUEST_KEY = "jetsam-guest-id";

function randomId(n) {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  try {
    const a = new Uint8Array(n);
    crypto.getRandomValues(a);
    for (const b of a) out += chars[b % chars.length];
  } catch (_) {
    for (let i = 0; i < n; i++) out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function getGuestId() {
  let g = "";
  try { g = localStorage.getItem(GUEST_KEY) || ""; } catch (_) {}
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(g)) {
    g = randomId(24);
    try { localStorage.setItem(GUEST_KEY, g); } catch (_) {}
  }
  return g;
}

export function partyUrl(code) {
  return `${window.location.origin}/party/${encodeURIComponent(code)}`;
}

async function req(url, opts = {}) {
  const r = await fetch(url, { credentials: "include", cache: "no-store", ...opts });
  let j = null;
  try { j = await r.json(); } catch (_) {}
  if (!r.ok) throw new Error((j && j.error) || `request failed (${r.status})`);
  return j;
}

function body(obj) {
  return { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ guestId: getGuestId(), ...obj }) };
}

export function createParty(payload) {
  return req("/api/party", body(payload));
}
export function getParty(code) {
  return req(`/api/party/${encodeURIComponent(code)}?guest=${encodeURIComponent(getGuestId())}`);
}
export function joinParty(code, name) {
  return req(`/api/party/${encodeURIComponent(code)}/join`, body({ name: name || "" }));
}
export function syncParty(code, state) {
  return req(`/api/party/${encodeURIComponent(code)}/sync`, body(state));
}
export function chatParty(code, text) {
  return req(`/api/party/${encodeURIComponent(code)}/chat`, body({ body: text }));
}
export function pingParty(code) {
  return req(`/api/party/${encodeURIComponent(code)}/ping`, body({}));
}
export function claimParty(code) {
  return req(`/api/party/${encodeURIComponent(code)}/claim`, body({}));
}
export function endParty(code) {
  return req(`/api/party/${encodeURIComponent(code)}`, { method: "DELETE" });
}
