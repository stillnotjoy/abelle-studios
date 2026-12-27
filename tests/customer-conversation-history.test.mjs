import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const source = fs.readFileSync(new URL("../api/admin-customer-conversations.js",import.meta.url),"utf8");
const body = source.slice(source.indexOf("async function handleConversationFetch"),source.indexOf("async function handleSendSms"));

function harness({failEmail=false,failSms=false,failSaved=false,sharedSecret=false}={}) {
  const calls=[];
  const rows=[{id:"log1",type:"email",provider:"gmail",subject:"Confirmation",text:"Hello",date:"2026-12-27T08:37:26Z",direction:"outbound"},{id:"log2",type:"email",provider:"gmail",subject:"Saved only",text:"Earlier message",date:"2026-09-01T10:00:00Z",direction:"outbound"}];
  const query={select(){return this},order(){return this},limit(){return this},eq(){return this},or(){return this},then(resolve){return Promise.resolve(failSaved?{data:null,error:new Error("database offline")}:{data:rows,error:null}).then(resolve)}};
  const mockFetch=async(url,opts)=>{
    const parsed=new URL(url);
    calls.push({url:parsed,opts});
    if(opts.method==="GET"){
      if(failSms) throw Object.assign(new Error("timeout"),{name:"TimeoutError"});
      return {ok:true,json:async()=>({ok:true,messages:[{id:"s1",text:"SMS hello",date:"2026-12-27T08:37:27Z",direction:"outbound"}]})};
    }
    if(failEmail) return {ok:true,json:async()=>({ok:false,error:"Unauthorized"})};
    return {ok:true,json:async()=>({ok:true,messages:[{id:"e1",subject:"Confirmation",text:"Hello",date:"2026-12-27T08:37:25Z",direction:"outbound"}]})};
  };
  const fn=new Function("fetch","getSupabaseClient","process",`
    const GOOGLE_APPS_SCRIPT_URL="https://example.test/exec";
    const GOOGLE_APPS_SCRIPT_SECRET="test-bridge";
    const APPS_SCRIPT_REQUEST_HEADERS={};
    const normalizePhone=v=>v;
    const normalizeMessage=v=>v;
    const getMessagesFromPayload=v=>v.messages;
    const normalizeSupabaseConversation=v=>v;
    const normalizeActivity=v=>v;
    const sortByDateDescending=v=>v;
    ${body}; return handleConversationFetch;
  `)(mockFetch,()=>({from:()=>query}),{env:{ABELLE_HISTORY_SECRET:sharedSecret?"test-bridge":"test-independent"}});
  return {calls,run:async()=>{
    let status,payload;
    await fn({query:{phone:"09170000000",email:"test@example.com",start_date:"2099-01-02",end_date:"2099-01-24"}},{status(v){status=v;return this},json(v){payload=v;}});
    return {status,payload};
  }};
}
test("future shoots use a history window through today; exact email lookup, combined history and dedup",async()=>{
 const h=harness();const {status,payload}=await h.run();
 assert.equal(status,200);
 const sms=h.calls.find(c=>c.opts.method==="GET");
 const today=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Manila",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
 assert.equal(sms.url.searchParams.get("end_date"),today);
 assert.ok(sms.url.searchParams.get("start_date")<today);
 const email=JSON.parse(h.calls.find(c=>c.opts.method==="POST").opts.body);
 assert.equal(email.operation,"customer_email_history");
 assert.equal(email.email,"test@example.com"); assert.equal(email.historySecret,"test-independent");
 assert.equal(payload.messages.length,3);
 assert.equal(payload.messages.filter(m=>m.subject==="Confirmation").length,1);
 assert.equal(payload.warning,"");
});
test("provider failures preserve saved and available live history",async()=>{
 const h=harness({failEmail:true});const {payload}=await h.run();
 assert.equal(payload.messages.length,3);
 assert.match(payload.warning,/email history is temporarily unavailable/);
 const h2=harness({failSms:true});const result=await h2.run();
 assert.equal(result.payload.messages.length,2);
 assert.match(result.payload.warning,/SMS history timed out/);
});
test("a saved-record failure keeps live provider history available",async()=>{
 const h=harness({failSaved:true});const {payload,status}=await h.run();
 assert.equal(status,200); assert.equal(payload.messages.length,2);
 assert.match(payload.warning,/saved CRM history could not be loaded/);
});
test("mailbox lookup fails closed without a distinct log secret",async()=>{
 const h=harness({sharedSecret:true});const {payload}=await h.run();
 assert.equal(h.calls.length,1);assert.match(payload.warning,/Live email history is not configured/);
});
