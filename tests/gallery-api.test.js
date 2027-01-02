import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { newCode, newSlug, digestCode } from "../server/gallerySecurity.js";
process.env.GALLERY_ENABLED = "true";
process.env.VERCEL_ENV = "preview";
process.env.GALLERY_SESSION_SECRET = "synthetic-only-test-secret-1234567890";
process.env.SUPABASE_URL = "https://test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "synthetic-only";
const { default: handler } = await import("../server/galleryHandler.js");
const code = newCode();
const g = { slug: newSlug(), access_hash: digestCode(code), session_version: randomUUID(), published: true, expires_at: null, drive_folder_id: "syntheticfolder" };
function result() {
  return { headers: {}, statusCode: 200, setHeader(name, value) { this.headers[name.toLowerCase()] = value; }, status(n) { this.statusCode=n; return this; }, json(body) { this.body=body; return this; } };
}
test("API denies access before Drive lookup; unlock, revocation and admin auth work", async t => {
  const original = global.fetch;
  t.after(() => {global.fetch = original;});
  let calls = 0;
  global.fetch = async input => {
    calls++;
    const url = new URL(input);
    assert.equal(url.hostname, "test.invalid", "Unauthorized request must never reach Drive");
    assert.equal(url.pathname, "/rest/v1/client_galleries_pilot");
    return Response.json(url.searchParams.get("slug") === "eq." + g.slug ? [g] : []);
  };
  const req = (action, args={}) => ({ method:"GET", headers:{}, query:{ action,slug:g.slug }, ...args });
  const invoke = async request => {const res=result(); await handler(request,res); return res;};
  for (const action of ["list","preview","download"]) assert.equal((await invoke(req(action))).statusCode,401);
  assert.equal((await invoke(req("unlock",{method:"POST",body:{code:"wrong"}}))).statusCode,401);
  const unlocked = await invoke(req("unlock",{method:"POST",body:{code}}));
  assert.equal(unlocked.statusCode,200);
  const cookie = unlocked.headers["set-cookie"].split(";")[0];
  assert.equal((await invoke(req("download",{headers:{cookie},query:{action:"download",slug:"0".repeat(32),file:"syntheticfile"}}))).statusCode,404);
  g.session_version=randomUUID();
  assert.equal((await invoke(req("download",{headers:{cookie}}))).statusCode,401);
  g.published=false;
  assert.equal((await invoke(req("list",{headers:{cookie}}))).statusCode,404);
  const before=calls;
  assert.equal((await invoke(req("admin-list"))).statusCode,401);
  assert.equal(calls,before);
  process.env.GALLERY_ENABLED="false";
  assert.equal((await invoke(req("list"))).statusCode,503);
});
