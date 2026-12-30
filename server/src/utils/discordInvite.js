/* SPDX-License-Identifier: GPL-3.0-or-later */

function normalizeDiscordInviteUrl(value) {
  const input = String(value ?? "").trim();
  if (!input) return "";

  let url;
  try {
    url = new URL(input);
  } catch (_) {
    return null;
  }

  const hostname = url.hostname.toLowerCase();
  const pathname = url.pathname.replace(/\\/+$/, "");
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash) {
    return null;
  }

  if (hostname === "discord.gg" && /^\\/[A-Za-z0-9-]+$/.test(pathname)) {
    return "https://discord.gg" + pathname;
  }
  if ((hostname === "discord.com" || hostname === "www.discord.com") && /^\\/invite\\/[A-Za-z0-9-]+$/.test(pathname)) {
    return url.origin + pathname;
  }
  return null;
}

export { normalizeDiscordInviteUrl };
