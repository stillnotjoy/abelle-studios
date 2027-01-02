import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { digestCode } from "../server/gallerySecurity.js";

const root = "synthetic-gallery-root";
const folder = "synthetic-client-folder";
const empty = "synthetic-empty-folder";
const unrelated = "unrelated-client-folder";
const file = "synthetic-client-photo";
const jwt = "eyJhbGciOiJub25lIn0." + Buffer.from(JSON.stringify({ exp: Math.floor(Date.now()/1000) + 7200, sub: "fixture-only" })).toString("base64url") + ".fixture";
Object.assign(process.env, {
  GALLERY_ENABLED:"true", VERCEL_ENV:"preview", GALLERY_SESSION_SECRET:"fixture-only-session-secret-123456789",
  SUPABASE_URL:"https://test.invalid", SUPABASE_SERVICE_ROLE_KEY:"fixture-service-role",
  GALLERY_WIF_AUDIENCE:"https://iam.googleapis.com/projects/123456789012/locations/global/workloadIdentityPools/abelle-vercel/providers/vercel-oidc",
  GALLERY_DRIVE_SERVICE_ACCOUNT_EMAIL:"gallery-reader@synthetic-project.iam.gserviceaccount.com",
  GALLERY_DRIVE_ROOT_FOLDER_ID:root, VERCEL_OIDC_TOKEN:jwt
});
const { default: handler } = await import("../server/galleryHandler.js");
const status = () => ({ headers:{}, statusCode:200, setHeader(k,v){this.headers[k.toLowerCase()]=v;}, status(n){this.statusCode=n;return this;}, json(body){this.body=body;return this;} });

