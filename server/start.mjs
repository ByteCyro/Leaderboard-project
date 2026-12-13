import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { createApplication } from "./application.mjs";
import {
  errorResponse,
  fail,
  HttpError,
  log,
  loopbackHost,
  responseHeaders,
} from "./http.mjs";
import { startMaintenance } from "./maintenance.mjs";

const envFile = fileURLToPath(new URL("../.env.local", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);
const port = Number(process.env.PORT || 3000);
const host = process.env.SPOTLIGHT_HOST || "0.0.0.0";
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  throw new Error("Set PORT to a number from 0 to 65535.");
}
const publicHost =
  process.env.APP_ORIGIN && new URL(process.env.APP_ORIGIN).hostname;
if (process.env.RENDER && (!publicHost || loopbackHost(publicHost))) {
  throw new Error(
    "Set a public HTTPS APP_ORIGIN to serve Spotlight beyond localhost.",
  );
}
let app;
try {
  app = await createApplication({
    projectRoot: fileURLToPath(new URL("../", import.meta.url)),
  });
} catch {
  log(console, "error", "startup_failed", {
    reason:
      "Check database, private Storage bucket, and provider environment settings.",
  });
  process.exit(1);
}
const protocol = app.origin ? new URL(app.origin).protocol : "http:";

async function writeResponse(res, result) {
  res.statusCode = result.status;
  for (const [key, value] of result.headers)
    if (key !== "set-cookie") res.setHeader(key, value);
  const cookies = result.headers.getSetCookie();
  if (cookies.length) res.setHeader("Set-Cookie", cookies);
  if (result.body) await pipeline(Readable.fromWeb(result.body), res);
  else res.end();
}

const server = createServer(
  { requestTimeout: 60_000, headersTimeout: 15_000 },
  async (req, res) => {
    try {
      const method = req.method;
      if (
        !req.url?.startsWith("/") ||
        req.url.startsWith("//") ||
        req.url.includes("\\") ||
        !/^[a-z0-9.:[\]-]+$/i.test(req.headers.host ?? "")
      )
        fail(400, "Invalid request address.");
      const base = new URL(protocol + "//" + req.headers.host);
      const url = new URL(req.url, base);
      if (url.origin !== base.origin) fail(400, "Invalid request address.");
      const options = { method, headers: req.headers };
      if (!["GET", "HEAD"].includes(method)) {
        options.body = Readable.toWeb(req, {
          strategy: {
            highWaterMark: 65_536,
            size: (chunk) => chunk.byteLength,
          },
        });
        options.duplex = "half";
      }
      const result = await app.handle(new Request(url, options), {
        peerIp: req.socket.remoteAddress,
      });
      if (!req.complete) res.setHeader("Connection", "close");
      await writeResponse(res, result);
    } catch (error) {
      if (res.destroyed) return;
      if (res.headersSent) {
        res.destroy();
        return;
      }
      const requestId = randomUUID();
      const expected =
        error instanceof HttpError
          ? error
          : error instanceof TypeError
            ? new HttpError(400, "Unable to read request.")
            : error;
      const response = errorResponse(expected);
      log(
        console,
        response.status >= 500 ? "error" : "info",
        "http_transport_error",
        { requestId, status: response.status },
      );
      res.setHeader("Connection", "close");
      const result = responseHeaders(response, {
        requestId,
        secure: protocol === "https:",
      });
      res.writeHead(result.status, Object.fromEntries(result.headers));
      res.end(req.method === "HEAD" ? undefined : await result.text());
    }
  },
);

let stopMaintenance = async () => {};
server.on("error", async (error) => {
  const code = ["EADDRINUSE", "EADDRNOTAVAIL", "EACCES", "EPERM"].includes(
    error.code,
  )
    ? error.code
    : "LISTEN_FAILED";
  log(console, "error", "server_error", {
    code,
    port,
  });
  await stopMaintenance();
  await app.close();
  process.exitCode = 1;
});
server.listen(port, host, () => {
  const origin = app.origin || "http://localhost:" + server.address().port;
  log(console, "info", "server_listening", { origin });
  if (process.connected) process.send({ type: "spotlight-ready", origin });
  stopMaintenance = startMaintenance(app);
});
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => {
    server.close(async () => {
      await stopMaintenance();
      await app.close();
    });
  });
for (const event of ["uncaughtException", "unhandledRejection"])
  process.once(event, () => {
    log(console, "error", "server_fatal", { reason: event });
    process.exit(1);
  });
