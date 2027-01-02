import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

import {
  CalendarDays,
  CheckCircle2,
  Clock3,
  CreditCard,
  ExternalLink,
  Ellipsis,
  FolderPlus,
  Pencil,
  Plus,
  Search,
  Trash2,
  UsersRound,
  WalletCards,
} from "lucide-react";

import { CUSTOM_PACKAGE_ID, DEFAULT_CUSTOM_DURATION, validateBasePackage, basePriceForForm, restorePackageForm } from "../../lib/manual-booking-package.js";
import { adminFetch } from "./adminApi";
import { isConfirmablePublicBooking } from "../../lib/booking-confirmation.js";
import "./BookingsCRM.css";
import { BOOKING_VIEWS, canCompleteShoot, filterBookings, getBookingView, studioToday } from "./bookingFilters.js";

const DRAFT_VIEW = { id: "DRAFTS", label: "Drafts", description: "Unfinished bookings. No slots reserved or notifications sent." };
const ADMIN_BOOKING_VIEWS = [...BOOKING_VIEWS.slice(0, -1), DRAFT_VIEW, BOOKING_VIEWS.at(-1)];

const MANUAL_BOOKING_SLOTS = [
  { label: "9:00 AM", value: "09:00" },
  { label: "10:00 AM", value: "10:00" },
  { label: "11:00 AM", value: "11:00" },
  { label: "12:00 PM", value: "12:00" },
  { label: "1:00 PM", value: "13:00" },
  { label: "2:00 PM", value: "14:00" },
  { label: "3:00 PM", value: "15:00" },
  { label: "4:00 PM", value: "16:00" },
  { label: "5:00 PM", value: "17:00" },
];

const EMPTY_FORM = {
  isHistoricalBooking: false,
  historicalWorkflowStatus: "DELIVERED",
  clientName: "",
  email: "",
  phone: "",
  packageId: "",
  customPackageName: "",
  customPackagePrice: "",
  customPackageDuration: String(DEFAULT_CUSTOM_DURATION),
  priceOverrideEnabled: false,
  priceOverride: "",
  shootDate: "",
  shootTime: "",
  paymentStatus: "UNPAID",
  amountPaid: "",
  paymentMethod: "CASH",
  paymentReference: "",
  paymentDate: "",
  additionalItems: [],
  notes: "",
};

const EMPTY_PAYMENT_FORM = {
  amountReceived: "",
  paymentMethod: "CASH",
  paymentReference: "",
  paymentDate: "",
  paymentNotes: "",
};

function money(value) {
  return `₱${Number(value || 0).toLocaleString(
    "en-PH"
  )}`;
}

function getTodayInputValue() {
  const now = new Date();

  const localDate = new Date(
    now.getTime() -
      now.getTimezoneOffset() * 60000
  );

  return localDate
    .toISOString()
    .slice(0, 10);
}

function readBookingExtras(
  booking,
  studioPackages
) {
  const notes = String(
    booking?.notes || ""
  );

  const extrasMatch = notes.match(
    /^Additional items:\s*(.*?)(?:\n\n|$)/s
  );

  const cleanedNotes = extrasMatch
    ? notes
        .replace(extrasMatch[0], "")
        .trim()
    : notes;

  const additionalItems = extrasMatch
    ? extrasMatch[1]
        .split(";")
        .map((entry) =>
          entry.trim()
        )
        .filter(Boolean)
        .map((entry, index) => {
          const itemMatch = entry.match(
            /^(.*?)\s+[—-]\s+₱?([\d,.]+)$/
          );

          const name = String(
            itemMatch?.[1] || entry
          ).trim();

          const price = Number(
            String(
              itemMatch?.[2] || "0"
            ).replaceAll(",", "")
          );

          const matchingPackage =
            studioPackages.find(
              (studioPackage) =>
                studioPackage.name ===
                name
            );

          return {
            id: `existing-${index}-${name}`,
            type: matchingPackage
              ? "PACKAGE"
              : "CUSTOM",
            packageId:
              matchingPackage?.id || "",
            name: matchingPackage
              ? ""
              : name,
            price: String(
              Number.isFinite(price)
                ? price
                : 0
            ),
          };
        })
    : [];

  return {
    additionalItems,
    notes: cleanedNotes,
  };
}

function formatBookingDate(value) {
  const parts = String(value || "")
    .split("-")
    .map(Number);

  if (
    parts.length !== 3 ||
    parts.some((part) => !part)
  ) {
    return value || "No date";
  }

  const [year, month, day] = parts;

  return new Intl.DateTimeFormat(
    "en-PH",
    {
      month: "short",
      day: "numeric",
      year: "numeric",
    }
  ).format(
    new Date(year, month - 1, day)
  );
}

function formatBookingTime(value) {
  const [hour, minute] = String(
    value || ""
  )
    .split(":")
    .map(Number);

  if (
    !Number.isFinite(hour) ||
    !Number.isFinite(minute)
  ) {
    return value || "No time";
  }

  return new Intl.DateTimeFormat(
    "en-PH",
    {
      hour: "numeric",
      minute: "2-digit",
    }
  ).format(
    new Date(
      2000,
      0,
      1,
      hour,
      minute
    )
  );
}

function getInitial(name) {
  return (
    String(name || "")
      .trim()
      .charAt(0)
      .toUpperCase() || "A"
  );
}

function getPaymentLabel(status) {
  if (status === "PAID") {
    return "Paid in Full";
  }

  if (status === "PARTIAL") {
    return "Partial Payment";
  }

  return "Pay in Studio";
}

function getPaymentClass(status) {
  if (status === "PAID") {
    return "is-paid";
  }

  if (status === "PARTIAL") {
    return "is-partial";
  }

  return "is-unpaid";
}

async function readJsonResponse(
  response
) {
  const responseText =
    await response.text();

  if (!responseText) {
    return {};
  }

  try {
    return JSON.parse(responseText);
  } catch {
    throw new Error(
      "The server returned an invalid response."
    );
  }
}

// A viewport-positioned action disclosure stays above the table without
// changing any booking row's height, including the last row on the page.
function BookingActionMenu({ clientName, children }) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const menuId = useId();

  const close = (restoreFocus = false) => {
    setOpen(false);
    setPosition(null);
    if (restoreFocus) triggerRef.current?.focus();
  };

  useLayoutEffect(() => {
    if (!open) return;
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!trigger || !menu) return;

    const placeMenu = () => {
      const anchor = trigger.getBoundingClientRect();
      const edge = 10;
      const gap = 7;
      const width = Math.min(232, window.innerWidth - edge * 2);
      const below = window.innerHeight - anchor.bottom - edge - gap;
      const above = anchor.top - edge - gap;
      const desiredHeight = Math.min(menu.scrollHeight + 2, 360);
      const opensAbove = below < desiredHeight && above > below;
      const room = Math.max(0, opensAbove ? above : below);
      const maxHeight = Math.min(360, room);
      const height = Math.min(desiredHeight, maxHeight);
      setPosition({
        left: Math.max(edge, Math.min(anchor.right - width, window.innerWidth - width - edge)),
        top: opensAbove ? Math.max(edge, anchor.top - gap - height) : Math.min(anchor.bottom + gap, window.innerHeight - edge),
        width,
        maxHeight,
      });
    };

    placeMenu();
    // Focus the first available action for keyboard users after positioning.
    const frame = window.requestAnimationFrame(() => menu.querySelector("button:not(:disabled)")?.focus({ preventScroll: true }));

    const outsidePointer = (event) => {
      if (!trigger.contains(event.target) && !menu.contains(event.target)) close();
    };
    const outsideFocus = (event) => {
      if (!trigger.contains(event.target) && !menu.contains(event.target)) close();
    };
    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close(true);
      }
    };
    // Reposition on viewport resize, and close when the surrounding page scrolls.
    const onScroll = (event) => {
      if (!(event.target instanceof Node) || !menu.contains(event.target)) close();
    };
    document.addEventListener("pointerdown", outsidePointer, true);
    document.addEventListener("focusin", outsideFocus);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", placeMenu);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("pointerdown", outsidePointer, true);
      document.removeEventListener("focusin", outsideFocus);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", placeMenu);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open]);

  return (
    <>
      <button
        type="button"
        ref={triggerRef}
        className="crm-booking-action crm-booking-icon-button"
        aria-label={`More actions for ${clientName}`}
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        title="More booking actions"
        onClick={() => open ? close() : setOpen(true)}
      >
        <Ellipsis size={17} aria-hidden="true" />
      </button>
      {open && createPortal(
        <div
          id={menuId}
          ref={menuRef}
          role="group"
          aria-label="Booking actions"
          className="crm-booking-popover"
          style={position || { visibility: "hidden", left: 0, top: 0, width: 232 }}
          onClick={(event) => {
            if (event.target.closest("button:not(:disabled)")) close(true);
          }}
        >
          {children}
        </div>,
        document.body
      )}
    </>
  );
}