test("admin gallery lifecycle: roles, folder safety, draft, publish, code rotation and unpublish", async t => {
  const originalFetch = global.fetch;
  t.after(() => global.fetch = originalFetch);
  let records = [], driveReads = 0, dbWrites = 0;
  global.fetch = async (input, opts={}) => {
    const url = new URL(input), method = opts.method || "GET", body = opts.body ? JSON.parse(opts.body) : null;
    if (url.hostname === "test.invalid" && url.pathname === "/auth/v1/user") {
      const auth = opts.headers.Authorization;
      if (auth === "Bearer fixture-admin") return Response.json({ app_metadata:{role:"admin"} });
      if (auth === "Bearer fixture-customer") return Response.json({ app_metadata:{role:"customer"}, user_metadata:{role:"admin"} });
      return new Response("",{status:401});
    }
    if (url.hostname === "test.invalid") {
      assert.equal(url.pathname, "/rest/v1/client_galleries_pilot");
      assert.equal(opts.headers.Authorization, "Bearer fixture-service-role");
      const key = url.searchParams.get("slug")?.slice(3), select = url.searchParams.get("select")?.split(",") || [];
      const matches = () => records.filter(g => !key || g.slug === key);
      const project = g => Object.fromEntries(select.map(k=>[k,g[k]]));
      if (method === "POST") { dbWrites++;const g={published:false,session_version:randomUUID(),created_at:new Date().toISOString(),...body}; records.push(g);return Response.json([project(g)]); }
      if (method === "PATCH") { dbWrites++; for(const g of matches()) Object.assign(g,body); return Response.json(matches().map(project)); }
      return Response.json(matches().map(project));
    }
    if(url.hostname === "oidc.vercel.com") return Response.json({token:jwt,expiry:Math.floor(Date.now()/1000)+3600});
    if(url.hostname === "sts.googleapis.com") return Response.json({access_token:"fixture-federated"});
    if(url.hostname === "iamcredentials.googleapis.com") return Response.json({accessToken:"fixture-drive-token",expireTime:new Date(Date.now()+900000).toISOString()});
    if(url.hostname === "www.googleapis.com") {
      driveReads++; assert.equal(opts.headers.Authorization,"Bearer fixture-drive-token");
      const itemId=url.pathname.split("/").at(-1);
      const photo={id:file,name:"fixture.jpg",mimeType:"image/jpeg",parents:[folder],size:"12000",thumbnailLink:"https://lh3.googleusercontent.com/fixture=s220"};
      if(itemId === "files") return Response.json({files:url.searchParams.get("q").includes(folder)?[photo]:[]});
      if(itemId === "other-client-photo") return Response.json({...photo,id:itemId,parents:[unrelated]});
      if(itemId === "second-client-photo") return Response.json({...photo,id:itemId});
      if(itemId === file) return Response.json(photo);
      return Response.json({id:itemId,mimeType:"application/vnd.google-apps.folder",parents:[itemId===unrelated?"other-root":root]});
    }
    throw Error("Unexpected fixture request: "+url.hostname);
  };
  async function request(action,{slug="",body,role="fixture-admin",cookie}={}) {
    const res=status(); await handler({method:body===undefined?"GET":"POST",headers:{...(role?{authorization:"Bearer "+role}:{}),...(cookie?{cookie}:{})},query:{action,slug},body},res);return res;
  }
  const form={title:"Fixture Gallery",folder:"https://drive.google.com/drive/folders/"+folder,shootDate:"2026-12-30",expiry:"2099-01-01"};
  assert.equal((await request("admin-list",{role:""})).statusCode,401);
  assert.equal((await request("admin-create",{role:"fixture-customer",body:form})).statusCode,403);
  assert.equal(dbWrites,0); assert.equal(driveReads,0);
  assert.equal((await request("admin-create",{body:{...form,folder:unrelated}})).statusCode,400);
  assert.equal(dbWrites,0);
  const create = await request("admin-create",{body:form});
  assert.equal(create.statusCode,201,JSON.stringify(create.body));
  const {gallery,code}=create.body, slug=gallery.slug;
  assert.equal(gallery.published,false); assert.equal(code.length,24);
  assert.equal(records[0].access_hash,digestCode(code)); assert.equal(gallery.access_hash,undefined);
  const listed=await request("admin-list");
  assert.equal(listed.statusCode,200); assert.equal(listed.body.galleries.length,1);
  assert.equal(listed.body.galleries[0].access_hash,undefined); assert.equal(listed.body.galleries[0].session_version,undefined);
  assert.equal((await request("unlock",{slug,body:{code},role:""})).statusCode,404);
  const emptyCreate = await request("admin-create",{body:{...form,folder:empty,title:"Empty fixture"}});
  assert.equal(emptyCreate.statusCode,201);
  assert.equal((await request("admin-publish",{slug:emptyCreate.body.gallery.slug,body:{}})).statusCode,400);
  await t.test("private draft covers require admin access and a photo inside the gallery", async () => {
    assert.equal((await request("admin-photos",{slug,body:{},role:"fixture-customer"})).statusCode,403);
    assert.equal((await request("admin-thumbnail",{slug,body:{file},role:""})).statusCode,401);
    assert.equal((await request("admin-cover",{slug,body:{file},role:"fixture-customer"})).statusCode,403);
    const choices = await request("admin-photos",{slug,body:{}});
    assert.equal(choices.body.photos[0].id,file);
    assert.equal(choices.body.photos[0].thumbnailLink,undefined);
    assert.equal((await request("admin-cover",{slug,body:{file:"other-client-photo"}})).statusCode,400);
    assert.equal((await request("admin-cover",{slug,body:{file}})).body.gallery.cover_file_id,file);
  });
  const published = await request("admin-publish",{slug,body:{}});
  assert.equal(published.statusCode,200);assert.equal(published.body.gallery.published,true);
  const unlock = await request("unlock",{slug,body:{code},role:""});
  assert.equal(unlock.statusCode,200);
  const cookie=unlock.headers["set-cookie"].split(";")[0];
  const photos=await request("list",{slug,cookie,role:""});
  assert.equal(photos.statusCode,200); assert.equal(photos.body.photos[0].id,file);
  await t.test("changing and resetting a published cover preserves order and session", async () => {
    assert.equal(photos.body.coverId,file);
    assert.equal((await request("list",{slug,role:""})).statusCode,401);
    const second = "second-client-photo";
    assert.equal((await request("admin-cover",{slug,body:{file:second}})).statusCode,200);
    const changed = await request("list",{slug,cookie,role:""});
    assert.equal(changed.body.coverId,second);
    assert.deepEqual(changed.body.photos,photos.body.photos);
    assert.equal((await request("admin-cover",{slug,body:{file:null}})).statusCode,200);
    assert.equal((await request("list",{slug,cookie,role:""})).body.coverId,null);
  });
  await t.test("reviewing an invitation only reads data and requires an authorised admin", async () => {
    const before = dbWrites;
    const body = {to:"studio@example.test",code};
    const env = process.env.VERCEL_URL;
    process.env.VERCEL_URL = "abelle-studios-test-gabrielle-gamboas-projects.vercel.app";
    try {
      assert.equal((await request("admin-email-send",{slug,role:"",body})).statusCode,401);
      assert.equal((await request("admin-email-review",{slug,role:"fixture-customer",body})).statusCode,403);
      const review = await request("admin-email-review",{slug,body});
      assert.equal(review.statusCode,200);
      assert.ok(review.body.link.endsWith("/gallery/"+slug));
      assert.ok(review.body.text.includes(code));
      assert.equal(review.body.access_hash,undefined);
      assert.equal((await request("admin-email-send",{slug,body})).statusCode,400);
      assert.equal(dbWrites,before);
    } finally {
      if (env === undefined) delete process.env.VERCEL_URL;
      else process.env.VERCEL_URL = env;
    }
  });
  const rotate=await request("admin-rotate",{slug,body:{}});
  assert.equal(rotate.statusCode,200);assert.notEqual(rotate.body.code,code);
  assert.equal((await request("list",{slug,cookie,role:""})).statusCode,401);
  assert.equal((await request("unlock",{slug,body:{code},role:""})).statusCode,401);
  const next=await request("unlock",{slug,body:{code:rotate.body.code},role:""});
  assert.equal(next.statusCode,200);
  const newer=next.headers["set-cookie"].split(";")[0];
  assert.equal((await request("admin-unpublish",{slug,body:{}})).body.gallery.published,false);
  assert.equal((await request("list",{slug,cookie:newer,role:""})).statusCode,404);
});
