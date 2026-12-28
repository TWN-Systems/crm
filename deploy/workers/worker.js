import { html, script, css } from "./dist/assets.js";
import { authorize, route as storage } from "./storage.js";
export { Workspace, authorize } from "./storage.js";
export async function route(req, env, user) {
  const u = new URL(req.url);
  if (!user || u.origin !== "https://" + env.CRM_HOST)
    return new Response("Access required", { status: 403 });
  if (req.method === "GET") {
    if (u.pathname === "/")
      return new Response(html, {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    if (u.pathname === "/app.js")
      return new Response(script, {
        headers: { "content-type": "application/javascript; charset=utf-8" },
      });
    if (u.pathname === "/style.css")
      return new Response(css, {
        headers: { "content-type": "text/css; charset=utf-8" },
      });
  }
  return storage(req,env,user);
}
export default {
  async fetch(req, env) {
    const r = await route(req, env, await authorize(req, env));
    const headers = new Headers(r.headers);
    headers.set("cache-control", "private, no-store");
    headers.set(
      "content-security-policy",
      "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
    );
    headers.set("x-content-type-options", "nosniff");
    headers.set("referrer-policy", "no-referrer");
    return new Response(r.body, { status: r.status, headers });
  },
};
