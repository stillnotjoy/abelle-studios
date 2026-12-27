// Booking lifecycle is separate from payment and file delivery status.
const CLOSED = new Set(["CANCELLED", "CANCELED", "DECLINED", "EXPIRED", "REJECTED", "VOID"]);
const EDITING_STATES = new Set(["FOR_EDITING", "READY_FOR_DELIVERY", "DELIVERED"]);
const normalize = (value) => String(value ?? "").trim().toUpperCase().replaceAll("_", " ");
const studioDateFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit",
});

export const BOOKING_VIEWS = [
  { id: "UPCOMING", label: "Upcoming", description: "Confirmed shoots scheduled for today or later." },
  { id: "NEEDS_COMPLETION", label: "Needs completion", description: "Past appointments still awaiting a completion update, or records without a valid schedule." },
  { id: "PENDING", label: "Pending", description: "Bookings awaiting approval or payment verification." },
  { id: "COMPLETED", label: "Completed", description: "Shoots marked complete, including those still being edited." },
  { id: "CANCELLED", label: "Cancelled", description: "Cancelled, declined or expired booking requests." },
  { id: "ALL", label: "All", description: "Your complete booking history." },
];

export function studioToday(now = new Date()) {
  const parts = Object.fromEntries(studioDateFormat.formatToParts(now).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function isShootCompleted(booking) {
  return normalize(booking.shoot_status) === "COMPLETED" ||
    normalize(booking.booking_status) === "COMPLETED" ||
    Boolean(booking.shoot_completed_at || booking.delivered_at) ||
    EDITING_STATES.has(String(booking.post_production_status || "").trim().toUpperCase());
}

export function getBookingView(booking, today = studioToday()) {
  const status = normalize(booking.booking_status);
  const shootStatus = normalize(booking.shoot_status);
  if (CLOSED.has(status) || CLOSED.has(shootStatus)) return "CANCELLED";
  if (isShootCompleted(booking)) return "COMPLETED";
  if (/^(PENDING|AWAITING|UNCONFIRMED|REQUESTED|HOLD)(\b|$)/.test(status)) return "PENDING";
  const date = String(booking.shoot_date || "");
  // Keep all of today's sessions visible until explicitly marked complete.
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= today ? "UPCOMING" : "NEEDS_COMPLETION";
}

export function canCompleteShoot(booking, today = studioToday()) {
  const view = getBookingView(booking, today);
  return ["UPCOMING", "NEEDS_COMPLETION"].includes(view);
}

export function filterBookings(bookings, { view, today, search = "", payment = "ALL", from = "", to = "" }) {
  const query = search.trim().toLowerCase();
  return bookings.filter((booking) => {
    const date = String(booking.shoot_date || "");
    return (view === "ALL" || getBookingView(booking, today) === view) &&
      (payment === "ALL" || booking.payment_status === payment) &&
      (!from || (date && date >= from)) &&
      (!to || (date && date <= to)) &&
      (!query || [booking.client_name, booking.booking_reference, booking.package_title,
        booking.shoot_date, booking.shoot_time, booking.email, booking.phone].join(" ").toLowerCase().includes(query));
  }).sort((a, b) => {
    const aDate = String(a.shoot_date || "");
    const bDate = String(b.shoot_date || "");
    if (!aDate || !bDate) return Number(!aDate) - Number(!bDate);
    const schedule = aDate.localeCompare(bDate) || String(a.shoot_time || "").localeCompare(String(b.shoot_time || ""));
    return view === "UPCOMING" || view === "NEEDS_COMPLETION" || view === "PENDING" ? schedule : -schedule;
  });
}
