/* SPDX-License-Identifier: GPL-3.0-or-later */
import http from "node:http";
import httpProxy from "http-proxy";

const DEFAULT_API_ORIGIN = "https://jetsam.of.to";

function resolveApiOrigin() {
  const value = String(process.env.JETSAM_API_ORIGIN || DEFAULT_API_ORIGIN).trim();
  const parsed = new URL(value);

  if (
    parsed.protocol !== "https:" ||
    parsed.username ||
    parsed.password ||
    parsed.pathname !== "/" ||
    parsed.search ||
    parsed.hash
  ) {
    throw new TypeError("JETSAM_API_ORIGIN must be an HTTPS origin without a path.");
  }

  return parsed.origin;
}

const apiOrigin = resolveApiOrigin();
const proxy = httpProxy.createProxyServer({
  target: apiOrigin,
  changeOrigin: true,
  ws: true,
  xfwd: true,
  secure: true,
});

function isSameOriginRequest(req, requireOrigin = false) {
  const origin = req.headers.origin;
  if (!origin) {
    return !requireOrigin && ["GET", "HEAD", "OPTIONS"].includes(req.method);
  }

  try {
    const parsed = new URL(origin);
    const forwardedProto = String(req.headers["x-forwarded-proto"] || "https")
      .split(",")[0]
      .trim();

    return parsed.host === req.headers.host && parsed.protocol === forwardedProto + ":";
  } catch {
    return false;
  }
}

function setUpstreamHeaders(proxyRequest, req) {
  proxyRequest.setHeader("origin", apiOrigin);
  proxyRequest.setHeader("x-forwarded-host", req.headers.host || "");
  proxyRequest.setHeader(
    "x-forwarded-proto",
    String(req.headers["x-forwarded-proto"] || "https").split(",")[0].trim(),
  );
}

proxy.on("proxyReq", setUpstreamHeaders);
proxy.on("proxyReqWs", setUpstreamHeaders);
proxy.on("error", (_error, _req, responseOrSocket) => {
  if (responseOrSocket && typeof responseOrSocket.writeHead === "function") {
    if (!responseOrSocket.headersSent) {
      responseOrSocket.writeHead(502, {
        "Cache-Control": "no-store",
        "Content-Type": "text/plain; charset=utf-8",
      });
    }
    responseOrSocket.end("The configured Jetsam API is unavailable.");
    return;
  }

  responseOrSocket?.destroy?.();
});

const server = http.createServer((req, res) => {
  if (!isSameOriginRequest(req)) {
    res.writeHead(403, {
      "Cache-Control": "no-store",
      "Content-Type": "text/plain; charset=utf-8",
    });
    res.end("Cross-origin API requests are not allowed.");
    return;
  }

  proxy.web(req, res);
});

server.on("upgrade", (req, socket, head) => {
  if (!isSameOriginRequest(req, true)) {
    socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return;
  }

  proxy.ws(req, socket, head);
});

export default server;
