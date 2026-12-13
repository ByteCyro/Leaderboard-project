import { SocketAddress, isIP } from "node:net";
import { timingSafeEqual } from "node:crypto";

export const loopbackHost = (host) =>
  ["localhost", "127.0.0.1", "[::1]", "::1"].includes(host);

export class HttpError extends Error {
  constructor(status, message, { code, headers } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.headers = headers;
  }
}

export function fail(status, message, options) {
  throw new HttpError(status, message, options);
}

export function json(value, status = 200, headers) {
  const fields = new Headers(headers);
  fields.set("Cache-Control", "no-store");
  return Response.json(value, { status, headers: fields });
}

export function errorResponse(error) {
  if (error instanceof HttpError) {
    const body = { error: error.message };
    if (error.code) body.code = error.code;
    return json(body, error.status, error.headers);
  }
  return json({ error: "Something went wrong. Please try again." }, 500);
}

export function log(logger, level, event, fields = {}) {
  logger?.[level]?.(
    JSON.stringify({ time: new Date().toISOString(), event, ...fields }),
  );
}

export function hexKey(value, name) {
  if (!value) return null;
  if (!/^[a-f0-9]{64}$/i.test(value))
    throw new Error(name + " must be a 32-byte key encoded as hexadecimal.");
  return Buffer.from(value, "hex");
}

function ipAddress(value) {
  const text = value?.trim();
  if (!text || text.includes("%")) return null;
  const version = isIP(text);
  if (!version) return null;
  if (version === 4) return text;
  const { address } = new SocketAddress({ family: "ipv6", address: text });
  return address.startsWith("::ffff:") && isIP(address.slice(7)) === 4
    ? address.slice(7)
    : address;
}

export function clientAddress(env) {
  const hops = Number(env.SPOTLIGHT_TRUSTED_PROXY_HOPS || 0);
  if (!Number.isInteger(hops) || hops < 0 || hops > 5)
    throw new Error("SPOTLIGHT_TRUSTED_PROXY_HOPS must be from zero to five.");
  const trusted = new Set(
    (env.SPOTLIGHT_TRUSTED_PROXIES || "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean)
      .map((value) => {
        const address = ipAddress(value);
        if (!address)
          throw new Error(
            "SPOTLIGHT_TRUSTED_PROXIES must contain IP addresses.",
          );
        return address;
      }),
  );
  const proxyKey = hexKey(env.SPOTLIGHT_PROXY_KEY, "SPOTLIGHT_PROXY_KEY");
  return (request, peerIp) => {
    const peer = ipAddress(peerIp);
    if (peer && hops) {
      const chain = request.headers.get("x-forwarded-for")?.split(",");
      if (chain?.length >= hops && chain.length <= 16) {
        // Only the configured proxy suffix is trusted. Client-supplied entries
        // to its left must not choose the address or poison parsing.
        const forwarded = chain.slice(-hops).map(ipAddress);
        if (forwarded.every(Boolean)) return forwarded.at(-hops);
      }
    }
    if (peer && trusted.has(peer)) {
      const chain = request.headers.get("x-forwarded-for")?.split(",");
      if (chain?.length <= 16) {
        const forwarded = chain.map(ipAddress);
        if (forwarded.every(Boolean))
          return forwarded.findLast((address) => !trusted.has(address)) ?? peer;
      }
    }
    if (!peer && proxyKey) {
      const supplied = request.headers.get("x-spotlight-proxy-key");
      if (
        /^[a-f0-9]{64}$/i.test(supplied ?? "") &&
        timingSafeEqual(proxyKey, Buffer.from(supplied, "hex"))
      ) {
        return ipAddress(request.headers.get("x-spotlight-client-ip"));
      }
    }
    return peer;
  };
}

const corsHeaders = new Set(["accept", "content-type", "x-spotlight-request"]);
const allowedMethods = new Set(["GET", "HEAD", "POST", "PUT"]);
export function preflight(request, origin) {
  const method = request.headers.get("access-control-request-method");
  const requested = request.headers.get("access-control-request-headers");
  if (
    request.headers.get("origin") !== origin ||
    !allowedMethods.has(method) ||
    (requested &&
      !requested
        .split(",")
        .every((header) => corsHeaders.has(header.trim().toLowerCase())))
  ) {
    fail(403, "This origin or request is not allowed.");
  }
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Methods": "GET, HEAD, POST, PUT",
      "Access-Control-Allow-Headers":
        "Accept, Content-Type, X-Spotlight-Request",
      "Cache-Control": "no-store",
    },
  });
}

const csp =
  "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; script-src 'self' https://checkout.razorpay.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self'; frame-src https://*.razorpay.com https://*.razorpay.in; connect-src 'self' https://*.razorpay.com https://*.razorpay.in; form-action 'self'";
export function responseHeaders(
  response,
  { requestId, secure, corsOrigin } = {},
) {
  const headers = response.headers;
  if (requestId) headers.set("X-Request-Id", requestId);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  headers.set("Cross-Origin-Resource-Policy", "same-origin");
  headers.set("Content-Security-Policy", csp);
  if (secure) headers.set("Strict-Transport-Security", "max-age=31536000");
  headers.append("Vary", "Origin");
  if (corsOrigin) {
    headers.set("Access-Control-Allow-Origin", corsOrigin);
    headers.set("Access-Control-Allow-Credentials", "true");
  }
  return response;
}
