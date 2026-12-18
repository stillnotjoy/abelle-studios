import { CalendarDays, Menu, LogOut } from "lucide-react";

export default function AdminTopbar({ onMobileMenuToggle, pageTitle, onNavigate, onLogout, isSigningOut }) {
  return (
    <header className="crm-topbar">
      <button type="button" className="crm-mobile-menu-button" onClick={onMobileMenuToggle} aria-label="Open navigation">
        <Menu size={21} strokeWidth={1.8} />
      </button>
      <div className="crm-studio-breadcrumb"><span>Workspace</span><span aria-hidden="true">/</span><strong>{pageTitle}</strong></div>
      <div className="crm-topbar-actions">
        <button type="button" className="crm-topbar-icon-button" aria-label="Open calendar" title="Open calendar" onClick={() => onNavigate("Calendar")}><CalendarDays size={19} strokeWidth={1.7} /></button>
        <div className="crm-user-profile">
          <div className="crm-user-avatar">G</div>
          <div className="crm-user-details"><strong>Gabrielle</strong><span>Administrator</span></div>
        </div>
        <button type="button" className="crm-topbar-icon-button crm-mobile-logout" aria-label="Log out" title="Log out" disabled={isSigningOut} onClick={onLogout}><LogOut size={18} strokeWidth={1.7} /></button>
      </div>
    </header>
  );
}