function BookingsTab({
  onManageGallery,
  shouldOpenForm = false,
  onFormOpened,
}) {
  const [bookings, setBookings] =
    useState([]);

  const [packages, setPackages] =
    useState([]);
  const [drafts, setDrafts] = useState([]);
  const [activeDraft, setActiveDraft] = useState(null);
  const [draftLoading, setDraftLoading] = useState(true);
  const [draftError, setDraftError] = useState("");
  const [draftNotice, setDraftNotice] = useState("");
  const [discardingDraft, setDiscardingDraft] = useState(null);

  const [form, setForm] =
    useState(EMPTY_FORM);

  const [
    paymentForm,
    setPaymentForm,
  ] = useState(
    EMPTY_PAYMENT_FORM
  );

  const [
    selectedPaymentBooking,
    setSelectedPaymentBooking,
  ] = useState(null);

  const [searchTerm, setSearchTerm] =
    useState("");

  const [bookingView, setBookingView] = useState("UPCOMING");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [today, setToday] = useState(studioToday);

  useEffect(() => {
    const timer = window.setInterval(() => setToday(studioToday()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const [
    paymentFilter,
    setPaymentFilter,
  ] = useState("ALL");

  const [isLoading, setIsLoading] =
    useState(false);

  const [
    isLoadingPackages,
    setIsLoadingPackages,
  ] = useState(false);

  const [isSaving, setIsSaving] =
    useState(false);

  const [
    isRecordingPayment,
    setIsRecordingPayment,
  ] = useState(false);

  const [showForm, setShowForm] =
    useState(false);

  const [
    editingBooking,
    setEditingBooking,
  ] = useState(null);

    const [
    deletingBookingId,
    setDeletingBookingId,
  ] = useState(null);

  const [
    creatingDriveFolderId,
    setCreatingDriveFolderId,
  ] = useState(null);

  const [
    markingShootCompleteId,
    setMarkingShootCompleteId,
  ] = useState(null);

  const [
    confirmingBookingId,
    setConfirmingBookingId,
  ] = useState(null);

  const [
    bookedTimes,
    setBookedTimes,
  ] = useState([]);

  const [
    isCheckingSlots,
    setIsCheckingSlots,
  ] = useState(false);

  const [slotError, setSlotError] =
    useState("");

  const activePackages = useMemo(
    () =>
      packages.filter(
        (studioPackage) =>
          studioPackage.is_active
      ),
    [packages]
  );

  const formPackages =
    editingBooking
      ? packages
      : activePackages;

  const shouldCheckSlots = !form.isHistoricalBooking && !(
    editingBooking && form.shootDate < getTodayInputValue()
  );

  const bookingStats = useMemo(
    () => ({
      total: bookings.length,

      unpaid: bookings.filter(
        (booking) =>
          booking.payment_status ===
          "UNPAID"
      ).length,

      partial: bookings.filter(
        (booking) =>
          booking.payment_status ===
          "PARTIAL"
      ).length,

      paid: bookings.filter(
        (booking) =>
          booking.payment_status ===
            "PAID" ||
          Number(
            booking.remaining_balance ||
              0
          ) <= 0
      ).length,
    }),
    [bookings]
  );

  const viewCounts = useMemo(() => {
    const counts = Object.fromEntries(BOOKING_VIEWS.map(({ id }) => [id, 0]));
    counts.ALL = bookings.length;
    bookings.forEach((booking) => { counts[getBookingView(booking, today)] += 1; });
    return counts;
  }, [bookings, today]);

  const isDraftView = bookingView === "DRAFTS";
  const currentView = ADMIN_BOOKING_VIEWS.find(({ id }) => id === bookingView);
  const filteredDrafts = drafts.filter(({ form: draft }) => {
    const name = draft.packageId === CUSTOM_PACKAGE_ID ? draft.customPackageName : packages.find(({ id }) => String(id) === String(draft.packageId))?.name || "";
    return [draft.clientName, draft.email, draft.phone, draft.shootDate, name].join(" ").toLowerCase().includes(searchTerm.trim().toLowerCase());
  });
  const filteredBookings = useMemo(() => filterBookings(bookings, {
    view: bookingView, today, search: searchTerm, payment: paymentFilter,
    from: dateFrom, to: dateTo,
  }), [bookings, bookingView, today, searchTerm, paymentFilter, dateFrom, dateTo]);

  const hasFilters = Boolean(searchTerm || paymentFilter !== "ALL" || dateFrom || dateTo);

  const selectedPackage =
    formPackages.find(
      (studioPackage) =>
        String(studioPackage.id) ===
        String(form.packageId)
    ) || null;

  const isCustomPackage = form.packageId === CUSTOM_PACKAGE_ID;
  const packageError = validateBasePackage(form, selectedPackage);
  const basePackagePrice = basePriceForForm(form, selectedPackage);

  const additionalItemsTotal =
    form.additionalItems.reduce(
      (total, item) =>
        total +
        Number(item.price || 0),
      0
    );

  const packagePrice =
    Math.round((basePackagePrice + additionalItemsTotal) * 100) / 100;

  const hasInvalidAdditionalItems =
    form.additionalItems.some(
      (item) =>
        item.type === "PACKAGE"
          ? !item.packageId ||
            !Number.isFinite(
              Number(item.price)
            ) ||
            Number(item.price) < 0
          : !item.name.trim() ||
            !Number.isFinite(
              Number(item.price)
            ) ||
            Number(item.price) <= 0
    );

  const enteredAmountPaid =
    Number(form.amountPaid || 0);

  const effectiveAmountPaid =
    editingBooking
      ? Number(
          editingBooking.amount_paid || 0
        )
      : form.paymentStatus === "PAID"
      ? packagePrice
      : form.paymentStatus ===
          "UNPAID"
        ? 0
        : enteredAmountPaid;

  const remainingBalance =
    Math.max(
      packagePrice -
        effectiveAmountPaid,
      0
    );

  const displayedPaymentStatus =
    editingBooking
      ? effectiveAmountPaid <= 0
        ? "UNPAID"
        : remainingBalance <= 0
          ? "PAID"
          : "PARTIAL"
      : form.paymentStatus;

  const selectedPaymentBalance =
    Number(
      selectedPaymentBooking
        ?.remaining_balance || 0
    );

  const selectedPaymentPaid =
    Number(
      selectedPaymentBooking
        ?.amount_paid || 0
    );

  const selectedPaymentPrice =
    Number(
      selectedPaymentBooking
        ?.package_price || 0
    );

  const enteredPaymentAmount =
    Number(
      paymentForm.amountReceived ||
        0
    );

  const resultingAmountPaid =
    Math.min(
      selectedPaymentPaid +
        enteredPaymentAmount,
      selectedPaymentPrice
    );

  const resultingBalance =
    Math.max(
      selectedPaymentBalance -
        enteredPaymentAmount,
      0
    );

  const resultingPaymentStatus =
    resultingBalance <= 0
      ? "Paid in Full"
      : "Partial Payment";

  const loadPackages = async () => {
    try {
      setIsLoadingPackages(true);

      const response = await adminFetch(
        "/api/admin-packages",
        {}
      );

      const data =
        await readJsonResponse(
          response
        );

      if (!response.ok) {
        throw new Error(
          data.error ||
            "Could not load packages."
        );
      }

      const loadedPackages =
        data.packages || [];

      setPackages(loadedPackages);

      const firstActivePackage =
        loadedPackages.find(
          (studioPackage) =>
            studioPackage.is_active
        );

      setForm((current) => {
        const currentPackageExists =
          loadedPackages.some(
            (studioPackage) =>
              studioPackage.is_active &&
              String(
                studioPackage.id
              ) ===
                String(
                  current.packageId
                )
          );

        if (currentPackageExists || current.packageId === CUSTOM_PACKAGE_ID) {
          return current;
        }

        return {
          ...current,
          packageId:
            firstActivePackage?.id ||
            CUSTOM_PACKAGE_ID,
        };
      });
    } catch (error) {
      console.error(
        "Package loading failed:",
        error
      );

      alert(error.message);
    } finally {
      setIsLoadingPackages(false);
    }
  };

  const loadBookings = async () => {
    try {
      setIsLoading(true);

      const response = await adminFetch(
        "/api/admin-manual-bookings",
        {}
      );

      const data =
        await readJsonResponse(
          response
        );

      if (!response.ok) {
        throw new Error(
          data.error ||
            "Could not load bookings."
        );
      }

      setBookings(
        data.bookings || []
      );
    } catch (error) {
      console.error(
        "Booking loading failed:",
        error
      );

      alert(error.message);
    } finally {
      setIsLoading(false);
    }
  };

  const loadDrafts = async () => {
    setDraftLoading(true);
    setDraftError("");
    try {
      const response = await adminFetch("/api/admin-manual-bookings?view=drafts", { cache: "no-store" });
      const data = await readJsonResponse(response);
      if (!response.ok) throw new Error(data.error || "Could not load drafts.");
      setDrafts(data.drafts || []);
    } catch (error) {
      setDraftError(error.message);
    } finally {
      setDraftLoading(false);
    }
  };

  useEffect(() => {
    loadPackages();
    loadBookings();
    loadDrafts();
  }, []);

  useEffect(() => {
    if (
      !showForm ||
      !form.shootDate ||
      !shouldCheckSlots
    ) {
      setBookedTimes([]);
      setSlotError("");
      setIsCheckingSlots(false);
      return;
    }

    let isCancelled = false;

    const checkAvailableSlots =
      async () => {
        try {
          setIsCheckingSlots(true);
          setSlotError("");

          const response = await fetch(
            `/api/available-slots?date=${encodeURIComponent(
              form.shootDate
            )}`
          );

          const data =
            await readJsonResponse(
              response
            );

          if (!response.ok) {
            throw new Error(
              data.error ||
                "Could not check available times."
            );
          }

          if (!isCancelled) {
            setBookedTimes(
              Array.isArray(
                data.bookedTimes
              )
                ? data.bookedTimes
                : []
            );
          }
        } catch (error) {
          console.error(
            "Availability check failed:",
            error
          );

          if (!isCancelled) {
            setBookedTimes([]);
            setSlotError(
              error.message
            );
          }
        } finally {
          if (!isCancelled) {
            setIsCheckingSlots(false);
          }
        }
      };

    checkAvailableSlots();

    return () => {
      isCancelled = true;
    };
  }, [
    form.isHistoricalBooking,
    form.shootDate,
    showForm,
    shouldCheckSlots,
  ]);

  useEffect(() => {
    if (
      !shouldOpenForm ||
      isLoadingPackages
    ) {
      return;
    }

    setSelectedPaymentBooking(
      null
    );

    setEditingBooking(null);
    setActiveDraft(null);

    setForm({
      ...EMPTY_FORM,
      packageId:
        activePackages[0]?.id ||
        CUSTOM_PACKAGE_ID,
      paymentDate:
        getTodayInputValue(),
    });

    setShowForm(true);
    onFormOpened?.();
  }, [
    shouldOpenForm,
    isLoadingPackages,
    activePackages.length,
    onFormOpened,
  ]);

  const updateForm = (event) => {
    const {
      name,
      value,
      type,
      checked,
    } =
      event.target;

    setForm((current) => {
      if (
        name ===
        "isHistoricalBooking"
      ) {
        return {
          ...current,
          isHistoricalBooking:
            type === "checkbox"
              ? checked
              : false,
          shootDate: "",
          shootTime: "",
        };
      }

      if (name === "shootDate") {
        return {
          ...current,
          shootDate: value,
          shootTime: "",
        };
      }

      if (
        name === "paymentStatus"
      ) {
        return {
          ...current,
          paymentStatus: value,
          amountPaid:
            value === "PAID"
              ? String(packagePrice)
              : value === "UNPAID"
                ? ""
                : current.amountPaid,
        };
      }

      if (name === "packageId") {
        const nextPackage =
          formPackages.find(
            (studioPackage) =>
              String(
                studioPackage.id
              ) === String(value)
          );

        const nextPrice = Number(
          nextPackage?.default_price ||
            0
        );

        return {
          ...current,
          packageId: value,
          priceOverrideEnabled: false,
          priceOverride: "",
          amountPaid:
            current.paymentStatus ===
            "PAID"
              ? String(nextPrice)
              : current.paymentStatus ===
                  "UNPAID"
                ? ""
                : current.amountPaid,
        };
      }

      return {
        ...current,
        [name]: value,
      };
    });
  };

  const updatePaymentForm = (
    event
  ) => {
    const { name, value } =
      event.target;

    setPaymentForm((current) => ({
      ...current,
      [name]: value,
    }));
  };

  const addAdditionalItem = (
    type
  ) => {
    if (form.additionalItems.length >= 10) { alert("A booking can have up to 10 additional items."); return; }
    setForm((current) => ({
      ...current,
      additionalItems: [
        ...current.additionalItems,
        {
          id: `${Date.now()}-${Math.random()}`,
          type,
          packageId: "",
          name: "",
          price: "",
        },
      ],
    }));
  };

  const updateAdditionalItem = (
    itemId,
    field,
    value
  ) => {
    setForm((current) => ({
      ...current,
      additionalItems:
        current.additionalItems.map(
          (item) =>
            item.id === itemId
              ? {
                  ...item,
                  [field]: value,
                }
              : item
        ),
    }));
  };

  const selectAdditionalPackage = (
    itemId,
    packageId
  ) => {
    const additionalPackage =
      formPackages.find(
        (studioPackage) =>
          String(studioPackage.id) ===
          String(packageId)
      );

    setForm((current) => ({
      ...current,
      additionalItems:
        current.additionalItems.map(
          (item) =>
            item.id === itemId
              ? {
                  ...item,
                  packageId,
                  price: packageId
                    ? String(
                        additionalPackage
                          ?.default_price ||
                          0
                      )
                    : "",
                }
              : item
        ),
    }));
  };

  const removeAdditionalItem = (
    itemId
  ) => {
    setForm((current) => ({
      ...current,
      additionalItems:
        current.additionalItems.filter(
          (item) =>
            item.id !== itemId
        ),
    }));
  };

  const openManualBookingForm =
    () => {
      setSelectedPaymentBooking(
        null
      );

      setEditingBooking(null);
      setActiveDraft(null);

      setForm({
        ...EMPTY_FORM,
        packageId:
          activePackages[0]?.id ||
          CUSTOM_PACKAGE_ID,
        paymentDate:
          getTodayInputValue(),
      });

      setShowForm(true);
    };

  const closeManualBookingForm =
    () => {
      if (isSaving) return;
      if (activeDraft && Object.keys(EMPTY_FORM).some((key) => JSON.stringify(form[key]) !== JSON.stringify(activeDraft.form[key])) &&
          !window.confirm("Close without saving changes? Your last saved draft will still be available.")) return;
      setShowForm(false);

      setEditingBooking(null);
      setActiveDraft(null);

      setForm({
        ...EMPTY_FORM,
        packageId:
          activePackages[0]?.id ||
          CUSTOM_PACKAGE_ID,
        paymentDate:
          getTodayInputValue(),
      });
    };

  const openDraft = (draft) => {
    setSelectedPaymentBooking(null);
    setEditingBooking(null);
    setActiveDraft(draft);
    setForm({ ...EMPTY_FORM, ...draft.form,
      packageId: draft.form.packageId === CUSTOM_PACKAGE_ID || activePackages.some(({ id }) => String(id) === String(draft.form.packageId)) ? draft.form.packageId : "",
      customPackageDuration: draft.form.customPackageDuration || String(DEFAULT_CUSTOM_DURATION),
      additionalItems: draft.form.additionalItems || [] });
    setShowForm(true);
  };

  const saveDraft = async () => {
    if (editingBooking || isSaving) return;
    try {
      setIsSaving(true);
      const response = await adminFetch("/api/admin-manual-bookings", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save_draft", id: activeDraft?.id, form }),
      });
      const data = await readJsonResponse(response);
      if (!response.ok) throw new Error(data.error || "Could not save draft.");
      setShowForm(false);
      setActiveDraft(null);
      setForm({ ...EMPTY_FORM, packageId: activePackages[0]?.id || CUSTOM_PACKAGE_ID, paymentDate: getTodayInputValue() });
      setBookingView("DRAFTS");
      setSearchTerm("");
      setDraftNotice("Draft saved. Resume it whenever you're ready.");
      await loadDrafts();
    } catch (error) {
      alert(error.message);
    } finally {
      setIsSaving(false);
    }
  };

  const discardDraft = async (draft) => {
    if (discardingDraft || !window.confirm("Discard this draft? No existing bookings will be affected.")) return;
    setDiscardingDraft(draft.id);
    try {
      const response = await adminFetch("/api/admin-manual-bookings", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "discard_draft", id: draft.id }),
      });
      const data = await readJsonResponse(response);
      if (!response.ok) throw new Error(data.error || "Could not discard draft.");
      setDraftNotice("Draft discarded.");
      await loadDrafts();
    } catch (error) {
      alert(error.message);
    } finally {
      setDiscardingDraft(null);
    }
  };

  const openEditBooking = (
    booking
  ) => {
    const packageTitle = String(
      booking.package_title || ""
    );

    const basePackage = [...packages]
      .sort(
        (first, second) =>
          second.name.length -
          first.name.length
      )
      .find(
        (studioPackage) =>
          packageTitle ===
            studioPackage.name ||
          packageTitle.startsWith(
            `${studioPackage.name} + `
          )
      );

    const parsedExtras = readBookingExtras(booking, packages);
    const restoredPackage = restorePackageForm(booking, packages, parsedExtras, basePackage);
    if (!restoredPackage) {
      alert("The original package could not be matched. Add that package in the Packages tab before editing this older booking.");
      return;
    }

    setSelectedPaymentBooking(null);
    setActiveDraft(null);
    setEditingBooking(booking);

    setForm({
      ...EMPTY_FORM,
      isHistoricalBooking: booking.calendar_status === "NOT_REQUIRED",
      clientName:
        booking.client_name || "",
      email: booking.email || "",
      phone: booking.phone || "",
      ...restoredPackage,
      shootDate:
        booking.shoot_date || "",
      shootTime:
        booking.shoot_time || "",
      paymentStatus:
        booking.payment_status ||
        "UNPAID",
      amountPaid: String(
        booking.amount_paid || 0
      ),
      paymentMethod:
        booking.payment_provider ||
        "CASH",
      paymentReference:
        booking.payment_reference ||
        "",
      paymentDate:
        getTodayInputValue(),
      notes: parsedExtras.notes,
    });

    setShowForm(true);
  };

  const openRecordPayment = (
    booking
  ) => {
    const balance = Number(
      booking.remaining_balance ||
        0
    );

    if (
      booking.payment_status ===
        "PAID" ||
      balance <= 0
    ) {
      alert(
        "This booking is already fully paid."
      );
      return;
    }

    setShowForm(false);

    setSelectedPaymentBooking(
      booking
    );

    setPaymentForm({
      ...EMPTY_PAYMENT_FORM,
      amountReceived:
        String(balance),
      paymentDate:
        getTodayInputValue(),
    });
  };

  const closePaymentDrawer =
    () => {
      if (isRecordingPayment) {
        return;
      }

      setSelectedPaymentBooking(
        null
      );

      setPaymentForm(
        EMPTY_PAYMENT_FORM
      );
    };

  const saveManualBooking =
    async (event) => {
      event.preventDefault();
      if (isSaving) return;

      if (
        !form.clientName.trim() ||
        !form.packageId ||
        !form.shootDate ||
        !form.shootTime
      ) {
        alert(
          "Please complete the client name, package, date, and time."
        );
        return;
      }

      if (packageError) { alert(packageError); return; }

      if (editingBooking && packagePrice < effectiveAmountPaid) {
        alert("The booking total cannot be lower than the amount already paid."); return;
      }

      if (form.email.trim() && !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(form.email.trim())) {
        alert("Enter a valid client email address, for example name@gmail.com.");
        return;
      }

      if (
        shouldCheckSlots &&
        bookedTimes.includes(
          form.shootTime
        ) &&
        !(
          editingBooking &&
          editingBooking.shoot_date ===
            form.shootDate &&
          editingBooking.shoot_time ===
            form.shootTime
        )
      ) {
        alert(
          "That time is already booked."
        );
        return;
      }

      if (
        !editingBooking &&
        form.paymentStatus ===
          "PARTIAL" &&
        (
          effectiveAmountPaid <= 0 ||
          effectiveAmountPaid >=
            packagePrice
        )
      ) {
        alert(
          "Enter a valid partial payment."
        );
        return;
      }

      if (hasInvalidAdditionalItems) {
        alert(
          "Please complete or remove each additional item."
        );
        return;
      }

      try {
        setIsSaving(true);
        if (activeDraft && shouldCheckSlots) {
          const availability = await fetch(`/api/available-slots?date=${encodeURIComponent(form.shootDate)}`, { cache: "no-store" });
          const slots = await readJsonResponse(availability);
          if (!availability.ok) throw new Error(slots.error || "Could not recheck availability. Your draft is still saved.");
          if ((slots.bookedTimes || []).some((time) => String(time).slice(0, 5) === form.shootTime)) {
            setBookedTimes(slots.bookedTimes.map((time) => String(time).slice(0, 5)));
            throw new Error("That time is now booked. Choose another time; your draft is still saved.");
          }
        }
        const response = await adminFetch(
          "/api/admin-manual-bookings",
          {
            method: editingBooking
              ? "PATCH"
              : "POST",
            headers: {
              "Content-Type":
                "application/json",
            },
            body: JSON.stringify({
              action: editingBooking
                ? "update_booking"
                : undefined,
              draftId: !editingBooking ? activeDraft?.id : undefined,
              id:
                editingBooking?.id ||
                undefined,
              isHistoricalBooking:
                !editingBooking &&
                form.isHistoricalBooking,
              historicalWorkflowStatus:
                form.historicalWorkflowStatus,
              clientName:
                form.clientName.trim(),
              email:
                form.email.trim(),
              phone:
                form.phone.trim(),
              packageId:
                form.packageId,
              customPackageName: form.customPackageName,
              customPackagePrice: form.customPackagePrice,
              customPackageDuration: form.customPackageDuration,
              priceOverrideEnabled: form.priceOverrideEnabled,
              priceOverride: form.priceOverride,
              shootDate:
                form.shootDate,
              shootTime:
                form.shootTime,
              paymentStatus:
                form.paymentStatus,
              amountPaid:
                effectiveAmountPaid,
              paymentMethod:
                form.paymentMethod,
              paymentReference:
                form.paymentReference.trim(),
              paymentDate:
                form.paymentStatus === "UNPAID"
                  ? ""
                  : `${form.paymentDate}T12:00:00+08:00`,
              additionalItems:
                form.additionalItems.map(
                  (item) => ({
                    type: item.type,
                    packageId:
                      item.packageId,
                    name:
                      item.name.trim(),
                    price: Number(
                      item.price || 0
                    ),
                  })
                ),
              notes:
                form.notes.trim(),
            }),
          }
        );

        const data =
          await readJsonResponse(
            response
          );

        if (!response.ok) {
          throw new Error(
            data.error ||
              "Could not save booking."
          );
        }

        setShowForm(false);
        setEditingBooking(null);
        setActiveDraft(null);
        if (activeDraft) await loadDrafts();

        setForm({
          ...EMPTY_FORM,
          packageId:
            activePackages[0]?.id ||
            CUSTOM_PACKAGE_ID,
        });

        await loadBookings();
        if (!editingBooking) setBookingView(form.isHistoricalBooking ? "COMPLETED" : form.shootDate < today ? "NEEDS_COMPLETION" : "UPCOMING");

        alert(
          data.message || (editingBooking
            ? "Booking updated successfully."
            : form.isHistoricalBooking
              ? "Historical booking saved without staff or client notifications."
            : "Manual booking saved successfully.")
        );
      } catch (error) {
        console.error(
          "Manual booking failed:",
          error
        );

        alert(error.message);
      } finally {
        setIsSaving(false);
      }
    };

  const recordPayment = async (
    event
  ) => {
    event.preventDefault();

    if (
      !selectedPaymentBooking
    ) {
      return;
    }

    const amountReceived =
      Number(
        paymentForm.amountReceived ||
          0
      );

    const currentBalance =
      Number(
        selectedPaymentBooking
          .remaining_balance || 0
      );

    if (
      !Number.isFinite(
        amountReceived
      ) ||
      amountReceived <= 0
    ) {
      alert(
        "Enter a valid payment amount."
      );
      return;
    }

    if (
      amountReceived >
      currentBalance
    ) {
      alert(
        `Payment cannot exceed ${money(
          currentBalance
        )}.`
      );
      return;
    }

    try {
      setIsRecordingPayment(true);

      const response = await adminFetch(
        "/api/admin-manual-bookings",
        {
          method: "PATCH",
          headers: {
            "Content-Type":
              "application/json",
          },
          body: JSON.stringify({
            id:
              selectedPaymentBooking.id,
            amountReceived,
            paymentMethod:
              paymentForm.paymentMethod,
            paymentReference:
              paymentForm.paymentReference.trim(),
            paymentDate:
              `${paymentForm.paymentDate}T12:00:00+08:00`,
            paymentNotes:
              paymentForm.paymentNotes.trim(),
          }),
        }
      );

      const data =
        await readJsonResponse(
          response
        );

      if (!response.ok) {
        throw new Error(
          data.error ||
            "Could not record payment."
        );
      }

      await loadBookings();

      setSelectedPaymentBooking(
        null
      );

      setPaymentForm(
        EMPTY_PAYMENT_FORM
      );

      alert(
        data.message ||
          "Payment recorded successfully."
      );
    } catch (error) {
      console.error(
        "Payment recording failed:",
        error
      );

      alert(error.message);
    } finally {
      setIsRecordingPayment(false);
    }
  };

  const markShootComplete =
    async (booking) => {
      if (!booking?.id) {
        alert(
          "This booking does not have a valid ID."
        );
        return;
      }

      const confirmed =
        window.confirm(
          `Mark the shoot for "${booking.client_name}" as completed?\n\nThis will move it into your For Editing queue.`
        );

      if (!confirmed) {
        return;
      }

      try {
        setMarkingShootCompleteId(
          booking.id
        );

        const response = await adminFetch(
          "/api/admin-manual-bookings",
          {
            method: "POST",
            headers: {
              "Content-Type":
                "application/json",
            },
            body: JSON.stringify({
              action:
                "mark_shoot_complete",
              id: booking.id,
            }),
          }
        );

        const data =
          await readJsonResponse(
            response
          );

        if (!response.ok) {
          throw new Error(
            data.error ||
              "Could not mark the shoot as completed."
          );
        }

        if (data.booking) {
          setBookings((current) =>
            current.map((item) =>
              item.id === booking.id
                ? data.booking
                : item
            )
          );
        } else {
          await loadBookings();
        }

        alert(
          data.message ||
            "Shoot marked complete and moved to For Editing."
        );
      } catch (error) {
        console.error(
          "Mark shoot complete failed:",
          error
        );

        alert(error.message);
      } finally {
        setMarkingShootCompleteId(
          null
        );
      }
    };

  const confirmBooking =
    async (booking) => {
      if (!booking?.id) {
        alert(
          "This booking does not have a valid ID."
        );
        return;
      }

      const option = String(booking.payment_option || "").toLowerCase();
      const isOnline = option === "online_transfer";
      const isCash = option === "cash_at_studio";
      let verifiedMethod = isCash ? "CASH" : "GCASH";
      if (isOnline) {
        const method = window.prompt("Which payment did you verify? Enter GCASH or GOTYME.", "");
        if (method === null) return;
        const normalized = method.trim().toUpperCase();
        if (!["GCASH", "GOTYME"].includes(normalized)) {
          alert("Please enter GCASH or GOTYME.");
          return;
        }
        verifiedMethod = normalized === "GOTYME" ? "BANK_TRANSFER" : "GCASH";
      }
      const paymentLabel = verifiedMethod === "BANK_TRANSFER" ? "GoTyme" : verifiedMethod === "CASH" ? "cash" : "GCash";
      const requiredAmount = isOnline || isCash ? Number(booking.package_price || 0) : Number(booking.deposit_due || 0);
      const confirmed = window.confirm(
        `Have you verified ${paymentLabel} payment of ₱${requiredAmount.toLocaleString("en-PH")} for "${booking.client_name}"?\n\nThis will confirm the booking and send the customer's confirmation email and SMS.`
      );

      if (!confirmed) {
        return;
      }

      try {
        setConfirmingBookingId(
          booking.id
        );

        const response = await adminFetch(
          "/api/admin-manual-bookings",
          {
            method: "POST",
            headers: {
              "Content-Type":
                "application/json",
            },
            body: JSON.stringify({
              action: "confirm_booking",
              id: booking.id,
              paymentMethod: verifiedMethod,
            }),
          }
        );

        const data =
          await readJsonResponse(
            response
          );

        if (!response.ok) {
          throw new Error(
            data.error ||
              "Could not confirm this booking."
          );
        }

        if (data.booking) {
          setBookings((current) =>
            current.map((item) =>
              item.id === booking.id
                ? data.booking
                : item
            )
          );
        } else {
          await loadBookings();
        }

        alert(
          data.message ||
            "Booking confirmed successfully."
        );
      } catch (error) {
        console.error(
          "Booking confirmation failed:",
          error
        );
        alert(error.message);
      } finally {
        setConfirmingBookingId(
          null
        );
      }
    };

  const createClientDriveFolder =
    async (booking) => {
      if (!booking?.id) {
        alert(
          "This booking does not have a valid ID."
        );
        return;
      }

      /*
       * If the booking already has a
       * Google Drive folder saved,
       * open that instead of creating
       * another one.
       */
      if (
        booking.client_drive_folder_url
      ) {
        window.open(
          booking.client_drive_folder_url,
          "_blank",
          "noopener,noreferrer"
        );

        return;
      }

      try {
        setCreatingDriveFolderId(
          booking.id
        );

        const response = await adminFetch(
          "/api/admin-manual-bookings",
          {
            method: "POST",

            headers: {
              "Content-Type":
                "application/json",

            },

            body: JSON.stringify({
              action:
                "create_client_drive_folder",

              id:
                booking.id,
            }),
          }
        );

        const data =
          await readJsonResponse(
            response
          );

        if (!response.ok) {
          throw new Error(
            data.error ||
              "Could not create the client folder."
          );
        }

        /*
         * Replace the booking in local
         * state immediately.
         *
         * This changes the button from
         * "Create Client Folder"
         * to "Open Folder".
         */
        if (data.booking) {
          setBookings((current) =>
            current.map((item) =>
              item.id === booking.id
                ? data.booking
                : item
            )
          );
        } else {
          /*
           * Fallback in case the API did
           * not return the updated booking.
           */
          await loadBookings();
        }

        alert(
          data.message ||
            "Client Google Drive folder created successfully."
        );
      } catch (error) {
        console.error(
          "Client Drive folder creation failed:",
          error
        );

        alert(error.message);
      } finally {
        setCreatingDriveFolderId(
          null
        );
      }
    };


  const deleteManualBooking =
    async (booking) => {
      const confirmed =
        window.confirm(
          `Delete the booking for "${booking.client_name}"?\n\nThis also removes its Calendar event and Sheet row.`
        );

      if (!confirmed) {
        return;
      }

      try {
        setDeletingBookingId(
          booking.id
        );

        const response = await adminFetch(
          "/api/admin-manual-bookings",
          {
            method: "DELETE",
            headers: {
              "Content-Type":
                "application/json",
            },
            body: JSON.stringify({
              id: booking.id,
            }),
          }
        );

        const data =
          await readJsonResponse(
            response
          );

        if (!response.ok) {
          throw new Error(
            data.error ||
              "Could not delete booking."
          );
        }

        setBookings((current) =>
          current.filter(
            (item) =>
              item.id !== booking.id
          )
        );

        alert(
          "Booking deleted successfully."
        );
      } catch (error) {
        console.error(
          "Booking deletion failed:",
          error
        );

        alert(error.message);
      } finally {
        setDeletingBookingId(
          null
        );
      }
    };

  return (
    <section className="crm-bookings-page">
      <div className="crm-bookings-overview">
        <article className="crm-bookings-stat">
          <div className="crm-bookings-stat-icon">
            <UsersRound size={19} />
          </div>

          <div className="crm-bookings-stat-content">
            <span className="crm-bookings-stat-label">
              Total bookings
            </span>

            <strong className="crm-bookings-stat-value">
              {bookingStats.total}
            </strong>

            <span className="crm-bookings-stat-caption">
              All studio bookings
            </span>
          </div>
        </article>

        <article className="crm-bookings-stat is-gold">
          <div className="crm-bookings-stat-icon">
            <Clock3 size={19} />
          </div>

          <div className="crm-bookings-stat-content">
            <span className="crm-bookings-stat-label">
              Pay in studio
            </span>

            <strong className="crm-bookings-stat-value">
              {bookingStats.unpaid}
            </strong>

            <span className="crm-bookings-stat-caption">
              Awaiting payment
            </span>
          </div>
        </article>

        <article className="crm-bookings-stat is-amber">
          <div className="crm-bookings-stat-icon">
            <WalletCards size={19} />
          </div>

          <div className="crm-bookings-stat-content">
            <span className="crm-bookings-stat-label">
              Partial
            </span>

            <strong className="crm-bookings-stat-value">
              {bookingStats.partial}
            </strong>

            <span className="crm-bookings-stat-caption">
              Remaining balance
            </span>
          </div>
        </article>

        <article className="crm-bookings-stat is-green">
          <div className="crm-bookings-stat-icon">
            <CheckCircle2 size={19} />
          </div>

          <div className="crm-bookings-stat-content">
            <span className="crm-bookings-stat-label">
              Fully paid
            </span>

            <strong className="crm-bookings-stat-value">
              {bookingStats.paid}
            </strong>

            <span className="crm-bookings-stat-caption">
              Payment completed
            </span>
          </div>
        </article>
      </div>

      <div className="crm-bookings-shell">
        <nav className="crm-booking-views" aria-label="Booking status filters">
          {ADMIN_BOOKING_VIEWS.map(({ id, label }) => (
            <button type="button" key={id}
              aria-pressed={bookingView === id}
              className="crm-booking-view"
              onClick={() => { setBookingView(id); setDraftNotice(""); if (id === "DRAFTS") loadDrafts(); }}>
              {label} <span className="crm-booking-view-count">{id === "DRAFTS" ? (draftLoading ? "…" : draftError ? "–" : drafts.length) : isLoading ? "…" : viewCounts[id]}</span>
            </button>
          ))}
        </nav>
        <div className="crm-bookings-toolbar">
          <div className="crm-bookings-toolbar-left">
            <label className="crm-bookings-search">
              <Search
                size={17}
                strokeWidth={1.7}
              />

              <input
                type="search"
                aria-label="Search bookings"
                value={searchTerm}
                onChange={(event) =>
                  setSearchTerm(
                    event.target.value
                  )
                }
                placeholder={isDraftView ? "Search drafts..." : "Search client, package, reference..."}
              />
            </label>

            {!isDraftView && <select
              className="crm-bookings-filter"
              aria-label="Payment status"
              value={paymentFilter}
              onChange={(event) =>
                setPaymentFilter(
                  event.target.value
                )
              }
            >
              <option value="ALL">
                All payment statuses
              </option>

              <option value="UNPAID">
                Pay in Studio
              </option>

              <option value="PARTIAL">
                Partial Payment
              </option>

              <option value="PAID">
                Paid in Full
              </option>
            </select>}
          </div>

          <button
            type="button"
            className="crm-bookings-add-button"
            onClick={
              openManualBookingForm
            }
            disabled={isLoadingPackages}
          >
            <Plus size={16} />

            {isLoadingPackages
              ? "Loading..."
              : "Add Manual Booking"}
          </button>
        </div>

        {!isDraftView && <div className="crm-booking-date-filters">
          <label>From <input type="date" aria-label="From date" value={dateFrom} max={dateTo || undefined}
            onChange={(event) => setDateFrom(event.target.value)} /></label>
          <label>To <input type="date" aria-label="To date" value={dateTo} min={dateFrom || undefined}
            onChange={(event) => setDateTo(event.target.value)} /></label>
          {hasFilters && <button type="button" onClick={() => {
            setSearchTerm(""); setPaymentFilter("ALL"); setDateFrom(""); setDateTo("");
          }}>Clear filters</button>}
        </div>}

        <div className="crm-bookings-list-heading">
          <div>
            <h2>{isDraftView ? "Booking drafts" : bookingView === "NEEDS_COMPLETION" ? "Shoots needing completion" : `${currentView.label} bookings`}</h2>
            <p>{currentView.description}</p>
          </div>

          <span className="crm-bookings-results-count">
            Showing{" "}
            {isDraftView ? filteredDrafts.length : filteredBookings.length} of{" "}
            {isDraftView ? drafts.length : viewCounts[bookingView]}
          </span>
        </div>

        {isDraftView ? (
          <div className="crm-drafts-list">
            {draftNotice && <p className="crm-draft-notice" role="status"><CheckCircle2 size={16} />{draftNotice}</p>}
            {draftError ? <div className="crm-bookings-empty"><h3>Couldn't load drafts</h3><p>{draftError}</p><button type="button" className="admin-btn admin-btn-secondary" onClick={loadDrafts}>Try again</button></div>
              : draftLoading ? <div className="crm-bookings-empty"><h3>Loading drafts…</h3></div>
              : filteredDrafts.length === 0 ? <div className="crm-bookings-empty"><h3>{searchTerm ? "No matching drafts" : "No saved drafts"}</h3><p>{searchTerm ? "Try another search." : "Use Save as draft when filling out a new booking to continue later."}</p></div>
              : filteredDrafts.map((draft) => {
                const draftPackage = packages.find(({ id }) => String(id) === String(draft.form.packageId));
                const draftPackageName = draft.form.packageId === CUSTOM_PACKAGE_ID ? draft.form.customPackageName || "Custom package" : draftPackage?.name || "No package selected";
                return <article className="crm-draft-card" key={draft.id}>
                  <div className="crm-draft-client">
                    <span className="crm-draft-badge">Draft</span>
                    <strong>{draft.form.clientName.trim() || "Unnamed booking"}</strong>
                    <span>{draftPackageName} · {draft.form.shootDate ? formatBookingDate(draft.form.shootDate) : "Date not selected"}{draft.form.shootTime ? ` · ${formatBookingTime(draft.form.shootTime)}` : ""}</span>
                    <small>Updated {new Date(draft.updated_at).toLocaleString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</small>
                  </div>
                  <div className="crm-draft-actions">
                    <button type="button" className="admin-btn admin-btn-secondary" disabled={isLoadingPackages || Boolean(discardingDraft)} onClick={() => openDraft(draft)}><Pencil size={14} /> Resume</button>
                    <button type="button" className="crm-draft-discard" aria-label="Discard draft" disabled={Boolean(discardingDraft)} onClick={() => discardDraft(draft)}><Trash2 size={16} /></button>
                  </div>
                </article>;
              })}
          </div>
        ) : isLoading ? (
          <div className="crm-bookings-empty">
            <div className="crm-bookings-empty-icon">
              <CalendarDays size={21} />
            </div>

            <h3>Loading bookings</h3>

            <p>
              Retrieving your studio
              booking records.
            </p>
          </div>
        ) : filteredBookings.length ===
          0 ? (
          <div className="crm-bookings-empty">
            <div className="crm-bookings-empty-icon">
              <Search size={21} />
            </div>

            <h3>No bookings found</h3>

            <p>
              {dateFrom && dateTo && dateFrom > dateTo
                ? "Choose an end date on or after the start date."
                : hasFilters ? "No bookings match your current filters." : "No bookings in this view."}
            </p>
          </div>
        ) : (
          <div className="crm-bookings-table">
            <div className="crm-bookings-table-head">
              <span>Client</span>
              <span>Package</span>
              <span>Schedule</span>
              <span>Payment</span>
              <span>Calendar</span>
              <span>Actions</span>
            </div>

            {filteredBookings.map(
              (booking) => {
                const bookingBalance =
                  Number(
                    booking.remaining_balance ||
                      0
                  );

                const isFullyPaid =
                  booking.payment_status ===
                    "PAID" ||
                  bookingBalance <= 0;

                const rowView = getBookingView(booking, today);
                const completed = rowView === "COMPLETED";
                const canComplete = canCompleteShoot(booking, today);
                const postProductionLabel =
                  booking.post_production_status ===
                  "DELIVERED"
                    ? "Delivered"
                    : booking.post_production_status ===
                        "READY_FOR_DELIVERY"
                      ? "Ready for Delivery"
                      : "For Editing";

                return (
                  <article
                    className="crm-booking-row"
                    key={booking.id}
                  >
                    <div className="crm-booking-cell">
                      <span className="crm-booking-cell-label">
                        Client
                      </span>

                      <div className="crm-booking-client">
                        <div className="crm-booking-avatar">
                          {getInitial(
                            booking.client_name
                          )}
                        </div>

                        <div className="crm-booking-primary">
                          <strong>
                            {
                              booking.client_name
                            }
                          </strong>

                          <span>
                            {
                              booking.booking_reference
                            }
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="crm-booking-cell">
                      <span className="crm-booking-cell-label">
                        Package
                      </span>

                      <div className="crm-booking-detail">
                        <strong>
                          {
                            booking.package_title
                          }
                        </strong>

                        <span>
                          {money(
                            booking.package_price
                          )}
                        </span>
                      </div>
                    </div>

                    <div className="crm-booking-cell">
                      <span className="crm-booking-cell-label">
                        Schedule
                      </span>

                      <div className="crm-booking-detail">
                        <strong>
                          {formatBookingDate(
                            booking.shoot_date
                          )}
                        </strong>

                        <span>
                          {formatBookingTime(
                            booking.shoot_time
                          )}
                        </span>
                        <span className={`crm-shoot-status is-${rowView.toLowerCase().replaceAll("_", "-")}`}>
                          {rowView === "UPCOMING" ? "Confirmed" : rowView === "NEEDS_COMPLETION" ? "Needs completion" :
                            rowView === "COMPLETED" ? "Shoot completed" : booking.booking_status || rowView}
                        </span>
                        {booking.payment_option === "cash_at_studio" && <span>Cash in office</span>}
                        {booking.payment_option === "online_transfer" && <span>Online payment</span>}
                      </div>
                    </div>

                    <div className="crm-booking-cell">
                      <span className="crm-booking-cell-label">
                        Payment
                      </span>

                      <div className="crm-booking-payment">
                        <span
                          className={`crm-payment-badge ${getPaymentClass(
                            booking.payment_status
                          )}`}
                        >
                          {booking.payment_status ===
                          "PAID" ? (
                            <CheckCircle2
                              size={13}
                            />
                          ) : booking.payment_status ===
                            "PARTIAL" ? (
                            <WalletCards
                              size={13}
                            />
                          ) : (
                            <Clock3
                              size={13}
                            />
                          )}

                          {getPaymentLabel(
                            booking.payment_status
                          )}
                        </span>

                        <span className="crm-payment-breakdown">
                          Paid{" "}
                          {money(
                            booking.amount_paid
                          )}
                          <br />
                          Balance{" "}
                          {money(
                            bookingBalance
                          )}
                        </span>
                      </div>
                    </div>

                    <div className="crm-booking-cell">
                      <span className="crm-booking-cell-label">Calendar</span>
                      <span title="Stored Calendar status; open Calendar to verify the live event." className={`crm-studio-sync ${["CREATED", "SYNCED"].includes(booking.calendar_status) && booking.calendar_event_id ? "is-synced" : ""}`}>
                        {["CREATED", "SYNCED"].includes(booking.calendar_status) && booking.calendar_event_id && <CheckCircle2 size={12} aria-hidden="true" />}
                        {booking.calendar_status === "NOT_REQUIRED" ? "Not required" :
                          ["CREATED", "SYNCED"].includes(booking.calendar_status) && booking.calendar_event_id ? "Synced" :
                          ["CREATED", "SYNCED"].includes(booking.calendar_status) ? "Link missing" :
                          booking.calendar_status ? String(booking.calendar_status).replaceAll("_", " ").toLowerCase() :
                          booking.calendar_event_id ? "Linked" : "Not linked"}
                      </span>
                    </div>
                    <div className="crm-booking-cell crm-booking-cell-actions">
                      <span className="crm-booking-cell-label">Actions</span>
                      <div className="crm-booking-actions">
                        <button
                          type="button"
                          className="crm-booking-action crm-booking-icon-button"
                          onClick={() => openEditBooking(booking)}
                          aria-label="Edit booking"
                          title="Edit booking"
                        >
                          <Pencil size={15} aria-hidden="true" />
                        </button>

                        {isConfirmablePublicBooking(booking) && (
                          <button
                            type="button"
                            className="crm-booking-action is-confirm"
                            onClick={() => confirmBooking(booking)}
                            disabled={confirmingBookingId === booking.id}
                            aria-label="Confirm booking"
                            title="Confirm booking"
                          >
                            <CheckCircle2 size={14} aria-hidden="true" />
                            {confirmingBookingId === booking.id ? "Confirming…" : "Confirm"}
                          </button>
                        )}

                        {canComplete && (
                          <button
                            type="button"
                            className="crm-booking-action crm-complete-shoot"
                            onClick={() => markShootComplete(booking)}
                            disabled={markingShootCompleteId === booking.id}
                            aria-label="Complete shoot"
                            title="Complete shoot"
                          >
                            <CheckCircle2 size={14} aria-hidden="true" />
                            {markingShootCompleteId === booking.id ? "Updating…" : "Complete"}
                          </button>
                        )}

                        <BookingActionMenu clientName={booking.client_name}>
                          {(completed || isFullyPaid) && (
                            <div className="crm-booking-popover-status">
                              {completed && <span><CheckCircle2 size={13} />{postProductionLabel}</span>}
                              {isFullyPaid && <span><CheckCircle2 size={13} />Paid</span>}
                            </div>
                          )}
                          {!isFullyPaid && (
                            <button type="button" className="crm-booking-action is-payment" onClick={() => openRecordPayment(booking)}>
                              <CreditCard size={15} /> Record payment
                            </button>
                          )}
                          {booking.client_drive_folder_url ? (
                            <button
                              type="button"
                              className="crm-booking-action is-payment"
                              onClick={() => window.open(booking.client_drive_folder_url, "_blank", "noopener,noreferrer")}
                              title={booking.client_drive_folder_name || "Open client folder"}
                            >
                              <ExternalLink size={15} /> Open client folder
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="crm-booking-action is-payment"
                              onClick={() => createClientDriveFolder(booking)}
                              disabled={creatingDriveFolderId === booking.id}
                            >
                              <FolderPlus size={15} />
                              {creatingDriveFolderId === booking.id ? "Creating…" : "Create client folder"}
                            </button>
                          )}
                          {booking.client_drive_folder_url && onManageGallery && (
                            <button type="button" className="crm-booking-action is-payment" onClick={() => onManageGallery(booking)}>
                              <ExternalLink size={15}/> Manage gallery
                            </button>
                          )}
                          <div className="crm-booking-popover-divider" />
                          <button
                            type="button"
                            className="crm-booking-action is-delete"
                            onClick={() => deleteManualBooking(booking)}
                            disabled={deletingBookingId === booking.id}
                            title="Delete booking"
                            aria-label="Delete booking"
                          >
                            <Trash2 size={15} /> Delete booking
                          </button>
                        </BookingActionMenu>
                      </div>
                    </div>
                  </article>
                );
              }
            )}
          </div>
        )}
      </div>

      {showForm && (
        <div
          className="admin-drawer-overlay"
          onClick={
            closeManualBookingForm
          }
        >
          <aside
            className="admin-booking-drawer crm-booking-drawer-v2 crm-manual-booking-drawer" role="dialog" aria-modal="true" aria-label="Manual booking"
            onClick={(event) =>
              event.stopPropagation()
            }
          >
            <div className="admin-drawer-header">
              <div>
                <p className="admin-eyebrow">
                  {editingBooking
                    ? "Upcoming Studio Booking"
                    : form.isHistoricalBooking
                      ? "Past Studio Record"
                    : "New Studio Booking"}
                </p>

                <h2>
                  {editingBooking
                    ? "Edit Booking"
                    : activeDraft ? "Resume Booking Draft"
                    : form.isHistoricalBooking
                      ? "Add Historical Booking"
                    : "Add Manual Booking"}
                </h2>
              </div>

              <button
                type="button"
                className="admin-drawer-close"
                onClick={
                  closeManualBookingForm
                }
                disabled={isSaving}
              >
                ×
              </button>
            </div>

            <p className="admin-drawer-intro">
              {editingBooking
                ? "Changes update the booking and its linked Google Calendar event. No client emails or texts will be sent. Payments already received are preserved."
                : form.isHistoricalBooking
                  ? "Add a past booking directly to the CRM and revenue reports. No staff or client notifications will be sent, and no Google Calendar event will be created."
                : activeDraft ? "Review the details before creating this booking. Drafts do not reserve a time slot."
                : "Add the details below, or save as a draft to finish later."}
            </p>

            <form
              className="manual-booking-form"
              onSubmit={
                saveManualBooking
              }
            >
              {!editingBooking && (
                <label className={`historical-booking-toggle ${
                  form.isHistoricalBooking
                    ? "is-active"
                    : ""
                }`}>
                  <input
                    type="checkbox"
                    name="isHistoricalBooking"
                    checked={
                      form.isHistoricalBooking
                    }
                    onChange={updateForm}
                  />

                  <span>
                    <strong>
                      Historical booking
                    </strong>
                    <small>
                      Use for a shoot that already happened. This saves only to the CRM and payment reports—no SMS, email, staff notification, spreadsheet row, or calendar event.
                    </small>
                  </span>
                </label>
              )}

              {!editingBooking &&
                form.isHistoricalBooking && (
                  <label>
                    Current Workflow Status
                    <select
                      name="historicalWorkflowStatus"
                      value={
                        form.historicalWorkflowStatus
                      }
                      onChange={updateForm}
                    >
                      <option value="DELIVERED">
                        Delivered / Finished
                      </option>
                      <option value="FOR_EDITING">
                        For Editing
                      </option>
                    </select>
                  </label>
                )}

              <h3 className="crm-booking-section-title">Client details</h3>
              <div className="admin-form-grid">
                <label>
                  Client Name
                  <input
                    name="clientName"
                    value={
                      form.clientName
                    }
                    onChange={
                      updateForm
                    }
                    required
                  />
                </label>

                <label>
                  Mobile Number
                  <input
                    name="phone"
                    type="tel"
                    value={form.phone}
                    onChange={
                      updateForm
                    }
                  />
                </label>
              </div>

              <label>
                Email Address
                <input
                  name="email"
                  type="email"
                  value={form.email}
                  onChange={updateForm}
                />
              </label>

              <h3 className="crm-booking-section-title">Session details</h3>
              <div className="crm-package-picker">
                <div className="crm-package-picker-heading">
                  <label htmlFor="manual-booking-package">Package</label>
                  {!isCustomPackage && <button type="button" className="crm-special-price-button" onClick={() => updateForm({target:{name:"packageId",value:CUSTOM_PACKAGE_ID}})}><Plus size={14} /> Custom package</button>}
                  {isCustomPackage && <button type="button" className="crm-special-price-button" onClick={() => updateForm({target:{name:"packageId",value:activePackages[0]?.id || ""}})}>Use existing package</button>}
                </div>
                <select id="manual-booking-package" name="packageId" value={form.packageId} onChange={updateForm} required>
                  <option value="">Choose package</option>
                  {formPackages.map(studioPackage => <option key={studioPackage.id} value={studioPackage.id}>{studioPackage.name} — {money(studioPackage.default_price)}</option>)}
                  <option value={CUSTOM_PACKAGE_ID}>Custom package / special pricing</option>
                </select>
                {isCustomPackage ? (
                  <section className="crm-custom-package-panel">
                    <label>Package name
                      <input name="customPackageName" maxLength={120} value={form.customPackageName} onChange={updateForm} placeholder="e.g. Valentine's Mini Session" required />
                    </label>
                    <div className="admin-form-grid">
                      <label>Custom price (₱)
                        <input name="customPackagePrice" type="number" min="0" max="1000000" step="0.01" inputMode="decimal" value={form.customPackagePrice} onChange={updateForm} placeholder="0.00" required />
                      </label>
                      <label>Duration (minutes)
                        <input name="customPackageDuration" type="number" min="1" max="720" step="1" value={form.customPackageDuration} onChange={updateForm} required />
                      </label>
                    </div>
                    <p>Applies to this booking only. It won't change your public packages.</p>
                  </section>
                ) : selectedPackage && (
                  <div className="crm-price-override">
                    {form.priceOverrideEnabled ? (
                      <>
                        <label>Special price (₱)
                          <input name="priceOverride" type="number" min="0" max="1000000" step="0.01" inputMode="decimal" value={form.priceOverride} onChange={updateForm} required />
                        </label>
                        <button type="button" className="crm-special-price-button" onClick={() => setForm(current => ({...current, priceOverrideEnabled:false, priceOverride:""}))}>Use regular price ({money(selectedPackage.default_price)})</button>
                      </>
                    ) : <button type="button" className="crm-special-price-button" onClick={() => setForm(current => ({...current, priceOverrideEnabled:true, priceOverride:String(selectedPackage.default_price)}))}><Pencil size={13} /> Override price</button>}
                  </div>
                )}
              </div>

              <section className="manual-booking-extras">
                <div className="manual-booking-extras-header">
                  <div>
                    <strong>
                      Additional services
                    </strong>
                    <span>
                      Optional extras or additional shoots.
                    </span>
                  </div>

                  <div className="manual-booking-extras-actions">
                    <button
                      type="button"
                      onClick={() =>
                        addAdditionalItem(
                          "PACKAGE"
                        )
                      }
                    >
                      <Plus size={14} />
                      Another package
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        addAdditionalItem(
                          "CUSTOM"
                        )
                      }
                    >
                      <Plus size={14} />
                      Service / extra cost
                    </button>
                  </div>
                </div>

                {form.additionalItems.length > 0 && (
                  <div className="manual-booking-extras-list">
                    {form.additionalItems.map(
                      (item) => (
                          <div
                            className="manual-booking-extra-row"
                            key={item.id}
                          >
                            {item.type ===
                            "PACKAGE" ? (
                              <label>
                                Additional package
                                <select
                                  value={
                                    item.packageId
                                  }
                                  onChange={(event) =>
                                    selectAdditionalPackage(
                                      item.id,
                                      event.target.value
                                    )
                                  }
                                  required
                                >
                                  <option value="">
                                    Choose package
                                  </option>
                                  {formPackages.map(
                                    (
                                      studioPackage
                                    ) => (
                                      <option
                                        key={
                                          studioPackage.id
                                        }
                                        value={
                                          studioPackage.id
                                        }
                                      >
                                        {
                                          studioPackage.name
                                        }{" "}
                                        —{" "}
                                        {money(
                                          studioPackage.default_price
                                        )}
                                      </option>
                                    )
                                  )}
                                </select>
                              </label>
                            ) : (
                              <label>
                                Service name
                                <input
                                  value={item.name}
                                  onChange={(event) =>
                                    updateAdditionalItem(
                                      item.id,
                                      "name",
                                      event.target.value
                                    )
                                  }
                                  placeholder="Hair and Makeup (HMU)"
                                  maxLength={100}
                                  required
                                />
                              </label>
                            )}

                            <label>
                              Additional cost
                              <input
                                type="number"
                                min={
                                  item.type ===
                                  "PACKAGE"
                                    ? "0"
                                    : "1"
                                }
                                step="1"
                                value={item.price}
                                onChange={(event) =>
                                  updateAdditionalItem(
                                    item.id,
                                    "price",
                                    event.target.value
                                  )
                                }
                                placeholder="0"
                                required
                              />
                            </label>

                            <button
                              type="button"
                              className="manual-booking-extra-remove"
                              onClick={() =>
                                removeAdditionalItem(
                                  item.id
                                )
                              }
                              aria-label="Remove additional item"
                              title="Remove"
                            >
                              <Trash2 size={17} />
                            </button>
                          </div>
                        )
                    )}
                  </div>
                )}

                {form.additionalItems.length >
                  0 && (
                  <div className="manual-booking-extras-total">
                    <span>
                      Base package {money(
                        basePackagePrice
                      )}
                    </span>
                    <strong>
                      Extras {money(
                        additionalItemsTotal
                      )}
                    </strong>
                  </div>
                )}
              </section>

              <div className="admin-form-grid">
                <label>
                  {form.isHistoricalBooking
                    ? "Past Shoot Date"
                    : "Shoot Date"}
                  <input
                    name="shootDate"
                    type="date"
                    max={
                      form.isHistoricalBooking
                        ? getTodayInputValue()
                        : undefined
                    }
                    value={
                      form.shootDate
                    }
                    onChange={
                      updateForm
                    }
                    required
                  />
                </label>

                <label>
                  Shoot Time
                  <select
                    name="shootTime"
                    value={
                      form.shootTime
                    }
                    onChange={
                      updateForm
                    }
                    disabled={
                      !form.shootDate ||
                      (shouldCheckSlots &&
                        (isCheckingSlots ||
                          Boolean(slotError)))
                    }
                    required
                  >
                    <option value="">
                      {!form.shootDate
                        ? "Choose a date first"
                        : form.isHistoricalBooking
                          ? "Choose past shoot time"
                        : isCheckingSlots
                          ? "Checking times..."
                          : "Choose time"}
                    </option>

                    {MANUAL_BOOKING_SLOTS.map(
                      (slot) => {
                        const isBooked =
                          shouldCheckSlots &&
                          bookedTimes.includes(
                            slot.value
                          ) &&
                          !(
                            editingBooking &&
                            editingBooking.shoot_date ===
                              form.shootDate &&
                            editingBooking.shoot_time ===
                              slot.value
                          );

                        return (
                          <option
                            key={
                              slot.value
                            }
                            value={
                              slot.value
                            }
                            disabled={
                              isBooked
                            }
                          >
                            {slot.label}
                            {isBooked
                              ? " — Booked"
                              : ""}
                          </option>
                        );
                      }
                    )}
                  </select>

                  {slotError && (
                    <span className="admin-field-error">
                      {slotError}
                    </span>
                  )}
                </label>
              </div>

              <h3 className="crm-booking-section-title">Payment details</h3>
              <div className="admin-form-grid">
                <label>
                  Payment Status
                  <select
                    name="paymentStatus"
                    value={
                      displayedPaymentStatus
                    }
                    onChange={
                      updateForm
                    }
                    disabled={
                      Boolean(
                        editingBooking
                      )
                    }
                  >
                    <option value="UNPAID">
                      Pay in Studio
                    </option>

                    <option value="PARTIAL">
                      Partial Payment
                    </option>

                    <option value="PAID">
                      Paid in Full
                    </option>
                  </select>
                </label>
                <label>
                  Amount Paid
                  <input
                    name="amountPaid"
                    type="number"
                    min="0"
                    max={packagePrice}
                    step="0.01"
                    value={
                      editingBooking
                        ? effectiveAmountPaid
                        : form.paymentStatus ===
                            "PAID"
                        ? packagePrice
                        : form.paymentStatus ===
                            "UNPAID"
                          ? 0
                          : form.amountPaid
                    }
                    onChange={
                      updateForm
                    }
                    disabled={
                      Boolean(
                        editingBooking
                      ) ||
                      form.paymentStatus !==
                        "PARTIAL"
                    }
                  />
                </label>


              </div>

              {!editingBooking &&
                form.paymentStatus !==
                  "UNPAID" && (
                <>
                  <div className="admin-form-grid">
                    <label>
                      Payment Method
                      <select
                        name="paymentMethod"
                        value={form.paymentMethod}
                        onChange={updateForm}
                        required
                      >
                        <option value="CASH">
                          Cash
                        </option>
                        <option value="GCASH">
                          GCash
                        </option>
                        <option value="CARD">
                          Card
                        </option>
                        <option value="BANK_TRANSFER">
                          Bank Transfer
                        </option>
                        <option value="OTHER">
                          Other
                        </option>
                      </select>
                    </label>

                    <label>
                      Payment Date
                      <input
                        name="paymentDate"
                        type="date"
                        value={form.paymentDate}
                        onChange={updateForm}
                        required
                      />
                    </label>
                  </div>

                  <label>
                    Payment Reference
                    <input
                      name="paymentReference"
                      value={form.paymentReference}
                      onChange={updateForm}
                      placeholder="Optional receipt or transaction reference"
                    />
                  </label>
                </>
              )}

              <label>
                {isCustomPackage ? "Inclusions / special arrangements" : "Notes"}
                <textarea
                  name="notes"
                  value={form.notes}
                  onChange={updateForm}
                  placeholder="Theme, number of people or special requests."
                />
              </label>

              <div className="manual-booking-summary">
                <div>
                  <span>
                    Booking Total
                  </span>
                  <strong>
                    {money(packagePrice)}
                  </strong>
                </div>

                <div>
                  <span>
                    Amount Paid
                  </span>
                  <strong>
                    {money(
                      effectiveAmountPaid
                    )}
                  </strong>
                </div>

                <div>
                  <span>
                    Remaining Balance
                  </span>
                  <strong>
                    {money(
                      remainingBalance
                    )}
                  </strong>
                </div>
              </div>

              {editingBooking && packagePrice < effectiveAmountPaid && <p role="alert" className="crm-package-validation">The booking total cannot be lower than the amount already paid.</p>}
              <div className="crm-booking-form-footer">
                {!editingBooking && <p className="crm-booking-draft-hint">Drafts won't reserve a time slot or send notifications.</p>}
                <div className="crm-booking-form-buttons">
                {!editingBooking && <button type="button" className="admin-btn admin-btn-secondary crm-save-draft" onClick={saveDraft} disabled={isSaving}>Save as draft</button>}
                <button
                  type="submit"
                  className="admin-btn admin-btn-primary"
                  disabled={
                    isSaving ||
                    Boolean(packageError) ||
                    (editingBooking && packagePrice < effectiveAmountPaid) ||
                    hasInvalidAdditionalItems ||
                    (shouldCheckSlots && (isCheckingSlots || Boolean(slotError)))
                  }
                >
                  {isSaving
                    ? "Saving..."
                    : editingBooking
                      ? "Save Changes"
                      : form.isHistoricalBooking
                        ? "Save Historical Booking"
                      : "Create booking"}
                </button>

                <button
                  type="button"
                  className="admin-btn admin-btn-secondary"
                  onClick={
                    closeManualBookingForm
                  }
                  disabled={isSaving}
                >
                  Cancel
                </button>
                </div>
              </div>
            </form>
          </aside>
        </div>
      )}

      {selectedPaymentBooking && (
        <div
          className="admin-drawer-overlay"
          onClick={
            closePaymentDrawer
          }
        >
          <aside
            className="admin-booking-drawer crm-booking-drawer-v2"
            onClick={(event) =>
              event.stopPropagation()
            }
          >
            <div className="admin-drawer-header">
              <div>
                <p className="admin-eyebrow">
                  Payment Collection
                </p>

                <h2>
                  Record Payment
                </h2>
              </div>

              <button
                type="button"
                className="admin-drawer-close"
                onClick={
                  closePaymentDrawer
                }
                disabled={
                  isRecordingPayment
                }
              >
                ×
              </button>
            </div>

            <p className="admin-drawer-intro">
              Records payment internally in the CRM and revenue reports. No client emails or texts will be sent, and Google Sheets will not be changed.
            </p>

            <div className="crm-payment-client-card">
              <strong>
                {
                  selectedPaymentBooking.client_name
                }
              </strong>

              <span>
                {
                  selectedPaymentBooking.booking_reference
                }
              </span>
            </div>

            <div className="manual-booking-summary">
              <div>
                <span>
                  Package Price
                </span>
                <strong>
                  {money(
                    selectedPaymentPrice
                  )}
                </strong>
              </div>

              <div>
                <span>
                  Previously Paid
                </span>
                <strong>
                  {money(
                    selectedPaymentPaid
                  )}
                </strong>
              </div>

              <div>
                <span>
                  Current Balance
                </span>
                <strong>
                  {money(
                    selectedPaymentBalance
                  )}
                </strong>
              </div>
            </div>

            <form
              className="manual-booking-form"
              onSubmit={
                recordPayment
              }
            >
              <label>
                Amount Received
                <input
                  name="amountReceived"
                  type="number"
                  min="0.01"
                  max={
                    selectedPaymentBalance
                  }
                  step="0.01"
                  value={
                    paymentForm.amountReceived
                  }
                  onChange={
                    updatePaymentForm
                  }
                  required
                />
              </label>

              <div className="admin-form-grid">
                <label>
                  Payment Method
                  <select
                    name="paymentMethod"
                    value={
                      paymentForm.paymentMethod
                    }
                    onChange={
                      updatePaymentForm
                    }
                  >
                    <option value="CASH">
                      Cash
                    </option>

                    <option value="GCASH">
                      GCash
                    </option>

                    <option value="CARD">
                      Card
                    </option>

                    <option value="BANK_TRANSFER">
                      Bank Transfer
                    </option>

                    <option value="OTHER">
                      Other
                    </option>
                  </select>
                </label>

                <label>
                  Payment Date
                  <input
                    name="paymentDate"
                    type="date"
                    value={
                      paymentForm.paymentDate
                    }
                    onChange={
                      updatePaymentForm
                    }
                    required
                  />
                </label>
              </div>

              <label>
                Payment Reference
                <input
                  name="paymentReference"
                  value={
                    paymentForm.paymentReference
                  }
                  onChange={
                    updatePaymentForm
                  }
                  placeholder="Receipt or transaction reference"
                />
              </label>

              <label>
                Payment Notes
                <textarea
                  name="paymentNotes"
                  value={
                    paymentForm.paymentNotes
                  }
                  onChange={
                    updatePaymentForm
                  }
                  placeholder="Example: Full balance paid in cash."
                />
              </label>

              <div className="manual-booking-summary">
                <div>
                  <span>
                    New Total Paid
                  </span>
                  <strong>
                    {money(
                      resultingAmountPaid
                    )}
                  </strong>
                </div>

                <div>
                  <span>
                    New Balance
                  </span>
                  <strong>
                    {money(
                      resultingBalance
                    )}
                  </strong>
                </div>

                <div>
                  <span>
                    New Status
                  </span>
                  <strong>
                    {
                      resultingPaymentStatus
                    }
                  </strong>
                </div>
              </div>

              <div className="package-form-actions">
                <button
                  type="submit"
                  className="admin-btn admin-btn-primary"
                  disabled={
                    isRecordingPayment
                  }
                >
                  {isRecordingPayment
                    ? "Recording..."
                    : "Record Payment"}
                </button>

                <button
                  type="button"
                  className="admin-btn admin-btn-secondary"
                  onClick={
                    closePaymentDrawer
                  }
                  disabled={
                    isRecordingPayment
                  }
                >
                  Cancel
                </button>
              </div>
            </form>
          </aside>
        </div>
      )}
    </section>
  );
}

export default BookingsTab;

