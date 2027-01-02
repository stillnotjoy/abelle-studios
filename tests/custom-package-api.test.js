import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import * as packageHelpers from "../lib/manual-booking-package.js";

// Exercise the actual API handler with isolated dependency stubs. No live writes or notifications.
const source = readFileSync(new URL("../api/admin-manual-bookings.js", import.meta.url), "utf8")
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];\s*/gm, "")
  .replace("export const config", "const config")
  .replace("export default async function handler", "async function handler");
const incoming = {clientName:"Test only", email:"", phone:"", packageId:packageHelpers.CUSTOM_PACKAGE_ID, customPackageName:"Holiday Special",customPackagePrice:"1499.50", customPackageDuration:"90",shootDate:"2099-01-01",shootTime:"10:00",paymentStatus:"PARTIAL",amountPaid:500,paymentMethod:"CASH",additionalItems:[{type:"CUSTOM",name:"Print",price:100}],notes:"Backdrop included"};
function setup({booking,blocked=[]}={}) {
  const writes=[],calendar=[],payment=[];
  const deps = {...packageHelpers,process:{env:{SUPABASE_URL:"https://mock.invalid",SUPABASE_SERVICE_ROLE_KEY:"mock"}},requireAdmin:async()=>true,
    getCrmBookedTimes:async()=>blocked,recordPaymentTransaction:async x=>payment.push(x),
    createManualCalendarBooking:async x=>{calendar.push(["create",x]);return {eventId:"new-event"}},
    validateCalendarBookingUpdate:async x=>{calendar.push(["validate",x]);return {eventId:booking.calendar_event_id,validated:true}},
    updateCalendarBooking:async x=>{calendar.push(["update",x]);return {eventId:booking.calendar_event_id,updated:true}},
    fetch:async (url,opts={}) => {
      const route=url.split("/rest/v1/")[1],method=opts.method||"GET";
      let records;
      if(route.startsWith("abelle_packages?")) records=[{id:"solo",name:"Solo",default_price:699,duration_minutes:30,is_active:true}];
      else if(route.startsWith("manual_bookings")) {
        if(method==="GET") records=booking?[booking]:[];
        else {const payload=JSON.parse(opts.body);writes.push({method,payload});records=[{id:"mock-booking",...booking,...payload}];}
      }
      else throw new Error("Unexpected mock request: "+route);
      return {ok:true,text:async()=>JSON.stringify(records)};
    }
  };
  const handler=new Function(...Object.keys(deps),source+"\nreturn handler;")(...Object.values(deps));
  return {writes,calendar,payment,async request(method,body) {
    const result={};await handler({method,body},{status(code){result.status=code;return this},json(data){result.data=data;return this}});return result;
  }};
}
test("custom booking writes snapshot and correct balance, calendar title/duration and payment ledger",async()=>{
  const ctx=setup();
  const r=await ctx.request("POST",incoming);
  assert.equal(r.status,201,JSON.stringify(r.data));
  const payload=ctx.writes[0].payload;
  assert.equal(payload.package_title,"Holiday Special + Print");
  assert.equal(payload.package_price,1599.5);
  assert.equal(payload.amount_paid,500);
  assert.equal(payload.remaining_balance,1099.5);
  assert.equal(payload.package_details.basePrice,1499.5);
  assert.equal(ctx.calendar[0][1].duration_minutes,90);
  assert.equal(ctx.payment[0].amount,500);
});
test("invalid custom package cannot write or notify",async()=>{
  const ctx=setup();
  const r=await ctx.request("POST",{...incoming,customPackagePrice:""});
  assert.equal(r.status,400);
  assert.equal(ctx.writes.length,0);
  assert.equal(ctx.calendar.length,0);
});
test("long custom session cannot overlap the next CRM slot",async()=>{
  const ctx=setup({blocked:["11:00"]});
  const r=await ctx.request("POST",incoming);
  assert.equal(r.status,409);
  assert.equal(ctx.writes.length,0);
});
test("edit custom package preserves already paid amounts, synchronises name and duration",async()=>{
  const booking={id:"mock-booking",booking_reference:"AB-M-X-990101-1000",booking_status:"CONFIRMED",calendar_status:"CREATED",calendar_event_id:"existing-event",amount_paid:500,package_price:1599.5};
  const ctx=setup({booking});
  const r=await ctx.request("PATCH",{...incoming,action:"update_booking",id:booking.id,customPackageName:"Updated Theme",customPackagePrice:"1800",customPackageDuration:"60"});
  assert.equal(r.status,200,JSON.stringify(r.data));
  assert.equal(ctx.writes[0].payload.package_title,"Updated Theme + Print");
  assert.equal(ctx.writes[0].payload.remaining_balance,1400);
  assert.equal(ctx.calendar[0][1].duration_minutes,60);
  assert.equal(ctx.calendar[1][0],"update");
  assert.equal(ctx.payment.length,0);
  assert.equal(r.data.notificationsSent,false);
});
test("override for known package only changes the individual booking",async()=>{
  const ctx=setup();
  const r=await ctx.request("POST",{...incoming,packageId:"solo",priceOverrideEnabled:true,priceOverride:"599",additionalItems:[],amountPaid:0,paymentStatus:"UNPAID"});
  assert.equal(r.status,201,JSON.stringify(r.data));
  assert.equal(ctx.writes[0].payload.package_price,599);
  assert.equal(ctx.writes[0].payload.package_title,"Solo");
  assert.equal(ctx.writes[0].payload.package_details.priceOverridden,true);
});
