import { randomUUID } from "node:crypto";
import { createApplication } from "../../server/application.mjs";
import { json, log, responseHeaders } from "../../server/http.mjs";
import { startMaintenance } from "../../server/maintenance.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function startApplication() {
  const app = await createApplication({ projectRoot: process.cwd() });
  startMaintenance(app);
  return app;
}

async function serve(request) {
  const url = new URL(request.url);
  try {
    const app = await (globalThis.__upesSpotlight ??= startApplication().catch(
      (error) => {
        delete globalThis.__upesSpotlight;
        throw error;
      },
    ));
    // A self-hosted Next server can supply its internal service address in request.url.
    if (app.origin) url.protocol = new URL(app.origin).protocol;
    const host = request.headers.get("host");
    if (host) {
      url.port = "";
      url.host = host;
    }
    const publicRequest =
      url.href === request.url ? request : new Request(url, request);
    return await app.handle(publicRequest);
  } catch {
    const requestId = randomUUID();
    log(console, "error", "application_unavailable", { requestId });
    const response = json({ error: "Service unavailable." }, 503);
    return responseHeaders(
      request.method === "HEAD" ? new Response(null, response) : response,
      { requestId, secure: url.protocol === "https:" },
    );
  }
}

export {
  serve as GET,
  serve as HEAD,
  serve as POST,
  serve as PUT,
  serve as OPTIONS,
};
