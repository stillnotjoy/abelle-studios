import { LayoutDashboard, CalendarDays, Users, CreditCard, Package, BadgePercent, Image as ImageIcon, Settings as SettingsIcon, LogOut } from "lucide-react";

const groups = [
  { title: "Studio", items: [
    ["Dashboard", "Overview", LayoutDashboard],
    ["Calendar", "Calendar", CalendarDays, ["Blocked Dates"]],
    ["Bookings", "Bookings", CalendarDays],
    ["Customers", "Clients", Users],
    ["Editing Queue", "Editing & delivery", ImageIcon],
    ["Galleries", "Client galleries", ImageIcon],
  ] },
  { title: "Business", items: [
    ["Revenue", "Finances", CreditCard, ["Tax / BIR"]],
    ["Discount Codes", "Discount codes", BadgePercent],
    ["Packages", "Packages & services", Package],
  ] },
];

export default function AdminSidebar({ activeTab, onTabChange, isOpen, onClose, onLogout, isSigningOut }) {
  function renderItem([key, label, Icon, children = []]) {
    const active = activeTab === key || children.includes(activeTab);
    return <button key={key} type="button" className={`crm-nav-item ${active ? "crm-nav-item-active" : ""}`} aria-current={active ? "page" : undefined} onClick={() => { onTabChange(key); onClose?.(); }}>
      <span className="crm-nav-item-icon"><Icon size={18} strokeWidth={1.7} /></span>
      <span className="crm-nav-item-label">{label}</span>
    </button>;
  }
  return (
    <aside className={`crm-sidebar ${isOpen ? "crm-sidebar-open" : ""}`}>
      <div className="crm-sidebar-brand">
        <img src="/assets/logo-full-black.png" alt="Abelle Studios" className="crm-sidebar-logo" />
        <span className="crm-sidebar-subtitle">Studio management</span>
      </div>
      <nav className="crm-sidebar-navigation" aria-label="Admin navigation">
        {groups.map(group => <div className="crm-nav-group" key={group.title}>
          <p className="crm-nav-group-title">{group.title}</p>
          <div className="crm-nav-group-items">{group.items.map(renderItem)}</div>
        </div>)}
      </nav>
      <div className="crm-sidebar-footer">
        {renderItem(["Settings", "Settings", SettingsIcon])}
        <button type="button" className="crm-nav-item crm-logout-button" onClick={onLogout} disabled={isSigningOut}>
          <span className="crm-nav-item-icon"><LogOut size={18} strokeWidth={1.7} /></span>
          <span className="crm-nav-item-label">{isSigningOut ? "Signing out…" : "Log out"}</span>
        </button>
      </div>
    </aside>
  );
}
