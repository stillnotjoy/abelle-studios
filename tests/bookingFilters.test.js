import { test } from "node:test";
import assert from "node:assert/strict";
import { BOOKING_VIEWS, studioToday, getBookingView, filterBookings, canCompleteShoot } from "../src/admin/bookingFilters.js";

const today = "2026-12-27";
const row = (id, fields = {}) => ({
  id, booking_status: "CONFIRMED", shoot_status: "SCHEDULED",
  shoot_date: "2026-12-28", shoot_time: "10:00:00", payment_status: "UNPAID", ...fields,
});
const rows = [
  row("future"), row("today", {shoot_date: today}), row("past", {shoot_date: "2026-12-26"}),
  row("editing", {shoot_status: "COMPLETED", post_production_status: "FOR_EDITING"}),
  row("delivered", {post_production_status: "DELIVERED"}), row("pending", {booking_status: "PENDING"}),
  row("legacy-pending", {booking_status: "PENDING DP PAYMENT"}),
  row("cancelled", {booking_status: "CANCELLED", shoot_status: "COMPLETED"}),
  row("expired", {booking_status: "EXPIRED"}), row("missing", {shoot_date: null}),
  row("paid", {payment_status: "PAID", shoot_date: "2026-12-29", client_name: "Test Client"}),
  row("earlier", {shoot_date: "2026-12-28", shoot_time: "09:00"}),
];
const ids = (view, extra = {}) => filterBookings(rows, {view, today, ...extra}).map(x => x.id);

test("status buckets cover each booking once and keep pending separate from payment state", () => {
  assert.deepEqual(ids("UPCOMING"), ["today", "earlier", "future", "paid"]);
  assert.deepEqual(ids("NEEDS_COMPLETION"), ["past", "missing"]);
  assert.deepEqual(ids("COMPLETED").sort(), ["delivered", "editing"]);
  assert.deepEqual(ids("PENDING").sort(), ["legacy-pending", "pending"]);
  assert.deepEqual(ids("CANCELLED").sort(), ["cancelled", "expired"]);
  assert.equal(ids("ALL").length, rows.length);
  assert.ok(rows.every(x => BOOKING_VIEWS.filter(v => v.id !== "ALL" && getBookingView(x, today) === v.id).length === 1));
});
test("search, payment, and inclusive date filters compose with status", () => {
  assert.deepEqual(ids("UPCOMING", {payment: "PAID", search: "test client", from: "2026-12-29", to: "2026-12-29"}), ["paid"]);
  assert.deepEqual(ids("ALL", {from: "2026-12-30", to: "2026-12-27"}), []);
});
test("studio day uses Philippine time and completed shoots move into Completed immediately", () => {
  assert.equal(studioToday(new Date("2026-12-26T16:00:00Z")), today);
  assert.equal(canCompleteShoot(rows[5], today), false);
  assert.equal(canCompleteShoot(rows[7], today), false);
  assert.equal(canCompleteShoot(rows[2], today), true);
  assert.equal(getBookingView({...rows[2], shoot_status: "COMPLETED", post_production_status: "FOR_EDITING"}, today), "COMPLETED");
});
