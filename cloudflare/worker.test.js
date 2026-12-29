/* SPDX-License-Identifier: GPL-3.0-or-later */
import assert from "node:assert/strict";
import test from "node:test";
import worker from "./worker.js";

test("proxies same-origin API requests to the configured HTTPS origin", async () => {
  const originalFetch = globalThis.fetch;
  let upstreamRequest;

  globalThis.fetch = async (request) => {
    upstreamRequest = request;
    return new Response("ok", { status: 200 });
  };

  try {
    const request = new Request("https://jetsam-preview.example/api/health?check=1", {
      headers: {
        Origin: "https://jetsam-preview.example",
        Cookie: "jetsam_session=test-session",
      },
    });
    const response = await worker.fetch(request, {
      JETSAM_API_ORIGIN: "https://api.example",
    });

    assert.equal(response.status, 200);
    assert.equal(await response.text(), "ok");
    assert.equal(upstreamRequest.url, "https://api.example/api/health?check=1");
    assert.equal(upstreamRequest.headers.get("origin"), "https://api.example");
    assert.equal(upstreamRequest.headers.get("cookie"), "jetsam_session=test-session");
    assert.equal(upstreamRequest.headers.get("x-forwarded-host"), "jetsam-preview.example");
    assert.equal(upstreamRequest.headers.get("x-forwarded-proto"), "https");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("rejects cross-origin API requests before contacting the backend", async () => {
  const originalFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    return new Response("unexpected");
  };

  try {
    const request = new Request("https://jetsam-preview.example/api/auth/me", {
      headers: { Origin: "https://attacker.example" },
    });
    const response = await worker.fetch(request, {
      JETSAM_API_ORIGIN: "https://api.example",
    });

    assert.equal(response.status, 403);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("rejects non-HTTPS or non-origin API configuration", async () => {
  const request = new Request("https://jetsam-preview.example/api/health");
  const response = await worker.fetch(request, {
    JETSAM_API_ORIGIN: "http://api.example/private",
  });

  assert.equal(response.status, 500);
});


test("rewrites crawler detail requests to server-rendered item metadata", async () => {
  const originalFetch = globalThis.fetch;
  let upstreamRequest;
  globalThis.fetch = async (request) => {
    upstreamRequest = request;
    return new Response("metadata", { status: 200 });
  };

  try {
    const request = new Request("https://jetsam-preview.example/watch/abcdefghijklmnopqr", {
      headers: { "User-Agent": "Googlebot/2.1" },
    });
    const response = await worker.fetch(request, {
      JETSAM_API_ORIGIN: "https://api.example",
    });

    assert.equal(response.status, 200);
    assert.equal(await response.text(), "metadata");
    assert.equal(upstreamRequest.url, "https://api.example/api/seo-page/item/abcdefghijklmnopqr");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("serves the Vue app for ordinary visitors on detail routes", async () => {
  let assetRequest;
  const response = await worker.fetch(
    new Request("https://jetsam-preview.example/watch/abcdefghijklmnopqr"),
    {
      ASSETS: {
        async fetch(request) {
          assetRequest = request;
          return new Response("app shell", { status: 200 });
        },
      },
    },
  );

  assert.equal(response.status, 200);
  assert.equal(await response.text(), "app shell");
  assert.equal(assetRequest.url, "https://jetsam-preview.example/watch/abcdefghijklmnopqr");
});

test("rewrites the public sitemap path to the backend sitemap endpoint", async () => {
  const originalFetch = globalThis.fetch;
  let upstreamRequest;
  globalThis.fetch = async (request) => {
    upstreamRequest = request;
    return new Response("<urlset/>", { status: 200 });
  };

  try {
    const request = new Request("https://jetsam-preview.example/sitemap.xml");
    const response = await worker.fetch(request, {
      JETSAM_API_ORIGIN: "https://api.example",
    });

    assert.equal(response.status, 200);
    assert.equal(upstreamRequest.url, "https://api.example/api/seo/sitemap");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
