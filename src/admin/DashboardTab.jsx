import { ArrowUpRight, CalendarCheck2, CalendarDays, CircleDollarSign, RefreshCw, WalletCards, ChevronLeft, ChevronRight, Image as ImageIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { adminFetch } from "./adminApi";

const ZONE = "Asia/Manila";
const money = n => new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", maximumFractionDigits: 2 }).format(Number(n || 0));
const dateKey = b => String(b.shoot_date || "").slice(0, 10);
const asDate = key => new Date(key + "T12:00:00Z");
const dateLabel = (key, options) => new Intl.DateTimeFormat("en-PH", { timeZone: "UTC", ...options }).format(asDate(key));
const shift = (key, days) => { const d = asDate(key); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
function todayKey() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date()).map(p => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
const weekStart = key => shift(key, -((asDate(key).getUTCDay() + 6) % 7));
const status = b => String(b.booking_status || "").toUpperCase();
const excluded = b => ["CANCELLED", "CANCELED", "DECLINED", "EXPIRED", "REJECTED", "VOID"].includes(status(b));
const confirmed = b => ["CONFIRMED", "PAID / CONFIRMED", "MANUAL / CONFIRMED"].includes(status(b));
const editing = b => b.post_production_status !== "DELIVERED" && (b.shoot_status === "COMPLETED" || ["FOR_EDITING", "READY_FOR_DELIVERY"].includes(b.post_production_status));
const balance = b => Number(b.remaining_balance || 0);
const sum = (rows, getter) => rows.reduce((total, row) => total + getter(row), 0);
const paymentLabel = s => ({ PAID: "Paid", PARTIAL: "Partial", UNPAID: "Pay in studio" }[s] || "Pending");
const paymentClass = s => ({ PAID: "paid", PARTIAL: "partial", UNPAID: "studio" }[s] || "pending");
function timeLabel(value) {
  const match = String(value || "").match(/^(\d{1,2}):(\d{2})/);
  if (!match) return "Time not set";
  const h = Number(match[1]);
  return `${h % 12 || 12}:${match[2]} ${h >= 12 ? "PM" : "AM"}`;
}
async function getData(url) {
  const response = await adminFetch(url);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "Could not load studio data.");
  return body;
}
function Metric({ label, value, caption, icon: Icon }) {
  return <article className="crm-metric-card"><div><p>{label}</p><strong>{value}</strong><span>{caption}</span></div><div className="crm-metric-icon"><Icon size={19} strokeWidth={1.7} /></div></article>;
}
function Empty({ children }) { return <div className="crm-studio-empty">{children}</div>; }
function Heading({ title, note, action, onClick }) {
  return <div className="crm-card-heading"><div><h3>{title}</h3>{note && <p>{note}</p>}</div>{action && <button type="button" onClick={onClick}>{action}<ArrowUpRight size={15} /></button>}</div>;
}
function PaymentBadge({ booking }) {
  return <span className={`crm-status-badge crm-status-${paymentClass(booking.payment_status)}`}>{paymentLabel(booking.payment_status)}</span>;
}
function BookingList({ bookings, loading, unavailable, showBalance }) {
  if (loading) return <Empty>Loading bookings…</Empty>;
  if (unavailable) return <Empty>Booking data unavailable. Try refreshing.</Empty>;
  if (!bookings.length) return <Empty>{showBalance ? "No outstanding upcoming balances." : "No sessions scheduled."}</Empty>;
  return <div className="crm-studio-list">{bookings.map(b => <div className="crm-studio-list-row" key={b.id}>
    <div className="crm-studio-date"><span>{dateKey(b) ? dateLabel(dateKey(b), { month: "short" }) : "—"}</span><strong>{dateKey(b).slice(8) || "—"}</strong></div>
    <div className="crm-studio-list-person"><strong>{b.client_name}</strong><span>{b.package_title}</span></div>
    <div className="crm-studio-list-time">{showBalance ? money(balance(b)) : timeLabel(b.shoot_time)}</div>
    <PaymentBadge booking={b} />
  </div>)}</div>;
}

export default function DashboardTab({ onNavigate, onCreateBooking }) {
  const today = todayKey();
  const month = today.slice(0, 7);
  const monthStart = month + "-01";
  const last = new Date(Date.UTC(Number(month.slice(0,4)), Number(month.slice(5)), 0)).getUTCDate();
  const monthEnd = month + "-" + last;
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, hour: "2-digit", hourCycle: "h23" }).format(new Date()));
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const [bookings, setBookings] = useState([]);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [bookingError, setBookingError] = useState("");
  const [reportError, setReportError] = useState("");
  const [selected, setSelected] = useState(today);

  const refresh = useCallback(async () => {
    setLoading(true); setBookingError(""); setReportError("");
    const [b, r] = await Promise.allSettled([
      getData("/api/admin-manual-bookings"),
      getData(`/api/admin-revenue-report?start=${monthStart}&end=${monthEnd}`)
    ]);
    if (b.status === "fulfilled" && Array.isArray(b.value.bookings)) setBookings(b.value.bookings);
    else { setBookings([]); setBookingError("Bookings could not be loaded."); }
    if (r.status === "fulfilled" && r.value.summary) setReport(r.value);
    else { setReport(null); setReportError("Revenue could not be loaded."); }
    setLoading(false);
  }, [monthStart, monthEnd]);
  useEffect(() => { refresh(); }, [refresh]);

  const data = useMemo(() => {
    const active = bookings.filter(b => !excluded(b)).sort((a, b) => (dateKey(a) + (a.shoot_time || "")).localeCompare(dateKey(b) + (b.shoot_time || "")));
    const upcoming = active.filter(b => dateKey(b) >= today && b.shoot_status !== "COMPLETED");
    const editingRows = active.filter(editing);
    const unpaid = upcoming.filter(b => balance(b) > 0);
    const pending = upcoming.filter(b => !confirmed(b));
    const calendarIssues = upcoming.filter(b => confirmed(b) && String(b.calendar_status || "").toUpperCase() !== "NOT_REQUIRED" && (!["CREATED", "SYNCED"].includes(String(b.calendar_status || "").toUpperCase()) || !b.calendar_event_id));
    return { active, upcoming, editingRows, unpaid, pending, calendarIssues, confirmedCount: upcoming.filter(confirmed).length, outstanding: sum(unpaid, balance), payInStudio: sum(upcoming.filter(b => b.payment_status === "UNPAID"), balance) };
  }, [bookings, today]);

  const days = Array.from({ length: 7 }, (_, i) => shift(weekStart(selected), i));
  const daily = data.active.filter(b => dateKey(b) === selected);
  const trend = Array.isArray(report?.trend) ? report.trend : [];
  const dailyTrend = trend.every(t => String(t.key || "").length === 10);
  const weeks = dailyTrend ? Array.from({ length: Math.ceil(last / 7) }, (_, i) => ({
    label: `${i * 7 + 1}–${Math.min((i + 1) * 7, last)}`,
    amount: sum(trend.filter(t => String(t.key).startsWith(month) && Math.floor((Number(String(t.key).slice(8)) - 1) / 7) === i), t => Number(t.amount || 0))
  })) : [{ label: "Month", amount: Number(report?.summary?.netCollected || 0) }];
  const maximum = Math.max(1, ...weeks.map(w => Math.abs(w.amount)));
  const bookingValue = v => loading || bookingError ? "—" : v;
  const reportValue = v => loading || reportError ? "—" : v;
  const attention = [
    { label: "Bookings awaiting confirmation", count: data.pending.length, icon: CalendarCheck2, tab: "Bookings" },
    { label: "Calendar status needs attention", count: data.calendarIssues.length, icon: CalendarDays, tab: "Bookings" },
    { label: "Upcoming balances due", count: data.unpaid.length, icon: WalletCards, tab: "Bookings" },
    { label: "Shoots in editing or delivery", count: data.editingRows.length, icon: ImageIcon, tab: "Editing Queue" },
  ].filter(item => item.count > 0);
  return <div className="crm-dashboard crm-studio-dashboard">
    <div className="crm-dashboard-toolbar">
      <div className="crm-dashboard-welcome">
        <p className="crm-dashboard-eyebrow">{dateLabel(today, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}</p>
        <h1>{greeting}, Gabrielle.</h1>
        <p>Here’s what’s happening at Abelle Studios.</p>
      </div>
      <div className="crm-dashboard-toolbar-actions">
        <button type="button" className="crm-dashboard-refresh" onClick={refresh} disabled={loading}><RefreshCw size={17} className={loading ? "crm-icon-spinning" : ""} /> Refresh</button>
        <button type="button" className="crm-dashboard-primary-action" onClick={onCreateBooking}><CalendarCheck2 size={17} /> New booking</button>
      </div>
    </div>
    {(bookingError || reportError) && <div className="crm-dashboard-error" role="alert">{[bookingError, reportError].filter(Boolean).join(" ")} Please refresh to try again.</div>}
    <section className="crm-metric-grid">
      <Metric label="Confirmed bookings" value={bookingValue(data.confirmedCount)} caption="Upcoming sessions" icon={CalendarCheck2} />
      <Metric label="Revenue collected" value={reportValue(money(report?.summary?.netCollected))} caption="This month • net payments" icon={WalletCards} />
      <Metric label="Outstanding balance" value={bookingValue(money(data.outstanding))} caption="Upcoming bookings" icon={CircleDollarSign} />
      <Metric label="Editing & delivery" value={bookingValue(data.editingRows.length)} caption="Shoots awaiting completion" icon={ImageIcon} />
    </section>
    <section className="crm-studio-grid">
      <article className="crm-dashboard-card">
        <Heading title="Revenue overview" note={dateLabel(monthStart, { month: "long", year: "numeric" }) + " · net collections"} action="Finances" onClick={() => onNavigate("Revenue")} />
        <div className="crm-studio-chart-total">{reportValue(money(report?.summary?.netCollected))}</div>
        {loading || reportError ? <Empty>{loading ? "Loading revenue…" : "Revenue unavailable."}</Empty> : <div className="crm-studio-chart" aria-label="Net collections by period">
          {weeks.map(w => <div key={w.label} className="crm-studio-bar-column"><strong>{money(w.amount)}</strong><div className="crm-studio-bar-track"><i className={w.amount < 0 ? "is-negative" : ""} style={{ height: `${Math.abs(w.amount) / maximum * 100}%` }} /></div><span>{w.label}</span></div>)}
        </div>}
        {Number(report?.dataQuality?.historicalCount || 0) > 0 && <p className="crm-studio-chart-note">Includes imported payment totals dated by shoot date; see Finances.</p>}
      </article>
      <article className="crm-dashboard-card">
        <Heading title="Studio schedule" note={dateLabel(selected, { weekday: "long", month: "long", day: "numeric" })} action="Calendar" onClick={() => onNavigate("Calendar")} />
        <div className="crm-studio-week-controls"><button type="button" aria-label="Previous week" onClick={() => setSelected(shift(selected, -7))}><ChevronLeft size={16} /></button><strong>{dateLabel(days[0], { month: "short", day: "numeric" })} – {dateLabel(days[6], { month: "short", day: "numeric" })}</strong><button type="button" aria-label="Next week" onClick={() => setSelected(shift(selected, 7))}><ChevronRight size={16} /></button><button type="button" onClick={() => setSelected(today)}>Today</button></div>
        <div className="crm-studio-week">{days.map(day => <button type="button" key={day} aria-pressed={selected === day} className={selected === day ? "is-selected" : ""} onClick={() => setSelected(day)}><span>{dateLabel(day, { weekday: "short" })}</span><strong>{day.slice(8)}</strong><i className={data.active.some(b => dateKey(b) === day) ? "has-booking" : ""} /></button>)}</div>
        <BookingList bookings={daily} loading={loading} unavailable={bookingError} />
      </article>
      <article className="crm-dashboard-card">
        <Heading title="Upcoming bookings" note="Your next studio sessions" action="View all" onClick={() => onNavigate("Bookings")} />
        <BookingList bookings={data.upcoming.slice(0, 5)} loading={loading} unavailable={bookingError} />
      </article>
      <article className="crm-dashboard-card crm-studio-attention">
        <Heading title="Needs your attention" note="Keep your studio running smoothly" />
        {loading || bookingError ? <Empty>{loading ? "Loading tasks…" : "Booking data unavailable."}</Empty> : attention.length ? <div>{attention.map(({ label, count, icon: Icon, tab }) => <button type="button" key={label} className="crm-studio-task" onClick={() => onNavigate(tab)}><span className="crm-studio-task-icon"><Icon size={17} /></span><span>{label}</span><strong>{count}</strong><ArrowUpRight size={15} /></button>)}</div> : <Empty>All caught up.</Empty>}
        <div className="crm-studio-cash"><span>Expected pay in studio</span><strong>{bookingValue(money(data.payInStudio))}</strong><button type="button" onClick={() => onNavigate("Revenue")}>View finances <ArrowUpRight size={14} /></button></div>
      </article>
      <article className="crm-dashboard-card crm-studio-outstanding">
        <Heading title="Outstanding payments" note="Balances on upcoming bookings" action="View bookings" onClick={() => onNavigate("Bookings")} />
        <BookingList bookings={data.unpaid.slice(0, 5)} loading={loading} unavailable={bookingError} showBalance />
      </article>
    </section>
  </div>;
}
