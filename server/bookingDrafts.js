// Drafts are isolated from manual_bookings so no booking side effects can run.
export const isDraftId = (value) =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

const fields = {
  clientName: 120, email: 254, phone: 40, packageId: 100,
  customPackageName: 120, customPackagePrice: 30, customPackageDuration: 10, priceOverride: 30,
  shootDate: 10, shootTime: 8, amountPaid: 30, paymentReference: 200,
  paymentDate: 10, notes: 10000,
};
const text = (value, limit) => String(typeof value === "string" || typeof value === "number" ? value : "").slice(0, limit);
const choice = (value, options, fallback) => options.includes(value) ? value : fallback;

export function normalizeDraftForm(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Draft form is required.");
  const form = Object.fromEntries(Object.entries(fields).map(([key, limit]) => [key, text(input[key], limit)]));
  form.priceOverrideEnabled = input.priceOverrideEnabled === true;
  form.isHistoricalBooking = input.isHistoricalBooking === true;
  form.historicalWorkflowStatus = choice(input.historicalWorkflowStatus, ["DELIVERED", "FOR_EDITING"], "DELIVERED");
  form.paymentStatus = choice(input.paymentStatus, ["UNPAID", "PARTIAL", "PAID"], "UNPAID");
  form.paymentMethod = choice(input.paymentMethod, ["CASH", "GCASH", "CARD", "BANK_TRANSFER", "OTHER"], "CASH");
  const items = Array.isArray(input.additionalItems) ? input.additionalItems : [];
  if (items.length > 10) throw new Error("A booking can have up to 10 additional items.");
  form.additionalItems = items.map((item, index) => ({
    id: text(item?.id, 100) || `draft-item-${index}`,
    type: item?.type === "PACKAGE" ? "PACKAGE" : "CUSTOM",
    packageId: text(item?.packageId, 100),
    name: text(item?.name, 100),
    price: text(item?.price, 30),
  }));
  return form;
}

export async function listBookingDrafts(request) {
  const drafts = await request("booking_drafts?status=eq.DRAFT&select=id,form,updated_at&order=updated_at.desc&limit=1000");
  // If a previous request created the real booking but draft cleanup failed,
  // never expose that draft as an unfinished booking again.
  const converted = new Set();
  for (let i = 0; i < drafts.length; i += 100) {
    const ids = drafts.slice(i, i + 100).map(({ id }) => id).filter(isDraftId);
    if (!ids.length) continue;
    const existing = await request("manual_bookings?select=id&id=in.(" + ids.join(",") + ")");
    existing.forEach(({ id }) => converted.add(id));
  }
  return drafts.filter(({ id }) => !converted.has(id));
}

export async function handleDraftAction(body, request, send) {
  const id = body.id;
  if (id && !isDraftId(id)) return send(400, { error: "Invalid draft ID." });
  if (body.action === "save_draft") {
    let form;
    try { form = normalizeDraftForm(body.form); }
    catch (error) { return send(400, { error: error.message }); }
    const now = new Date().toISOString();
    if (id) {
      const existing = await request(`manual_bookings?select=id&id=eq.${id}&limit=1`);
      if (existing.length) return send(409, { error: "This draft has already been booked. Refresh Bookings." });
    }
    const rows = await request(id ? `booking_drafts?id=eq.${id}&status=eq.DRAFT` : "booking_drafts", {
      method: id ? "PATCH" : "POST",
      body: JSON.stringify({ form, updated_at: now }),
    });
    if (!rows?.length) return send(409, { error: "Draft is no longer available. Refresh Bookings." });
    return send(id ? 200 : 201, { draft: rows[0] });
  }
  if (!id) return send(400, { error: "Draft ID required." });
  const rows = await request(`booking_drafts?id=eq.${id}&status=eq.DRAFT`, {
    method: "PATCH",
    body: JSON.stringify({ status: "DISCARDED", form: {}, updated_at: new Date().toISOString() }),
  });
  if (!rows?.length) return send(409, { error: "Draft is no longer available. Refresh Bookings." });
  return send(200, { success: true });
}

export async function markDraftConverted(id, request) {
  if (!id) return;
  await request(`booking_drafts?id=eq.${id}&status=eq.DRAFT`, {
    method: "PATCH",
    body: JSON.stringify({ status: "CONVERTED", form: {}, updated_at: new Date().toISOString() }),
  });
}

