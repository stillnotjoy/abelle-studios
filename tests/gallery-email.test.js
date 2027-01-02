import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { createHmac } from "node:crypto";
import { galleryMessage, deliverGallery } from "../server/galleryEmail.js";
import { digestCode, newCode } from "../server/gallerySecurity.js";
const code=newCode(), to="owner@example.test";
const g={slug:"a".repeat(32),title:"Family <test> & friends",access_hash:digestCode(code),published:true,expires_at:"2099-01-01T15:59:59Z"};
const env={VERCEL_ENV:"preview",VERCEL_URL:"abelle-studios-example-gabrielle-gamboas-projects.vercel.app",GOOGLE_APPS_SCRIPT_URL:"https://script.google.com/macros/s/test/exec",GOOGLE_APPS_SCRIPT_SECRET:"test",GALLERY_MAIL_KEY:"x".repeat(32)};
const message=galleryMessage(g,{to,code},env);
test("review checks publication, expiry, recipient and code",()=>{
  for(const patch of [{published:false},{expires_at:"2001-01-01"}]) assert.throws(()=>galleryMessage({...g,...patch},{to,code},env));
  for(const patch of [{code:newCode()},{to:"a@example.test,b@example.test"},{to:to+"\nBcc: bad@example.test"}]) assert.throws(()=>galleryMessage(g,{to,code,...patch},env));
  assert.ok(message.html.includes("&lt;test&gt; &amp;"));
  assert.ok(!message.link.includes(code));
  assert.ok(message.subject.startsWith("[Studio test]"));
  assert.equal(galleryMessage(g,{to,code},{VERCEL_ENV:"production"}).link,"https://abellestudios.xyz/gallery/"+g.slug);
});
test("only the approved draft reaches the authenticated Apps Script handler, once",async t=>{
  const original=global.fetch; t.after(()=>global.fetch=original);
  let count=0, cache=new Map(), payload;
  const send=runInNewContext(readFileSync(new URL("../apps-script/GalleryEmail.gs",import.meta.url),"utf8")+"\nsendGalleryEmail_",{
    SECRET_TOKEN:"test",PropertiesService:{getScriptProperties:()=>({getProperty:()=>env.GALLERY_MAIL_KEY})},
    Utilities:{Charset:{},computeHmacSha256Signature:(data,key)=>createHmac("sha256",key).update(data).digest(),base64Encode:b=>b.toString("base64")},
    LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})},
    CacheService:{getScriptCache:()=>({get:k=>cache.get(k),put:(k,v)=>cache.set(k,v)})},
    GmailApp:{sendEmail(recipient,subject,body,options){count++;assert.equal(recipient,to);assert.equal(options.htmlBody,message.html);assert.equal(body,message.text)}}
  });
  global.fetch=async (_,opts)=>{payload=JSON.parse(opts.body);return Response.json(send(payload))};
  await assert.rejects(deliverGallery(galleryMessage(g,{to:"other@example.test",code},env),message.review,env));
  await assert.rejects(deliverGallery(message,message.review,{...env,GALLERY_MAIL_KEY:""}));
  assert.equal(count,0);
  for(let i=0;i<2;i++) assert.equal((await deliverGallery(message,message.review,env)).sent,true);
  assert.equal(send({...payload,html:"tampered"}).ok,false);
  assert.equal(send({...payload,secret:"wrong"}).ok,false);
  assert.equal(count,1);
});
