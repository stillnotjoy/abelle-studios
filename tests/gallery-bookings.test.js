import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { digestCode,newSlug } from "../server/gallerySecurity.js";
const root = "fixture-gallery-root", folder = "fixture-client-folder", booking = randomUUID();
const jwt = "eyJhbGciOiJub25lIn0."+Buffer.from(JSON.stringify({exp:Math.floor(Date.now()/1000)+7200,sub:"fixture-only"})).toString("base64url")+".fixture";
Object.assign(process.env,{
  VERCEL_ENV:"production",GALLERY_ENABLED:"true",GALLERY_SESSION_SECRET:"fixture-only".repeat(4),
  SUPABASE_URL:"https://studio.invalid",SUPABASE_SERVICE_ROLE_KEY:"fixture",
  GALLERY_DRIVE_SERVICE_ACCOUNT_EMAIL:"reader@fixture.iam.gserviceaccount.com",
  GALLERY_WIF_AUDIENCE:"https://iam.googleapis.com/projects/1234567890/locations/global/workloadIdentityPools/abelle-vercel-live/providers/vercel-oidc",
  GALLERY_DRIVE_ROOT_FOLDER_ID:root,VERCEL_OIDC_TOKEN:jwt
});
const {default:handler}=await import("../server/galleryHandler.js");
test("linked booking drafts require folder validation and issue one code on first publication",async t=>{
  const original=global.fetch;
  t.after(()=>{global.fetch=original;});
  const gallery={slug:newSlug(),booking_id:booking,drive_folder_id:folder,published:false,needs_code:true,session_version:randomUUID()};
  let links=0,hasPhoto=false;
  global.fetch=async(input,opts)=>{
    const url=new URL(input);
    if(url.hostname==="studio.invalid"){
      if(url.pathname==="/auth/v1/user") return Response.json({app_metadata:{role:opts.headers.Authorization.slice(7)}});
      if(url.pathname==="/rest/v1/rpc/link_booking_gallery"){
        assert.deepEqual(JSON.parse(opts.body),{booking,folder}); links++;
        return Response.json(gallery.slug);
      }
      assert.equal(url.pathname,"/rest/v1/client_galleries");
      if(opts.method==="PATCH"){
        assert.equal(url.searchParams.get("session_version"),"eq."+gallery.session_version);
        Object.assign(gallery,JSON.parse(opts.body));
      }
      return Response.json([gallery]);
    }
    if(url.hostname==="oidc.vercel.com")return Response.json({token:jwt,expiry:Math.floor(Date.now()/1000)+3600});
    if(url.hostname==="sts.googleapis.com")return Response.json({access_token:"fixture"});
    if(url.hostname==="iamcredentials.googleapis.com")return Response.json({accessToken:"fixture",expireTime:new Date(Date.now()+800000).toISOString()});
    if(url.hostname==="www.googleapis.com"){
      const id=url.pathname.split("/").at(-1);
      if(id==="files")return Response.json({files:hasPhoto?[{id:"fixture-photo",parents:[folder],mimeType:"image/jpeg"}]:[]});
      return Response.json({id,parents:[id===folder?root:"unrelated-root"],mimeType:"application/vnd.google-apps.folder"});
    }
    throw Error("Unexpected request");
  };
  async function call(action,body={},role="admin"){
    const res={setHeader(){},status(n){this.code=n;return this;},json(data){this.data=data;}};
    await handler({headers:{authorization:"Bearer "+role},body,query:{action,slug:gallery.slug},method:"POST"},res);
    return res;
  }
  assert.equal((await call("admin-link-booking",{booking,folder},"customer")).code,403);
  assert.equal((await call("admin-link-booking",{booking,folder:"unrelated-folder"})).code,400);
  assert.equal(links,0);
  const link=await call("admin-link-booking",{booking,folder}); assert.equal(link.data.slug,gallery.slug,link.data.error);
  assert.equal(links,1);
  assert.equal((await call("admin-publish")).code,400);
  assert.equal(gallery.needs_code,true);
  hasPhoto=true;
  const first=await call("admin-publish");
  assert.equal(first.code,200);
  assert.equal(gallery.access_hash,digestCode(first.data.code));
  assert.equal(gallery.needs_code,false);
  await call("admin-unpublish");
  assert.equal((await call("admin-publish")).data.code,undefined);
  assert.equal(gallery.access_hash,digestCode(first.data.code));
});
