import { useEffect, useState } from "react";

import "./Admin.css";
import "./AdminCRM.css";

import { supabase } from "./lib/supabaseClient";
import AdminLogin from "./admin/AdminLogin";

import AdminSidebar from "./admin/components/AdminSidebar";
import AdminTopbar from "./admin/components/AdminTopbar";

import DashboardTab from "./admin/DashboardTab";
import CalendarTab from "./admin/CalendarTab";
import BookingsTab from "./admin/BookingsTab";
import GalleriesTab from "./gallery/GalleriesTab";
import CustomersTab from "./admin/CustomersTab";
import PostProductionTab from "./admin/PostProductionTab";
import RevenueTab from "./admin/RevenueTab";
import TaxTab from "./admin/TaxTab";
import DiscountCodesTab from "./admin/DiscountCodesTab";
import PackagesTab from "./admin/PackagesTab";
import BlockedDatesTab from "./admin/BlockedDatesTab";
import SettingsTab from "./admin/SettingsTab";
import "./AdminStudioTheme.css";

const PAGE_DETAILS = {
  Dashboard: {
    title: "Overview",
    description:
      "A clear view of your studio bookings, payments, customers, and daily activity.",
  },

  Calendar: {
    title: "Studio Calendar",
    description:
      "See every studio booking and payment status in one schedule.",
  },

  Bookings: {
    title: "Bookings",
    description:
      "Manage online, manual, walk-in, and pay-in-studio bookings.",
  },

  Customers: {
    title: "Clients",
    description:
      "See each client's contact details, booking history, spending, and outstanding balances.",
  },

  "Editing Queue": {
    title: "Editing & delivery",
    description:
      "Move completed shoots through editing, file preparation, and client delivery.",
  },

  Galleries: {
    title: "Client galleries",
    description: "Publish private photo collections and manage client access.",
  },

  Revenue: {
    title: "Finances",
    description:
      "Track collected payments, booked sales, outstanding balances, and payment trends.",
  },

  "Tax / BIR": {
    title: "Tax / BIR Compliance",
    description:
      "Track filing deadlines, estimated tax, payments, expenses, and BIR compliance history.",
  },

  "Discount Codes": {
    title: "Discount Codes",
    description:
      "Create and manage promotional codes for studio packages.",
  },

  Packages: {
    title: "Packages & Services",
    description:
      "Manage your studio packages, prices, deposits, inclusions, and availability.",
  },

  "Blocked Dates": {
    title: "Blocked Dates",
    description:
      "Prevent customers from selecting dates when the studio is unavailable.",
  },

  Settings: {
    title: "Studio Settings",
    description:
      "Manage important studio and booking system preferences.",
  },
};

