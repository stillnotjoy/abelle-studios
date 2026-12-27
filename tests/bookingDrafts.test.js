import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeDraftForm, handleDraftAction, listBookingDrafts, markDraftConverted } from "../server/bookingDrafts.js";

const id = "11111111-1111-4111-8111-111111111111";
const send = (status, data) => ({ status, data });
test("incomplete drafts are accepted without booking validation or unknown data", () => {
  const form = normalizeDraftForm({ clientName: "Test", email: "incomplete@", additionalItems: [{ type: "CUSTOM", name: "", price: "" }], injected: "not retained" });
  assert.equal(form.email, "incomplete@");
  assert.equal(form.shootDate, "");
  assert.equal(form.additionalItems.length, 1);
  assert.equal(form.paymentStatus, "UNPAID");
  assert.equal(form.injected, undefined);
});
test("new draft only writes to draft table", async () => {
  const calls = [];
  const result = await handleDraftAction({ action: "save_draft", form: { notes: "test" } }, async (path, opts) => {
    calls.push([path, opts.method]);
    return [{ id, form: JSON.parse(opts.body).form }];
  }, send);
  assert.equal(result.status, 201);
  assert.deepEqual(calls, [["booking_drafts", "POST"]]);
});
test("resume/update does not write booking table, rejects converted draft", async () => {
  const result = await handleDraftAction({ action: "save_draft", id, form: {} }, async (path) => {
    assert.match(path, /^manual_bookings\?select=id/);
    return [{ id }];
  }, send);
  assert.equal(result.status, 409);
});
test("discard only clears saved draft, not real booking", async () => {
  const result = await handleDraftAction({ action: "discard_draft", id }, async (path, opts) => {
    assert.match(path, /^booking_drafts\?/);
    assert.equal(JSON.parse(opts.body).status, "DISCARDED");
    assert.deepEqual(JSON.parse(opts.body).form, {});
    return [{ id }];
  }, send);
  assert.equal(result.status, 200);
});
test("converted booking hidden if cleanup fails", async () => {
  const result = await listBookingDrafts(async (path) => path.startsWith("booking_drafts") ? [{ id }] : [{ id }]);
  assert.deepEqual(result, []);
  await markDraftConverted(id, async (path, opts) => {
    assert.match(path, /^booking_drafts\?/);
    assert.equal(JSON.parse(opts.body).status, "CONVERTED");
    return [{ id }];
  });
});
