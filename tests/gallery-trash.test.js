import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { newSlug, newCode, digestCode, isOpen } from "../server/gallerySecurity.js";
Object.assign(process.env, {
  VERCEL_ENV:"preview", GALLERY_ENABLED:"true", GALLERY_SESSION_SECRET:"test-session-only".repeat(3),
  SUPABASE_URL:"https://fixture.invalid", SUPABASE_SERVICE_ROLE_KEY:"test-only"
});
const {default:handler} = await import("../server/galleryHandler.js");
test("Trash requires admin confirmation and blocks private links, media, editing and email", async t=>{
  const saved=global.fetch;
  t.after(()=>{global.fetch=saved;});
  const slug=newSlug(), code=newCode();
  const g={slug, published:true, access_hash:digestCode(code), session_version:randomUUID(), deleted_at:null};
  let writes=0, external=0;
  global.fetch=async(input,opts)=>{
    const url=new URL(input);
    if(url.hostname!=="fixture.invalid"){ external++; throw Error("Unexpected external request"); }
    if(url.pathname==="/auth/v1/user") return Response.json({app_metadata:{role:opts.headers.Authorization.slice(7)}});
    if(url.pathname==="/rest/v1/rpc/client_galleries_pilot_trash"){
      assert.equal(opts.method,"POST");
      const {operation,items}=JSON.parse(opts.body);
      assert.deepEqual(items,[{slug,deleted_at:g.deleted_at}]);
      writes++;
      g.published=false;
      g.session_version=randomUUID();
      g.deleted_at=operation==="trash"?new Date().toISOString():null;
      return Response.json(1);
    }
    assert.equal(url.pathname,"/rest/v1/client_galleries_pilot");
    assert.equal(opts.method,"GET");
    return Response.json([g]);
  };
  async function request(action,body,role="admin",cookie=""){
    const res={statusCode:200,headers:{},status(n){this.statusCode=n;return this;},setHeader(k,v){this.headers[k]=v;},json(data){this.body=data;}};
    await handler({query:{action,slug},body,method:body?"POST":"GET",headers:{authorization:"Bearer "+role,cookie}},res);
    return res;
  }
  const cookie=(await request("unlock",{code})).headers["Set-Cookie"].split(";")[0];
  const move={confirm:"trash",items:[{slug}]};
  assert.equal((await request("admin-trash",move,"customer")).statusCode,403);
  assert.equal((await request("admin-trash",{items:move.items})).statusCode,400);
  assert.equal((await request("admin-trash",{...move,items:[{slug},{slug}]})).statusCode,400);
  assert.equal((await request("admin-purge",{confirm:"purge",items:[{slug}]})).statusCode,400);
  assert.equal(writes,0);
  assert.equal((await request("admin-trash",move)).body.count,1);
  assert.equal(isOpen({...g,published:true}),false);
  for(const action of ["list","preview","download"])
    assert.equal((await request(action,null,"client",cookie)).statusCode,404);
  assert.equal((await request("unlock",{code})).statusCode,404);
  for(const action of ["admin-email-send","admin-photos","admin-publish","admin-cover","admin-rotate"])
    assert.equal((await request(action,{})).statusCode,404);
  const restore={confirm:"restore",items:[{slug,deleted_at:g.deleted_at}]};
  assert.equal((await request("admin-restore",restore)).body.count,1);
  assert.equal((await request("unlock",{code})).statusCode,404);
  g.published=true;
  assert.equal((await request("list",null,"client",cookie)).statusCode,401);
  assert.equal(writes,2);
  assert.equal(external,0);
});