function Admin() {
  const [session, setSession] =
    useState(null);

  const [
    isCheckingSession,
    setIsCheckingSession,
  ] = useState(true);

  const [activeTab, changeTab] =
    useState("Dashboard");
  const [galleryBooking, setGalleryBooking] = useState(null);
  function setActiveTab(tab) {
    setGalleryBooking(null);
    changeTab(tab);
  }
  function manageGallery(booking) {
    setGalleryBooking({id: booking.id, name: booking.client_name, folder: booking.client_drive_folder_id || booking.client_drive_folder_url});
    changeTab("Galleries");
  }

  const [
    isMobileMenuOpen,
    setIsMobileMenuOpen,
  ] = useState(false);

  const [
    shouldOpenBookingForm,
    setShouldOpenBookingForm,
  ] = useState(false);

  const [isSigningOut, setIsSigningOut] = useState(false);
  const [logoutError, setLogoutError] = useState("");

  async function logout() {
    if (isSigningOut) return;
    setIsSigningOut(true);
    setLogoutError("");
    try {
      const { error } = await supabase.auth.signOut({ scope: "local" });
      if (error) throw error;
      setSession(null);
      setActiveTab("Dashboard");
      setShouldOpenBookingForm(false);
      setIsMobileMenuOpen(false);
    } catch (error) {
      setLogoutError(error.message || "Could not log out. Please try again.");
    } finally {
      setIsSigningOut(false);
    }
  }

  /*
   * Check whether the administrator already
   * has an active Supabase login session.
   *
   * This also listens for future login and
   * logout events.
   */
  useEffect(() => {
    let isMounted = true;

    const loadExistingSession =
      async () => {
        const {
          data,
          error,
        } =
          await supabase.auth.getSession();

        if (error) {
          console.error(
            "Could not load admin session:",
            error
          );
        }

        if (isMounted) {
          setSession(
            data?.session || null
          );

          setIsCheckingSession(false);
        }
      };

    loadExistingSession();

    const {
      data: authListener,
    } =
      supabase.auth.onAuthStateChange(
        (_event, nextSession) => {
          if (!isMounted) {
            return;
          }

          setSession(
            nextSession || null
          );

          setIsCheckingSession(false);
        }
      );

    return () => {
      isMounted = false;

      authListener.subscription.unsubscribe();
    };
  }, []);

  const pageDetails =
    PAGE_DETAILS[activeTab] ||
    PAGE_DETAILS.Dashboard;

  const openNewBooking = () => {
    setShouldOpenBookingForm(true);
    setActiveTab("Bookings");
  };

  /*
   * Show a simple loading screen while
   * Supabase checks the current session.
   */
  if (isCheckingSession) {
    return (
      <main className="crm-auth-loading">
        <img
          src="/assets/logo-full-black.png"
          alt="Abelle Studios"
        />

        <div className="crm-auth-spinner" />

        <p>
          Opening your secure workspace...
        </p>
      </main>
    );
  }

  /*
   * Visitors without a valid Supabase
   * session see the login screen.
   */
  if (!session) {
    return (
      <AdminLogin
        onSignedIn={setSession}
      />
    );
  }

  return (
    <main className="crm-admin-shell">
      <AdminSidebar
        activeTab={activeTab}
        onTabChange={setActiveTab}
        onLogout={logout}
        isSigningOut={isSigningOut}
        isOpen={isMobileMenuOpen}
        onClose={() =>
          setIsMobileMenuOpen(false)
        }
      />

      {isMobileMenuOpen && (
        <button
          type="button"
          className="crm-sidebar-overlay"
          onClick={() =>
            setIsMobileMenuOpen(false)
          }
          aria-label="Close navigation"
        />
      )}

      <div className="crm-content-column">
        <AdminTopbar
          pageTitle={pageDetails.title}
          onNavigate={setActiveTab}
          onLogout={logout}
          isSigningOut={isSigningOut}
          onMobileMenuToggle={() =>
            setIsMobileMenuOpen(
              (current) => !current
            )
          }
        />

        <div className="crm-page-content">
          {logoutError && <div className="crm-dashboard-error" role="alert">{logoutError}</div>}
          {activeTab !== "Dashboard" && (
            <header className="crm-page-header">
              <div>
                <h1>
                  {pageDetails.title}
                </h1>

                <p className="crm-page-description">
                  {
                    pageDetails.description
                  }
                </p>
              </div>
            </header>
          )}

          {(["Calendar", "Blocked Dates"].includes(activeTab) || ["Revenue", "Tax / BIR"].includes(activeTab)) && (
            <nav className="crm-studio-subnav" aria-label="Section navigation">
              {( ["Calendar", "Blocked Dates"].includes(activeTab) ? [["Calendar", "Studio calendar"], ["Blocked Dates", "Blocked dates"]] : [["Revenue", "Revenue"], ["Tax / BIR", "Tax / BIR"]] ).map(([key, label]) => (
                <button type="button" key={key} aria-current={activeTab === key ? "page" : undefined} onClick={() => setActiveTab(key)}>{label}</button>
              ))}
            </nav>
          )}
          <section className="crm-page-body">
            {activeTab === "Dashboard" && (
              <DashboardTab
                onNavigate={setActiveTab}
                onCreateBooking={
                  openNewBooking
                }
              />
            )}

            {activeTab === "Calendar" && (
              <CalendarTab
                onNavigate={setActiveTab}
                onCreateBooking={
                  openNewBooking
                }
              />
            )}

            {activeTab === "Bookings" && (
              <BookingsTab
                onManageGallery={manageGallery}
                shouldOpenForm={
                  shouldOpenBookingForm
                }
                onFormOpened={() =>
                  setShouldOpenBookingForm(
                    false
                  )
                }
              />
            )}

            {activeTab === "Customers" && (
              <CustomersTab />
            )}

            {activeTab ===
              "Editing Queue" && (
              <PostProductionTab onManageGallery={manageGallery} />
            )}

            {activeTab === "Galleries" && <GalleriesTab key={galleryBooking?.id || "all"} booking={galleryBooking} />}

            {activeTab === "Revenue" && (
              <RevenueTab />
            )}

            {activeTab === "Tax / BIR" && (
              <TaxTab />
            )}

            {activeTab ===
              "Discount Codes" && (
              <DiscountCodesTab />
            )}

            {activeTab === "Packages" && (
              <PackagesTab />
            )}

            {activeTab ===
              "Blocked Dates" && (
              <BlockedDatesTab />
            )}

            {activeTab === "Settings" && (
              <SettingsTab />
            )}
          </section>
        </div>
      </div>
    </main>
  );
}

export default Admin;
