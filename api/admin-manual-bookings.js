// api/admin-manual-bookings.js

import { CUSTOM_PACKAGE_ID, validateBasePackage, bookingPackageDetails } from "../lib/manual-booking-package.js";
import { requireAdmin } from "../server/adminAuth.js";
import { isDraftId, listBookingDrafts, handleDraftAction, markDraftConverted } from "../server/bookingDrafts.js";
import { getCrmBookedTimes } from "./available-slots.js";
import { recordPaymentTransaction } from "../server/paymentLedger.js";
import {
  createManualCalendarBooking,
  confirmPendingCalendarBooking,
  deleteCalendarBooking,
  validateCalendarBookingUpdate,
  updateCalendarBooking,
} from "../server/googleCalendarBridge.js";
import { isConfirmablePublicBooking } from "../lib/booking-confirmation.js";
import handleViewingReady from "../server/viewingReadyHandler.js";
import {
  buildCustomerDirectory,
  normalizeCustomerPhone,
  summarizeCustomers,
} from "../server/customerDirectory.js";

export const config = {
  maxDuration: 60,
};

const APPS_SCRIPT_REQUEST_HEADERS = {
  Accept: "application/json,text/plain,*/*",
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140 Safari/537.36",
};

const SUPABASE_URL =
  process.env.SUPABASE_URL;

const SUPABASE_SERVICE_ROLE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY;

const ALLOWED_BOOKING_TIMES = [
  "09:00",
  "10:00",
  "11:00",
  "12:00",
  "13:00",
  "14:00",
  "15:00",
  "16:00",
  "17:00",
];

const ALLOWED_PAYMENT_METHODS = [
  "CASH",
  "GCASH",
  "CARD",
  "BANK_TRANSFER",
  "OTHER",
];

function sendJson(res, status, data) {
  return res.status(status).json(data);
}

function cleanText(value) {
  return String(value || "").trim();
}

function roundCurrency(value) {
  return (
    Math.round(Number(value || 0) * 100) /
    100
  );
}

function getShootCode(packageTitle) {
  const title = cleanText(packageTitle)
    .toLowerCase();

  if (title.includes("barkada")) {
    return "B";
  }

  if (
    title.includes("duo") ||
    title.includes("couple")
  ) {
    return "D";
  }

  if (title.includes("family")) {
    return "F";
  }

  if (title.includes("event")) {
    return "E";
  }

  if (
    title.includes("solo") ||
    title.includes("portrait")
  ) {
    return "S";
  }

  return "X";
}

function getBookingReference(
  date,
  packageTitle
) {
  const cleanDate = cleanText(date)
    .replaceAll("-", "")
    .slice(2);

  const shootCode =
    getShootCode(packageTitle);

  const uniqueNumber =
    Math.floor(
      1000 + Math.random() * 9000
    );

  return `AB-M-${shootCode}-${cleanDate}-${uniqueNumber}`;
}

function getNextDate(date) {
  const parsedDate = new Date(
    `${cleanText(date)}T00:00:00.000Z`
  );

  if (Number.isNaN(parsedDate.getTime())) {
    return "";
  }

  parsedDate.setUTCDate(
    parsedDate.getUTCDate() + 1
  );

  return parsedDate
    .toISOString()
    .slice(0, 10);
}

function getScheduledAt(date, time) {
  const scheduledAt = new Date(
    `${cleanText(date)}T${cleanText(
      time
    )}:00+08:00`
  );

  return Number.isNaN(
    scheduledAt.getTime()
  )
    ? null
    : scheduledAt;
}

async function findCalendarEventByReference({
  appsScriptUrl,
  appsScriptSecret,
  bookingReference,
  shootDate,
}) {
  const rangeEnd = getNextDate(shootDate);

  if (!rangeEnd) {
    return null;
  }

  const snapshotUrl = new URL(
    appsScriptUrl
  );

  snapshotUrl.searchParams.set(
    "secret",
    appsScriptSecret
  );
  snapshotUrl.searchParams.set(
    "action",
    "calendar_sync_snapshot"
  );
  snapshotUrl.searchParams.set(
    "start",
    shootDate
  );
  snapshotUrl.searchParams.set(
    "end",
    rangeEnd
  );

  const snapshotResponse = await fetch(
    snapshotUrl.toString(),
    {
      method: "GET",
      cache: "no-store",
      headers: APPS_SCRIPT_REQUEST_HEADERS,
    }
  );

  const snapshotText =
    await snapshotResponse.text();

  let snapshotData;

  try {
    snapshotData = snapshotText
      ? JSON.parse(snapshotText)
      : null;
  } catch {
    console.error(
      "Apps Script recovery returned non-JSON:",
      snapshotText.slice(0, 500)
    );

    return null;
  }

  if (
    !snapshotResponse.ok ||
    !snapshotData?.ok ||
    !Array.isArray(snapshotData.events)
  ) {
    return null;
  }

  const expectedReference = cleanText(
    bookingReference
  ).toUpperCase();

  const matchingEvent =
    snapshotData.events.find(
      (event) =>
        cleanText(
          event?.bookingReference
        ).toUpperCase() ===
        expectedReference
    );

  const eventId = cleanText(
    matchingEvent?.eventId
  );

  return eventId
    ? {
        eventId,
        bookingReference:
          expectedReference,
        recovered: true,
      }
    : null;
}

async function supabaseRequest(
  path,
  options = {}
) {
  if (
    !SUPABASE_URL ||
    !SUPABASE_SERVICE_ROLE_KEY
  ) {
    throw new Error(
      "Supabase environment variables are missing."
    );
  }

  const response = await fetch(
    `${SUPABASE_URL}/rest/v1/${path}`,
    {
      ...options,

      headers: {
        apikey:
          SUPABASE_SERVICE_ROLE_KEY,

        Authorization:
          `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,

        "Content-Type":
          "application/json",

        Prefer:
          "return=representation",

        ...(options.headers || {}),
      },
    }
  );

  const text = await response.text();

  let data = null;

  try {
    data = text
      ? JSON.parse(text)
      : null;
  } catch {
    data = text;
  }

  if (!response.ok) {
    console.error(
      "Supabase API error:",
      data
    );

    throw new Error(
      typeof data === "object" &&
        data?.message
        ? data.message
        : "Supabase request failed."
    );
  }

  return data;
}

async function getPackageById(packageId) {
  const encodedPackageId =
    encodeURIComponent(packageId);

  const packages = await supabaseRequest(
    [
      "abelle_packages",
      "?select=",
      [
        "id",
        "name",
        "default_price",
        "default_deposit",
        "duration_minutes",
        "is_active",
      ].join(","),
      `&id=eq.${encodedPackageId}`,
      "&limit=1",
    ].join("")
  );

  return Array.isArray(packages)
    ? packages[0] || null
    : null;
}

async function getManualBookingById(
  bookingId
) {
  const encodedBookingId =
    encodeURIComponent(bookingId);

  const bookings =
    await supabaseRequest(
      [
        "manual_bookings",
        "?select=",
        [
          "id",
          "booking_reference",
          "client_name",
          "email",
          "phone",
          "package_title",
          "package_price",
          "package_details",
          "shoot_date",
          "shoot_time",
          "booking_status",
          "payment_status",
          "amount_paid",
          "remaining_balance",
          "payment_provider",
          "payment_reference",
          "payment_option",
          "booking_source",
          "calendar_event_id",
          "calendar_status",
          "deposit_due",
          "calendar_hold_expires_at",
          "confirmed_at",
          "client_drive_folder_id",
          "client_drive_folder_url",
          "client_drive_folder_name",
          "drive_folder_created_at",
          "shoot_status",
          "shoot_completed_at",
          "post_production_status",
          "editing_due_date",
          "ready_to_upload_at",
          "delivered_at",
          "notes",
        ].join(","),
        `&id=eq.${encodedBookingId}`,
        "&limit=1",
      ].join("")
    );

  return Array.isArray(bookings)
    ? bookings[0] || null
    : null;
}

async function createManualBookingInCalendar(
  manualBooking
) {
  const appsScriptUrl =
    process.env.GOOGLE_APPS_SCRIPT_URL;

  const appsScriptSecret =
    process.env.GOOGLE_APPS_SCRIPT_SECRET;

  if (
    !appsScriptUrl ||
    !appsScriptSecret
  ) {
    throw new Error(
      "Missing Google Apps Script environment variables."
    );
  }

  const appsScriptPayload = {
    secret: appsScriptSecret,
    action: "create_manual_booking",

    bookingReference:
      manualBooking.booking_reference,

    name:
      manualBooking.client_name,

    email:
      manualBooking.email,

    phone:
      manualBooking.phone,

    packageId:
      manualBooking.package_id,

    packageTitle:
      manualBooking.package_title,

    packagePrice:
      manualBooking.package_price,

    durationMinutes:
      manualBooking.duration_minutes,

    date:
      manualBooking.shoot_date,

    time:
      manualBooking.shoot_time,

    paymentStatus:
      manualBooking.payment_status,

    amountPaid:
      manualBooking.amount_paid,

    remainingBalance:
      manualBooking.remaining_balance,

    notes:
      manualBooking.notes || "",

    paymentMethod:
      manualBooking.payment_provider ||
      "UNKNOWN",

    paymentReference:
      manualBooking.payment_reference ||
      "",
  };

  const appsScriptResponse = await fetch(
    appsScriptUrl,
    {
      method: "POST",

      headers: {
        ...APPS_SCRIPT_REQUEST_HEADERS,
        "Content-Type":
          "application/json",
      },

      body: JSON.stringify(
        appsScriptPayload
      ),
    }
  );

  const text =
    await appsScriptResponse.text();

  let data = null;

  try {
    data = text
      ? JSON.parse(text)
      : null;
  } catch {
    console.error(
      "Apps Script non-JSON response:",
      text.slice(0, 500)
    );

    const recoveredEvent =
      await findCalendarEventByReference({
        appsScriptUrl,
        appsScriptSecret,
        bookingReference:
          manualBooking.booking_reference,
        shootDate:
          manualBooking.shoot_date,
      });

    if (recoveredEvent) {
      console.warn(
        "Recovered completed Apps Script booking:",
        manualBooking.booking_reference
      );

      return recoveredEvent;
    }

    throw new Error(
      "Google Calendar completed without a readable confirmation. Please refresh before trying again."
    );
  }

  if (
    !appsScriptResponse.ok ||
    !data?.ok
  ) {
    console.error(
      "Apps Script manual booking error:",
      data
    );

    throw new Error(
      data?.error ||
        "Could not create calendar event."
    );
  }

  return data;
}

async function createClientDriveFolderExternally(
  manualBooking
) {
  const appsScriptUrl =
    process.env.GOOGLE_APPS_SCRIPT_URL;

  const appsScriptSecret =
    process.env.GOOGLE_APPS_SCRIPT_SECRET;

  if (
    !appsScriptUrl ||
    !appsScriptSecret
  ) {
    throw new Error(
      "Missing Google Apps Script environment variables."
    );
  }

  const response = await fetch(
    appsScriptUrl,
    {
      method: "POST",

      headers: {
        ...APPS_SCRIPT_REQUEST_HEADERS,
        "Content-Type":
          "application/json",
      },

      body: JSON.stringify({
        secret: appsScriptSecret,

        action:
          "create_client_drive_folder",

        bookingReference:
          manualBooking.booking_reference,

        packageTitle:
          manualBooking.package_title,

        clientName:
          manualBooking.client_name,
      }),
    }
  );

  const responseText =
    await response.text();

  let data = null;

  try {
    data = responseText
      ? JSON.parse(responseText)
      : null;
  } catch {
    console.error(
      "Apps Script Drive folder creation returned non-JSON:",
      responseText
    );

    throw new Error(
      "Could not read the Google Drive folder creation response."
    );
  }

  if (
    !response.ok ||
    !data?.ok
  ) {
    console.error(
      "Apps Script Drive folder creation failed:",
      data
    );

    throw new Error(
      data?.error ||
        "Could not create the client Google Drive folder."
    );
  }

  if (
    !cleanText(data.folderId) ||
    !cleanText(data.folderUrl)
  ) {
    console.error(
      "Apps Script Drive folder response is missing folder details:",
      data
    );

    throw new Error(
      "The client folder was created, but its Google Drive details were incomplete."
    );
  }

  return data;
}

async function deleteManualBookingRecords(
  manualBooking
) {
  const appsScriptUrl =
    process.env.GOOGLE_APPS_SCRIPT_URL;

  const appsScriptSecret =
    process.env.GOOGLE_APPS_SCRIPT_SECRET;

  if (
    !appsScriptUrl ||
    !appsScriptSecret
  ) {
    throw new Error(
      "Missing Google Apps Script environment variables."
    );
  }

  const appsScriptResponse = await fetch(
    appsScriptUrl,
    {
      method: "POST",

      headers: {
        ...APPS_SCRIPT_REQUEST_HEADERS,
        "Content-Type":
          "application/json",
      },

      body: JSON.stringify({
        secret: appsScriptSecret,

        action:
          "delete_manual_booking",

        bookingReference:
          manualBooking.booking_reference,

        calendarEventId:
          manualBooking.calendar_event_id ||
          "",
      }),
    }
  );

  const responseText =
    await appsScriptResponse.text();

  let data = null;

  try {
    data = responseText
      ? JSON.parse(responseText)
      : null;
  } catch {
    console.error(
      "Apps Script delete returned non-JSON:",
      responseText
    );

    throw new Error(
      "Could not read the Apps Script deletion response."
    );
  }

  if (
    !appsScriptResponse.ok ||
    !data?.ok
  ) {
    console.error(
      "Apps Script manual booking deletion failed:",
      data
    );

    throw new Error(
      cleanText(data?.error).toLowerCase() === "unauthorized"
        ? "Google Calendar and Sheets rejected the connection credentials. Check that GOOGLE_APPS_SCRIPT_URL points to the correct deployment and GOOGLE_APPS_SCRIPT_SECRET matches its configured secret. The booking was not deleted."
        : data?.error ||
        "Could not delete the linked calendar and sheet records."
    );
  }

  if (
    data.bookingReference !== manualBooking.booking_reference ||
    typeof data.calendarDeleted !== "boolean" ||
    !Number.isInteger(data.sheetRowsDeleted) ||
    data.sheetRowsDeleted < 0
  ) {
    throw new Error("Google did not return a valid deletion confirmation. The dashboard booking was kept. Refresh before trying again.");
  }

  return data;
}

async function confirmPendingBookingExternally(
  booking
) {
  const appsScriptUrl =
    process.env.GOOGLE_APPS_SCRIPT_URL;
  const appsScriptSecret =
    process.env.GOOGLE_APPS_SCRIPT_SECRET;

  if (!appsScriptUrl || !appsScriptSecret) {
    throw new Error(
      "Missing Google Apps Script environment variables."
    );
  }

  const appsScriptResponse = await fetch(
    appsScriptUrl,
    {
      method: "POST",
      headers: {
        ...APPS_SCRIPT_REQUEST_HEADERS,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        secret: appsScriptSecret,
        action: "confirm_pending_booking",
        bookingReference:
          booking.booking_reference,
        calendarEventId:
          booking.calendar_event_id || "",
        clientName:
          booking.client_name || "",
        email: booking.email || "",
        shootDate:
          booking.shoot_date || "",
        shootTime:
          booking.shoot_time || "",
      }),
    }
  );

  const responseText =
    await appsScriptResponse.text();
  let data = null;

  try {
    data = responseText
      ? JSON.parse(responseText)
      : null;
  } catch {
    console.error(
      "Apps Script confirmation returned non-JSON:",
      responseText
    );
    throw new Error(
      "Could not read the Apps Script confirmation response."
    );
  }

  if (!appsScriptResponse.ok || !data?.ok) {
    throw new Error(
      cleanText(data?.error).toLowerCase() ===
        "unauthorized"
        ? "Google Calendar and Sheets rejected the connection credentials. Check the Apps Script deployment and secret before trying again."
        : data?.error ||
            "Could not confirm the linked Google booking."
    );
  }

  if (
    cleanText(data.bookingReference) !==
      cleanText(booking.booking_reference) ||
    cleanText(data.status).toUpperCase() !==
      "PAID / CONFIRMED" ||
    !cleanText(data.eventId)
  ) {
    throw new Error(
      "Google did not return a valid booking confirmation. The CRM booking was not changed."
    );
  }

  return data;
}

async function getCustomerDirectoryBookings() {
  return supabaseRequest(
    [
      "manual_bookings",
      "?select=id,booking_reference,client_name,email,phone,package_title,package_price,shoot_date,shoot_time,booking_status,payment_status,amount_paid,remaining_balance,booking_source,post_production_status,created_at",
      "&order=shoot_date.desc",
      "&limit=5000",
    ].join("")
  );
}

function normalizeCommunicationMessage(message) {
  const direction = cleanText(
    message?.direction
  ).toLowerCase();

  return {
    id: cleanText(
      message?.id || message?.uid
    ),
    channel: "sms",
    direction:
      direction === "inbound" ||
      direction === "incoming" ||
      direction === "received" ||
      direction === "in"
        ? "inbound"
        : "outbound",
    body: cleanText(
      message?.body || message?.message
    ).slice(0, 4000),
    status: cleanText(
      message?.status
    ).slice(0, 80),
    sentAt: cleanText(
      message?.sentAt ||
        message?.createdAt ||
        message?.date
    ),
    from: cleanText(message?.from).slice(
      0,
      80
    ),
    to: cleanText(message?.to).slice(0, 80),
  };
}

async function getPhilSmsHistory(phone) {
  const appsScriptUrl =
    process.env.GOOGLE_APPS_SCRIPT_URL;
  const appsScriptSecret =
    process.env.GOOGLE_APPS_SCRIPT_SECRET;

  if (!appsScriptUrl || !appsScriptSecret) {
    throw new Error(
      "Missing Google Apps Script environment variables."
    );
  }

  const historyUrl = new URL(
    appsScriptUrl
  );

  historyUrl.searchParams.set(
    "secret",
    appsScriptSecret
  );
  historyUrl.searchParams.set(
    "action",
    "philsms_history"
  );
  historyUrl.searchParams.set(
    "phone",
    phone
  );

  const response = await fetch(
    historyUrl.toString(),
    {
      method: "GET",
      headers: APPS_SCRIPT_REQUEST_HEADERS,
    }
  );
  const responseText =
    await response.text();

  let data = null;

  try {
    data = responseText
      ? JSON.parse(responseText)
      : null;
  } catch {
    console.error(
      "Apps Script SMS history returned non-JSON:",
      responseText.slice(0, 500)
    );

    throw new Error(
      "Could not read the SMS history response."
    );
  }

  if (!response.ok || !data?.ok) {
    throw new Error(
      data?.error ||
        "Could not load PhilSMS history."
    );
  }

  const messages = Array.isArray(
    data.messages
  )
    ? data.messages
        .map(normalizeCommunicationMessage)
        .filter(
          (message) =>
            message.id ||
            message.body ||
            message.sentAt
        )
    : [];

  return {
    messages,
    hasMore: Boolean(data.hasMore),
  };
}

export default async function handler(
  req,
  res
) {
  try {
    if (!(await requireAdmin(req, res))) {
      return;
    }

    if (req.method === "POST" && req.body?.action === "notify_viewing_ready") {
      return handleViewingReady(req, res);
    }

    /*
     * Load all manual bookings.
     */
    if (req.method === "GET") {
      if (req.query?.view === "drafts") {
        res.setHeader("Cache-Control", "private, no-store");
        return sendJson(res, 200, { drafts: await listBookingDrafts(supabaseRequest) });
      }
      if (
        cleanText(req.query?.view).toLowerCase() ===
        "communications"
      ) {
        const customerId = cleanText(
          req.query?.customerId
        );

        if (!customerId) {
          return sendJson(res, 400, {
            error:
              "Customer profile is required.",
          });
        }

        const customerBookings =
          await getCustomerDirectoryBookings();
        const customers =
          buildCustomerDirectory(
            customerBookings || []
          );
        const customer = customers.find(
          (entry) =>
            entry.id === customerId
        );

        if (!customer) {
          return sendJson(res, 404, {
            error:
              "Customer profile could not be found. Refresh Customers and try again.",
          });
        }

        const normalizedPhone =
          normalizeCustomerPhone(
            customer.phone
          );

        if (!normalizedPhone) {
          return sendJson(res, 400, {
            error:
              "This customer does not have a mobile number.",
          });
        }

        const history =
          await getPhilSmsHistory(
            normalizedPhone
          );

        return sendJson(res, 200, {
          channel: "sms",
          customerId: customer.id,
          customerName: customer.name,
          phone: customer.phone,
          messages: history.messages,
          hasMore: history.hasMore,
          fetchedAt:
            new Date().toISOString(),
        });
      }

      if (
        cleanText(req.query?.view).toLowerCase() ===
        "customers"
      ) {
        const customerBookings =
          await getCustomerDirectoryBookings();

        const customers =
          buildCustomerDirectory(
            customerBookings || []
          );

        return sendJson(res, 200, {
          summary:
            summarizeCustomers(customers),
          customers,
        });
      }

      const bookings =
        await supabaseRequest(
          [
            "manual_bookings",
            "?select=*",
            "&order=created_at.desc",
          ].join("")
        );

      return sendJson(res, 200, {
        bookings: bookings || [],
      });
    }

    /*
     * Create a new manual booking
     * OR create a client Drive folder.
     */
    if (req.method === "POST") {
      const body = req.body || {};
      if (["save_draft", "discard_draft"].includes(body.action)) {
        return await handleDraftAction(body, supabaseRequest, (status, data) => sendJson(res, status, data));
      }

      if (
        cleanText(body.action) ===
        "update_customer"
      ) {
        const customerId = cleanText(
          body.customerId
        );
        const customerName = cleanText(
          body.name
        ).slice(0, 120);
        const customerEmail = cleanText(
          body.email
        )
          .toLowerCase()
          .slice(0, 254);
        const customerPhone = cleanText(
          body.phone
        ).slice(0, 40);
        const normalizedPhone =
          normalizeCustomerPhone(
            customerPhone
          );

        if (!customerId || !customerName) {
          return sendJson(res, 400, {
            error:
              "Customer name is required.",
          });
        }

        if (!customerEmail && !normalizedPhone) {
          return sendJson(res, 400, {
            error:
              "Keep at least one email address or mobile number for this customer.",
          });
        }

        if (
          customerEmail &&
          !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
            customerEmail
          )
        ) {
          return sendJson(res, 400, {
            error:
              "Enter a valid customer email address.",
          });
        }

        if (
          normalizedPhone &&
          (normalizedPhone.length < 10 ||
            normalizedPhone.length > 15)
        ) {
          return sendJson(res, 400, {
            error:
              "Enter a valid customer mobile number.",
          });
        }

        const customerBookings =
          await supabaseRequest(
            [
              "manual_bookings",
              "?select=id,booking_reference,client_name,email,phone,package_title,package_price,shoot_date,shoot_time,booking_status,payment_status,amount_paid,remaining_balance,booking_source,post_production_status,created_at",
              "&order=shoot_date.desc",
              "&limit=5000",
            ].join("")
          );
        const customers =
          buildCustomerDirectory(
            customerBookings || []
          );
        const customer = customers.find(
          (entry) => entry.id === customerId
        );

        if (!customer) {
          return sendJson(res, 404, {
            error:
              "Customer profile could not be found. Refresh Customers and try again.",
          });
        }

        const duplicateCustomer =
          customers.find((entry) => {
            if (entry.id === customerId) {
              return false;
            }

            const samePhone =
              normalizedPhone &&
              normalizeCustomerPhone(
                entry.phone
              ) === normalizedPhone;
            const sameEmail =
              customerEmail &&
              cleanText(entry.email)
                .toLowerCase() ===
                customerEmail;

            return samePhone || sameEmail;
          });

        if (duplicateCustomer) {
          return sendJson(res, 409, {
            error:
              "That mobile number or email address already belongs to another customer profile.",
          });
        }

        const bookingIds =
          customer.bookings
            .map((booking) =>
              cleanText(booking.id)
            )
            .filter(Boolean);

        if (!bookingIds.length) {
          return sendJson(res, 404, {
            error:
              "No booking records are connected to this customer.",
          });
        }

        const updatedBookings =
          await supabaseRequest(
            `manual_bookings?id=in.(${bookingIds.join(",")})`,
            {
              method: "PATCH",
              body: JSON.stringify({
                client_name: customerName,
                email: customerEmail,
                phone: customerPhone,
              }),
            }
          );

        if (!updatedBookings?.length) {
          return sendJson(res, 500, {
            error:
              "Customer information could not be updated.",
          });
        }

        const updatedBookingIds =
          new Set(bookingIds);
        const nextBookings =
          (customerBookings || []).map(
            (booking) =>
              updatedBookingIds.has(
                cleanText(booking.id)
              )
                ? {
                    ...booking,
                    client_name:
                      customerName,
                    email: customerEmail,
                    phone: customerPhone,
                  }
                : booking
          );
        const nextCustomers =
          buildCustomerDirectory(nextBookings);
        const updatedCustomer =
          nextCustomers.find((entry) =>
            entry.bookings.some(
              (booking) =>
                updatedBookingIds.has(
                  cleanText(booking.id)
                )
            )
          );

        return sendJson(res, 200, {
          success: true,
          customer: updatedCustomer,
          updatedBookingCount:
            updatedBookings.length,
          message:
            "Customer information updated.",
        });
      }

      if (
        cleanText(body.action) ===
        "confirm_booking"
      ) {
        const bookingId = cleanText(
          body.id
        );

        if (!bookingId) {
          return sendJson(res, 400, {
            error:
              "Booking ID is required.",
          });
        }

        const booking =
          await getManualBookingById(
            bookingId
          );

        if (!booking) {
          return sendJson(res, 404, {
            error:
              "Booking not found.",
          });
        }

        if (
          !isConfirmablePublicBooking(
            booking
          )
        ) {
          return sendJson(res, 409, {
            error:
              "Only pending public booking requests can be confirmed here.",
          });
        }

        const paymentOption = cleanText(booking.payment_option).toLowerCase();
        const isDirectOnline = paymentOption === "online_transfer";
        const isDirectCash = paymentOption === "cash_at_studio";
        const isDirect = isDirectOnline || isDirectCash;
        const verifiedProvider = isDirectCash ? "CASH" :
          isDirectOnline ? cleanText(body.paymentMethod).toUpperCase() : "GCASH";
        if (isDirectOnline && !["GCASH", "BANK_TRANSFER"].includes(verifiedProvider)) {
          return sendJson(res, 400, { error: "Select the verified online payment method: GCash or GoTyme." });
        }
        const confirmedAmountPaid = roundCurrency(
          isDirect ? booking.package_price : booking.deposit_due || 0
        );

        if (
          !Number.isFinite(
            confirmedAmountPaid
          ) ||
          confirmedAmountPaid < 0
        ) {
          return sendJson(res, 409, {
            error:
              "This pending booking has an invalid deposit amount in Supabase.",
          });
        }

        const packagePrice =
          roundCurrency(
            booking.package_price
          );

        const confirmedBalance =
          roundCurrency(
            Math.max(
              packagePrice -
                confirmedAmountPaid,
              0
            )
          );

        const confirmation =
          await confirmPendingCalendarBooking({
            ...booking,
            payment_provider: verifiedProvider,
            amount_paid:
              confirmedAmountPaid,
            remaining_balance:
              confirmedBalance,
            payment_status:
              confirmedAmountPaid <= 0
                ? "UNPAID"
                : confirmedBalance <= 0
                  ? "PAID"
                  : "PARTIAL",
          });

        const confirmedAt =
          new Date().toISOString();

        const encodedBookingId =
          encodeURIComponent(bookingId);

        const updated =
          await supabaseRequest(
            `manual_bookings?id=eq.${encodedBookingId}`,
            {
              method: "PATCH",
              body: JSON.stringify({
                booking_status:
                  "PAID / CONFIRMED",
                payment_status:
                  confirmedAmountPaid <= 0
                    ? "UNPAID"
                    : confirmedBalance <= 0
                      ? "PAID"
                      : "PARTIAL",
                amount_paid:
                  confirmedAmountPaid,
                remaining_balance:
                  confirmedBalance,
                payment_provider:
                  verifiedProvider,
                calendar_event_id:
                  confirmation.eventId,
                calendar_status:
                  "CREATED",
                calendar_hold_expires_at:
                  null,
                confirmed_at:
                  confirmedAt,
              }),
            }
          );

        if (!updated?.length) {
          return sendJson(res, 502, {
            error:
              "Google Calendar was updated, but the Supabase booking could not be confirmed. Refresh before trying again.",
          });
        }

        const paymentDifference =
          roundCurrency(
            confirmedAmountPaid -
              Number(
                booking.amount_paid || 0
              )
          );

        let ledgerWarning = "";

        const notificationWarning =
          Array.isArray(
            confirmation.notificationWarnings
          ) &&
          confirmation.notificationWarnings.length
            ? ` ${confirmation.notificationWarnings.join(
                " "
              )}`
            : "";

        if (paymentDifference > 0) {
          try {
            await recordPaymentTransaction({
              booking: updated[0],
              amount: paymentDifference,
              paymentDate:
                confirmedAt,
              paymentMethod: verifiedProvider,
              paymentProvider: verifiedProvider,
              paymentReference:
                booking.payment_reference ||
                "",
              source:
                isDirect ? "DIRECT_BOOKING_CONFIRMATION" : "GCASH_CONFIRMATION",
              notes:
                isDirect ? "Full payment verified by staff when the pending public booking was confirmed." : "GCash deposit verified when the pending public booking was confirmed.",
              idempotencyKey:
                `gcash-confirmation:${booking.id}`,
            });
          } catch (ledgerError) {
            console.error(
              "Confirmed booking ledger entry failed:",
              ledgerError
            );
            ledgerWarning =
              " The booking is confirmed, but its revenue entry needs review.";
          }
        }

        return sendJson(res, 200, {
          success: true,
          reused: Boolean(
            confirmation.reused
          ),
          booking: updated[0],
          google: {
            calendarUpdated: true,
            emailSent: Boolean(
              confirmation.emailSent
            ),
            smsSent: Boolean(
              confirmation.smsSent
            ),
          },
          message:
            `Booking confirmed in Supabase and Google Calendar.${notificationWarning}${ledgerWarning}`,
        });
      }

      /*
       * MARK SHOOT COMPLETE
       *
       * Marks the actual photography
       * session as completed and moves
       * it into the editing queue.
       */
      if (
        cleanText(body.action) ===
        "mark_shoot_complete"
      ) {
        const bookingId =
          cleanText(body.id);

        if (!bookingId) {
          return sendJson(res, 400, {
            error:
              "Manual booking ID is required.",
          });
        }

        const manualBooking =
          await getManualBookingById(
            bookingId
          );

        if (!manualBooking) {
          return sendJson(res, 404, {
            error:
              "Manual booking not found.",
          });
        }

        /*
         * Safe against accidental
         * double-clicks.
         */
        if (
          manualBooking.shoot_status ===
          "COMPLETED"
        ) {
          return sendJson(res, 200, {
            success: true,
            reused: true,
            booking: manualBooking,
            message:
              "This shoot is already marked as completed.",
          });
        }

        const encodedBookingId =
          encodeURIComponent(
            bookingId
          );

        const completedAt =
          new Date().toISOString();

        const updated =
          await supabaseRequest(
            `manual_bookings?id=eq.${encodedBookingId}`,
            {
              method: "PATCH",

              body: JSON.stringify({
                shoot_status:
                  "COMPLETED",

                shoot_completed_at:
                  completedAt,

                post_production_status:
                  "FOR_EDITING",
              }),
            }
          );

        if (!updated?.length) {
          return sendJson(res, 404, {
            error:
              "The booking could not be updated.",
          });
        }

        return sendJson(res, 200, {
          success: true,
          reused: false,
          booking: updated[0],

          message:
            "Shoot marked complete and moved to For Editing.",
        });
      }

      /*
       * POST-PRODUCTION WORKFLOW
       *
       * Keeps the editing queue in a strict,
       * predictable order:
       *
       * FOR_EDITING -> READY_FOR_DELIVERY
       * -> DELIVERED
       *
       * A ready booking may also be returned
       * to editing when more work is needed.
       */
      if (
        cleanText(body.action) ===
        "update_post_production"
      ) {
        const bookingId =
          cleanText(body.id);

        const nextStatus =
          cleanText(body.status)
            .toUpperCase();

        const editingDueDate =
          cleanText(
            body.editing_due_date
          );

        const allowedStatuses = [
          "FOR_EDITING",
          "READY_FOR_DELIVERY",
          "DELIVERED",
        ];

        if (!bookingId) {
          return sendJson(res, 400, {
            error:
              "Manual booking ID is required.",
          });
        }

        if (
          !allowedStatuses.includes(
            nextStatus
          )
        ) {
          return sendJson(res, 400, {
            error:
              "A valid post-production status is required.",
          });
        }

        if (editingDueDate) {
          const dateMatch =
            editingDueDate.match(
              /^(\d{4})-(\d{2})-(\d{2})$/
            );

          const parsedDate = dateMatch
            ? new Date(
                `${editingDueDate}T00:00:00Z`
              )
            : null;

          if (
            !dateMatch ||
            Number.isNaN(
              parsedDate.getTime()
            ) ||
            parsedDate
              .toISOString()
              .slice(0, 10) !==
              editingDueDate
          ) {
            return sendJson(res, 400, {
              error:
                "Editing due date must be a valid date.",
            });
          }
        }

        const manualBooking =
          await getManualBookingById(
            bookingId
          );

        if (!manualBooking) {
          return sendJson(res, 404, {
            error:
              "Manual booking not found.",
          });
        }

        if (
          manualBooking.shoot_status !==
          "COMPLETED"
        ) {
          return sendJson(res, 409, {
            error:
              "Mark the shoot complete before starting post-production.",
          });
        }

        const currentStatus =
          cleanText(
            manualBooking.post_production_status
          ).toUpperCase() ||
          "FOR_EDITING";

        const allowedTransitions = {
          FOR_EDITING: [
            "FOR_EDITING",
            "READY_FOR_DELIVERY",
          ],
          READY_FOR_DELIVERY: [
            "FOR_EDITING",
            "READY_FOR_DELIVERY",
            "DELIVERED",
          ],
          DELIVERED: ["DELIVERED"],
        };

        if (
          !(
            allowedTransitions[
              currentStatus
            ] || []
          ).includes(nextStatus)
        ) {
          return sendJson(res, 409, {
            error:
              "This booking cannot skip its current post-production step.",
          });
        }

        if (
          nextStatus ===
            "READY_FOR_DELIVERY" &&
          !cleanText(
            manualBooking.client_drive_folder_url
          )
        ) {
          return sendJson(res, 409, {
            error:
              "Create or connect the client Drive folder before marking files ready.",
          });
        }

        const now =
          new Date().toISOString();

        const updatePayload = {
          post_production_status:
            nextStatus,
          editing_due_date:
            editingDueDate || null,
        };

        if (
          nextStatus ===
          "READY_FOR_DELIVERY"
        ) {
          updatePayload.ready_to_upload_at =
            currentStatus ===
            "READY_FOR_DELIVERY"
              ? manualBooking.ready_to_upload_at ||
                now
              : now;

          updatePayload.delivered_at =
            null;
        }

        if (
          nextStatus === "DELIVERED"
        ) {
          updatePayload.delivered_at =
            manualBooking.delivered_at ||
            now;
        }

        if (
          nextStatus ===
            "FOR_EDITING" &&
          currentStatus ===
            "READY_FOR_DELIVERY"
        ) {
          updatePayload.ready_to_upload_at =
            null;
          updatePayload.delivered_at =
            null;
        }

        const encodedBookingId =
          encodeURIComponent(
            bookingId
          );

        const updated =
          await supabaseRequest(
            `manual_bookings?id=eq.${encodedBookingId}`,
            {
              method: "PATCH",
              body: JSON.stringify(
                updatePayload
              ),
            }
          );

        if (!updated?.length) {
          return sendJson(res, 404, {
            error:
              "The post-production update could not be saved.",
          });
        }

        const statusMessages = {
          FOR_EDITING:
            currentStatus ===
            "READY_FOR_DELIVERY"
              ? "Booking returned to the editing queue."
              : "Editing deadline saved.",
          READY_FOR_DELIVERY:
            "Files marked ready for delivery.",
          DELIVERED:
            "Client delivery marked complete.",
        };

        return sendJson(res, 200, {
          success: true,
          booking: updated[0],
          message:
            statusMessages[nextStatus],
        });
      }
      /*
       * CREATE CLIENT GOOGLE DRIVE FOLDER
       *
       * This happens when the CRM sends:
       *
       * {
       *   action: "create_client_drive_folder",
       *   id: "BOOKING_ID"
       * }
       */
      if (
        cleanText(body.action) ===
        "create_client_drive_folder"
      ) {
        const bookingId =
          cleanText(body.id);

        if (!bookingId) {
          return sendJson(res, 400, {
            error:
              "Manual booking ID is required.",
          });
        }

        const manualBooking =
          await getManualBookingById(
            bookingId
          );

        if (!manualBooking) {
          return sendJson(res, 404, {
            error:
              "Manual booking not found.",
          });
        }

        /*
         * If Supabase already has a folder
         * saved for this booking, simply
         * return it instead of creating
         * another folder.
         */
        if (
          cleanText(
            manualBooking.client_drive_folder_id
          ) &&
          cleanText(
            manualBooking.client_drive_folder_url
          )
        ) {
          return sendJson(res, 200, {
            success: true,

            reused: true,

            booking:
              manualBooking,

            driveFolder: {
              folderId:
                manualBooking.client_drive_folder_id,

              folderUrl:
                manualBooking.client_drive_folder_url,

              folderName:
                manualBooking.client_drive_folder_name ||
                "",

              folderCreated:
                false,
            },

            message:
              "This booking already has a client Google Drive folder.",
          });
        }

        /*
         * Ask Apps Script to create the
         * folder in the Abelle Client Photos
         * master Drive folder.
         */
        const driveResult =
          await createClientDriveFolderExternally(
            manualBooking
          );

        const encodedBookingId =
          encodeURIComponent(
            bookingId
          );

        const driveFolderCreatedAt =
          new Date().toISOString();

        /*
         * Save the returned Google Drive
         * information permanently against
         * this booking in Supabase.
         */
        const updated =
          await supabaseRequest(
            `manual_bookings?id=eq.${encodedBookingId}`,
            {
              method: "PATCH",

              body: JSON.stringify({
                client_drive_folder_id:
                  cleanText(
                    driveResult.folderId
                  ),

                client_drive_folder_url:
                  cleanText(
                    driveResult.folderUrl
                  ),

                client_drive_folder_name:
                  cleanText(
                    driveResult.folderName
                  ),

                drive_folder_created_at:
                  driveFolderCreatedAt,
              }),
            }
          );

        if (!updated?.length) {
          return sendJson(res, 500, {
            error:
              "The Google Drive folder was created, but its details could not be saved to the booking.",
          });
        }

        return sendJson(res, 200, {
          success: true,

          reused:
            !Boolean(
              driveResult.folderCreated
            ),

          booking:
            updated[0],

          driveFolder: {
            folderId:
              cleanText(
                driveResult.folderId
              ),

            folderUrl:
              cleanText(
                driveResult.folderUrl
              ),

            folderName:
              cleanText(
                driveResult.folderName
              ),

            folderCreated:
              Boolean(
                driveResult.folderCreated
              ),
          },

          message:
            driveResult.folderCreated
              ? "Client Google Drive folder created and saved successfully."
              : "Existing client Google Drive folder found and saved successfully.",
        });
      }

      /*
       * NORMAL MANUAL BOOKING CREATION
       */
      const draftId = body.draftId || null;
      if (draftId) {
        if (!isDraftId(draftId)) return sendJson(res, 400, { error: "Invalid draft ID." });
        const prior = await getManualBookingById(draftId);
        if (prior) {
          // A lost response or repeat submission must not create a second booking.
          await markDraftConverted(draftId, supabaseRequest).catch(() => {});
          return sendJson(res, 200, { booking: prior, message: "This draft was already booked. Check the booking and its calendar and payment status; no duplicate was created." });
        }
        const drafts = await supabaseRequest(`booking_drafts?id=eq.${draftId}&status=eq.DRAFT&select=id&limit=1`);
        if (!drafts.length) return sendJson(res, 409, { error: "This draft is no longer available. Refresh Bookings." });
      }
      const clientName =
        cleanText(body.clientName);

      const isHistoricalBooking =
        body.isHistoricalBooking === true;

      const historicalWorkflowStatus =
        cleanText(
          body.historicalWorkflowStatus ||
            "DELIVERED"
        ).toUpperCase();

      const email =
        cleanText(body.email);

      const phone =
        cleanText(body.phone);

      if (email && !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email)) {
        return sendJson(res, 400, {
          error: "Enter a valid client email address, for example name@gmail.com. Nothing was created or sent.",
        });
      }

      const packageId =
        cleanText(body.packageId);

      const shootDate =
        cleanText(body.shootDate);

      const shootTime =
        cleanText(body.shootTime);

      const notes =
        cleanText(body.notes);

      const requestedAdditionalItems =
        Array.isArray(
          body.additionalItems
        )
          ? body.additionalItems
          : [];

      const paymentStatus =
        cleanText(
          body.paymentStatus || "UNPAID"
        ).toUpperCase();

      const initialPaymentMethod =
        cleanText(
          body.paymentMethod || "CASH"
        ).toUpperCase();

      const initialPaymentReference =
        cleanText(body.paymentReference);

      const initialPaymentDate =
        cleanText(body.paymentDate) ||
        new Date().toISOString();

      if (
        !clientName ||
        !packageId ||
        !shootDate ||
        !shootTime
      ) {
        return sendJson(res, 400, {
          error:
            "Client name, package, date, and time are required.",
        });
      }

      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(
          shootDate
        )
      ) {
        return sendJson(res, 400, {
          error:
            "The selected shoot date is invalid.",
        });
      }

      if (
        !ALLOWED_BOOKING_TIMES.includes(
          shootTime
        )
      ) {
        return sendJson(res, 400, {
          error:
            "Please select a valid studio time between 9:00 AM and 5:00 PM.",
        });
      }

      const allowedPaymentStatuses = [
        "UNPAID",
        "PARTIAL",
        "PAID",
      ];

      if (
        !allowedPaymentStatuses.includes(
          paymentStatus
        )
      ) {
        return sendJson(res, 400, {
          error:
            "Invalid payment status.",
        });
      }

      if (isHistoricalBooking) {
        const scheduledAt =
          getScheduledAt(
            shootDate,
            shootTime
          );

        if (
          !scheduledAt ||
          scheduledAt.getTime() >=
            Date.now()
        ) {
          return sendJson(res, 400, {
            error:
              "Historical booking mode can only be used for a shoot time that has already passed.",
          });
        }

        if (
          ![
            "FOR_EDITING",
            "DELIVERED",
          ].includes(
            historicalWorkflowStatus
          )
        ) {
          return sendJson(res, 400, {
            error:
              "Choose a valid historical workflow status.",
          });
        }
      }

      if (
        paymentStatus !== "UNPAID" &&
        !ALLOWED_PAYMENT_METHODS.includes(
          initialPaymentMethod
        )
      ) {
        return sendJson(res, 400, {
          error:
            "Please select a valid payment method.",
        });
      }

      if (
        paymentStatus !== "UNPAID" &&
        Number.isNaN(
          new Date(initialPaymentDate).getTime()
        )
      ) {
        return sendJson(res, 400, {
          error:
            "Please select a valid payment date.",
        });
      }

      const isCustomPackage = packageId === CUSTOM_PACKAGE_ID;
      const selectedPackage = isCustomPackage ? null : await getPackageById(packageId);
      if (!isCustomPackage && !selectedPackage) return sendJson(res, 404, {error: "The selected package could not be found."});
      if (!isCustomPackage && !selectedPackage.is_active) return sendJson(res, 409, {error: "The selected package is currently disabled."});
      const packageError = validateBasePackage(body, selectedPackage);
      if (packageError) return sendJson(res, 400, {error: packageError});

      if (
        requestedAdditionalItems.length >
        10
      ) {
        return sendJson(res, 400, {
          error:
            "A booking can have up to 10 additional items.",
        });
      }

      const additionalItems = [];

      for (const requestedItem of
        requestedAdditionalItems) {
        const itemType = cleanText(
          requestedItem?.type
        ).toUpperCase();

        if (itemType === "PACKAGE") {
          const additionalPackageId =
            cleanText(
              requestedItem?.packageId
            );

          if (!additionalPackageId) {
            return sendJson(res, 400, {
              error:
                "Please choose every additional package.",
            });
          }

          const additionalPackage =
            await getPackageById(
              additionalPackageId
            );

          if (
            !additionalPackage ||
            !additionalPackage.is_active
          ) {
            return sendJson(res, 409, {
              error:
                "One of the additional packages is unavailable.",
            });
          }

          const additionalPackagePrice =
            roundCurrency(
              requestedItem?.price
            );

          if (
            !Number.isFinite(
              additionalPackagePrice
            ) ||
            additionalPackagePrice < 0 ||
            additionalPackagePrice > 1000000
          ) {
            return sendJson(res, 500, {
              error:
                "Enter a valid cost for every additional package.",
            });
          }

          additionalItems.push({
            type: "PACKAGE",
            packageId: additionalPackageId,
            name: additionalPackage.name,
            price:
              additionalPackagePrice,
            durationMinutes: Number(
              additionalPackage.duration_minutes ||
                40
            ),
          });

          continue;
        }

        if (itemType === "CUSTOM") {
          const itemName = cleanText(
            requestedItem?.name
          ).slice(0, 100);

          const itemPrice =
            roundCurrency(
              requestedItem?.price
            );

          if (
            !itemName ||
            !Number.isFinite(itemPrice) ||
            itemPrice <= 0 ||
            itemPrice > 1000000
          ) {
            return sendJson(res, 400, {
              error:
                "Enter a valid name and cost for every additional service.",
            });
          }

          additionalItems.push({
            type: "CUSTOM",
            name: itemName,
            price: itemPrice,
            durationMinutes: 0,
          });

          continue;
        }

        return sendJson(res, 400, {
          error:
            "An additional booking item is invalid.",
        });
      }

      let packageDetails;
      try { packageDetails = bookingPackageDetails(body, selectedPackage, additionalItems); }
      catch (error) { return sendJson(res, 400, {error: error.message}); }
      const packagePrice = roundCurrency(packageDetails.basePrice + additionalItems.reduce((total, item) => total + item.price, 0));
      const durationMinutes = packageDetails.durationMinutes;
      if (isCustomPackage && Number(shootTime.slice(0,2))*60 + Number(shootTime.slice(3,5)) + durationMinutes > 1440) return sendJson(res, 400, {error:"A custom session must end on its scheduled day."});

      if (
        !Number.isFinite(
          packagePrice
        ) ||
        packagePrice < 0
      ) {
        return sendJson(res, 500, {
          error:
            "The selected package has an invalid price.",
        });
      }

      let amountPaid =
        Number(
          body.amountPaid || 0
        );

      if (
        !Number.isFinite(
          amountPaid
        ) ||
        amountPaid < 0
      ) {
        return sendJson(res, 400, {
          error:
            "Amount paid must be 0 or higher.",
        });
      }

      if (
        paymentStatus === "UNPAID"
      ) {
        amountPaid = 0;
      }

      if (
        paymentStatus === "PAID"
      ) {
        amountPaid =
          packagePrice;
      }

      if (
        paymentStatus === "PARTIAL" &&
        (
          amountPaid <= 0 ||
          amountPaid >= packagePrice
        )
      ) {
        return sendJson(res, 400, {
          error:
            "For a partial payment, the amount paid must be greater than 0 and lower than the package price.",
        });
      }

      if (
        amountPaid >
        packagePrice
      ) {
        return sendJson(res, 400, {
          error:
            "Amount paid cannot be higher than the package price.",
        });
      }

      const remainingBalance =
        roundCurrency(
          Math.max(
            packagePrice -
              amountPaid,
            0
          )
        );

      const combinedPackageTitle = [
        packageDetails.name,
        ...additionalItems.map(
          (item) => item.name
        ),
      ].join(" + ");

      const additionalItemsNote =
        additionalItems.length > 0
          ? `Additional items: ${additionalItems
              .map(
                (item) =>
                  `${item.name} — ₱${item.price.toLocaleString(
                    "en-PH"
                  )}`
              )
              .join("; ")}`
          : "";

      const bookingNotes = [
        additionalItemsNote,
        notes,
      ]
        .filter(Boolean)
        .join("\n\n");

     const bookingReference =
  getBookingReference(
    shootDate,
    packageDetails.name
  );

      const manualBookingPayload = {
        booking_reference:
          bookingReference,

        client_name:
          clientName,

        email,

        phone,

        /*
         * Used when sending the booking
         * to Apps Script. These are removed
         * before the Supabase insert.
         */
        package_id:
          packageDetails.packageId,

        package_details: packageDetails,
        duration_minutes:
          durationMinutes,

        package_title:
          combinedPackageTitle,

        package_price:
          packagePrice,

        shoot_date:
          shootDate,

        shoot_time:
          shootTime,

        payment_status:
          paymentStatus,

        amount_paid:
          amountPaid,

        remaining_balance:
          remainingBalance,

        payment_provider:
          amountPaid > 0
            ? initialPaymentMethod
            : null,

        payment_reference:
          amountPaid > 0
            ? initialPaymentReference || null
            : null,

        payment_option:
          amountPaid > 0
            ? "MANUAL_ADMIN"
            : "PAY_IN_STUDIO",

        booking_status:
          "CONFIRMED",

        shoot_status:
          isHistoricalBooking
            ? "COMPLETED"
            : "SCHEDULED",

        shoot_completed_at:
          isHistoricalBooking
            ? getScheduledAt(
                shootDate,
                shootTime
              ).toISOString()
            : null,

        post_production_status:
          isHistoricalBooking
            ? historicalWorkflowStatus
            : "NOT_STARTED",

        delivered_at:
          isHistoricalBooking &&
          historicalWorkflowStatus ===
            "DELIVERED"
            ? new Date().toISOString()
            : null,

        notes: bookingNotes,
      };

      const {
        package_id,
        duration_minutes,
        ...databaseBookingPayload
      } = manualBookingPayload;

      const databasePayload = {
        ...databaseBookingPayload,
        ...(draftId ? { id: draftId } : {}),
        deposit_due: 0,
        confirmed_at:
          isHistoricalBooking
            ? null
            : new Date().toISOString(),
        calendar_event_id: null,
        calendar_status:
          isHistoricalBooking
            ? "NOT_REQUIRED"
            : "PENDING",
      };

      if ((draftId || isCustomPackage) && !isHistoricalBooking) {
        const booked = await getCrmBookedTimes(shootDate);
        const startMinutes = Number(shootTime.slice(0,2))*60 + Number(shootTime.slice(3,5));
        const conflict = booked.some(time => {
          const mins = Number(time.slice(0,2))*60 + Number(time.slice(3,5));
          return mins >= startMinutes && mins < startMinutes + durationMinutes + 20;
        });
        if (conflict) {
          return sendJson(res, 409, { error: "This session overlaps another booking. Choose another time or a shorter duration." });
        }
      }

      const created =
        await supabaseRequest(
          "manual_bookings",
          {
            method: "POST",
            body: JSON.stringify(
              databasePayload
            ),
          }
        );

      let createdBooking =
        created?.[0] || null;
      if (draftId && createdBooking) {
        try {
          await markDraftConverted(draftId, supabaseRequest);
        } catch (error) {
          // The stable booking ID prevents duplicate conversion even if cleanup fails.
          console.error("Draft conversion cleanup failed");
        }
      }

      let calendarResult = {
        eventId: "",
        notificationsSkipped:
          isHistoricalBooking,
      };

      let calendarWarning = "";

      if (
        createdBooking &&
        !isHistoricalBooking
      ) {
        try {
          calendarResult =
            await createManualCalendarBooking({
              ...manualBookingPayload,
              ...createdBooking,
            });

          const encodedCreatedId =
            encodeURIComponent(
              createdBooking.id
            );

          const calendarUpdated =
            await supabaseRequest(
              `manual_bookings?id=eq.${encodedCreatedId}`,
              {
                method: "PATCH",
                body: JSON.stringify({
                  calendar_event_id:
                    calendarResult.eventId,
                  calendar_status:
                    "CREATED",
                }),
              }
            );

          createdBooking =
            calendarUpdated?.[0] ||
            createdBooking;
        } catch (calendarError) {
          console.error(
            "Manual booking Calendar sync failed:",
            calendarError
          );

          calendarWarning =
            " Booking saved in Supabase, but Google Calendar still needs to sync.";
        }
      }

      if (createdBooking && amountPaid > 0) {
        await recordPaymentTransaction({
          booking: createdBooking,
          amount: amountPaid,
          paymentDate: initialPaymentDate,
          paymentMethod:
            initialPaymentMethod,
          paymentProvider:
            initialPaymentMethod,
          paymentReference:
            initialPaymentReference,
          source: "INITIAL_MANUAL_PAYMENT",
          notes:
            isHistoricalBooking
              ? "Payment recorded with a historical booking."
              : "Initial payment recorded when the manual booking was created.",
          idempotencyKey:
            `initial-manual:${createdBooking.id}`,
        });
      }

      return sendJson(
        res,
        201,
        {
          booking:
            createdBooking,

          calendarEventId:
            calendarResult.eventId ||
            "",

          historical:
            isHistoricalBooking,

          notificationsSent:
            !isHistoricalBooking && !calendarResult.notificationsSkipped,
          notificationWarnings:
            calendarResult.notificationWarnings || [],
          message:
            calendarWarning ||
            (calendarResult.notificationWarnings?.length
              ? `Booking saved successfully. ${calendarResult.notificationWarnings.join(" ")} Do not recreate the booking; review notifications separately.`
              : undefined),
        }
      );
    }

    /*
     * Record an additional payment against
     * an existing manual booking.
     */
    if (
      req.method === "PATCH"
    ) {
      const body =
        req.body || {};

      if (
        cleanText(body.action) ===
        "update_booking"
      ) {
        const bookingId =
          cleanText(body.id);

        if (!bookingId) {
          return sendJson(res, 400, {
            error:
              "Manual booking ID is required.",
          });
        }

        const manualBooking =
          await getManualBookingById(
            bookingId
          );

        if (!manualBooking) {
          return sendJson(res, 404, {
            error:
              "Manual booking not found.",
          });
        }

        const clientName =
          cleanText(body.clientName);

        const email =
          cleanText(body.email);

        const phone =
          cleanText(body.phone);

        const packageId =
          cleanText(body.packageId);

        const shootDate =
          cleanText(body.shootDate);

        const shootTime =
          cleanText(body.shootTime);

        const notes =
          cleanText(body.notes);

        const requestedAdditionalItems =
          Array.isArray(
            body.additionalItems
          )
            ? body.additionalItems
            : [];

        if (
          !clientName ||
          !packageId ||
          !shootDate ||
          !shootTime
        ) {
          return sendJson(res, 400, {
            error:
              "Client name, package, date, and time are required.",
          });
        }

        if (
          !/^\d{4}-\d{2}-\d{2}$/.test(
            shootDate
          )
        ) {
          return sendJson(res, 400, {
            error:
              "The selected shoot date is invalid.",
          });
        }

        if (
          !ALLOWED_BOOKING_TIMES.includes(
            shootTime
          )
        ) {
          return sendJson(res, 400, {
            error:
              "Please select a valid studio time between 9:00 AM and 5:00 PM.",
          });
        }

        const scheduledAt = getScheduledAt(shootDate, shootTime);
        if (!scheduledAt || scheduledAt.toISOString().slice(0, 10) !== shootDate) {
          return sendJson(res, 400, {
            error:
              "The selected shoot date is invalid.",
          });
        }

        if (
          requestedAdditionalItems.length >
          10
        ) {
          return sendJson(res, 400, {
            error:
              "A booking can have up to 10 additional items.",
          });
        }

        const isCustomPackage = packageId === CUSTOM_PACKAGE_ID;
        const selectedPackage = isCustomPackage ? null : await getPackageById(packageId);
        if (!isCustomPackage && !selectedPackage) return sendJson(res, 404, {error: "The selected package could not be found."});
        const packageError = validateBasePackage(body, selectedPackage);
        if (packageError) return sendJson(res, 400, {error: packageError});

        const additionalItems = [];

        for (const requestedItem of
          requestedAdditionalItems) {
          const itemType = cleanText(
            requestedItem?.type
          ).toUpperCase();

          if (itemType === "PACKAGE") {
            const additionalPackageId =
              cleanText(
                requestedItem?.packageId
              );

            const additionalPackage =
              additionalPackageId
                ? await getPackageById(
                    additionalPackageId
                  )
                : null;

            const itemPrice =
              roundCurrency(
                requestedItem?.price
              );

            if (
              !additionalPackage ||
              !Number.isFinite(
                itemPrice
              ) ||
              itemPrice < 0 ||
              itemPrice > 1000000
            ) {
              return sendJson(
                res,
                400,
                {
                  error:
                    "Choose a valid package and cost for every additional shoot.",
                }
              );
            }

            additionalItems.push({
              type: "PACKAGE",
              packageId: additionalPackageId,
              name:
                additionalPackage.name,
              price: itemPrice,
              durationMinutes: Number(
                additionalPackage.duration_minutes ||
                  40
              ),
            });

            continue;
          }

          if (itemType === "CUSTOM") {
            const itemName = cleanText(
              requestedItem?.name
            ).slice(0, 100);

            const itemPrice =
              roundCurrency(
                requestedItem?.price
              );

            if (
              !itemName ||
              !Number.isFinite(
                itemPrice
              ) ||
              itemPrice <= 0 ||
              itemPrice > 1000000
            ) {
              return sendJson(
                res,
                400,
                {
                  error:
                    "Enter a valid name and cost for every additional service.",
                }
              );
            }

            additionalItems.push({
              type: "CUSTOM",
              name: itemName,
              price: itemPrice,
              durationMinutes: 0,
            });

            continue;
          }

          return sendJson(res, 400, {
            error:
              "An additional booking item is invalid.",
          });
        }

        let packageDetails;
        try { packageDetails = bookingPackageDetails(body, selectedPackage, additionalItems); }
        catch (error) { return sendJson(res, 400, {error: error.message}); }
        const packagePrice = roundCurrency(packageDetails.basePrice + additionalItems.reduce((total, item) => total + item.price, 0));
        const durationMinutes = packageDetails.durationMinutes;
        if (isCustomPackage && Number(shootTime.slice(0,2))*60 + Number(shootTime.slice(3,5)) + durationMinutes > 1440) return sendJson(res, 400, {error:"A custom session must end on its scheduled day."});

        const amountPaid =
          roundCurrency(
            manualBooking.amount_paid
          );

        if (packagePrice < amountPaid) {
          return sendJson(res, 400, {
            error:
              `The booking total cannot be lower than the ₱${amountPaid.toLocaleString(
                "en-PH"
              )} already paid. Record a refund separately first.`,
          });
        }

        const remainingBalance =
          roundCurrency(
            packagePrice - amountPaid
          );

        const paymentStatus =
          amountPaid <= 0
            ? "UNPAID"
            : remainingBalance <= 0
              ? "PAID"
              : "PARTIAL";

        const combinedPackageTitle = [
          packageDetails.name,
          ...additionalItems.map(
            (item) => item.name
          ),
        ].join(" + ");

        const additionalItemsNote =
          additionalItems.length > 0
            ? `Additional items: ${additionalItems
                .map(
                  (item) =>
                    `${item.name} — ₱${item.price.toLocaleString(
                      "en-PH"
                    )}`
                )
                .join("; ")}`
            : "";

        const bookingNotes = [
          additionalItemsNote,
          notes,
        ]
          .filter(Boolean)
          .join("\n\n");

        const updatePayload = {
          client_name: clientName,
          email,
          phone,
          package_title:
            combinedPackageTitle,
          package_price: packagePrice,
          package_details: packageDetails,
          shoot_date: shootDate,
          shoot_time: shootTime,
          payment_status:
            paymentStatus,
          remaining_balance:
            remainingBalance,
          notes: bookingNotes,
        };

        const calendarEventId = cleanText(manualBooking.calendar_event_id);
        const calendarStatus = cleanText(manualBooking.calendar_status).toUpperCase();
        const bookingStatus = cleanText(manualBooking.booking_status).toUpperCase();
        const linkedCalendar = Boolean(calendarEventId) &&
          !["CANCELLED","CANCELED","DECLINED","EXPIRED","REJECTED","VOID"].includes(bookingStatus);
        const calendarExpected = ["CONFIRMED","PAID / CONFIRMED","MANUAL / CONFIRMED"].includes(bookingStatus) &&
          calendarStatus !== "NOT_REQUIRED";
        if (!linkedCalendar && calendarExpected) {
          return sendJson(res, 409, {error:"This confirmed booking has no linked Google Calendar event. Repair its Calendar link before editing; no booking changes were saved."});
        }
        const calendarPayload = {
          ...manualBooking,
          ...updatePayload,
          duration_minutes: durationMinutes,
        };
        if (linkedCalendar) {
          try {
            await validateCalendarBookingUpdate(calendarPayload);
          } catch (error) {
            return sendJson(res, 409, {error:`Google Calendar could not validate this change: ${error.message}. No booking changes were saved.`});
          }
          updatePayload.calendar_status = "PENDING";
        }

        const encodedBookingId =
          encodeURIComponent(
            bookingId
          );

        const updated =
          await supabaseRequest(
            `manual_bookings?id=eq.${encodedBookingId}`,
            {
              method: "PATCH",
              body: JSON.stringify(
                updatePayload
              ),
            }
          );

        if (!updated?.length) {
          return sendJson(res, 404, {
            error:
              "The booking could not be updated.",
          });
        }

        let savedBooking = updated[0];
        if (!linkedCalendar) {
          return sendJson(res, 200, {
            success: true, booking: savedBooking, internalOnly: true,
            notificationsSent: false, googleSynced: false,
            message: "Booking updated in Supabase. No linked Calendar event needs updating. No client email or SMS was sent.",
          });
        }

        try {
          const calendarResult = await updateCalendarBooking(calendarPayload);
          if (calendarResult.eventId !== calendarEventId || calendarResult.updated !== true) {
            throw new Error("Calendar did not verify the existing event update.");
          }
          const synced = await supabaseRequest(
            `manual_bookings?id=eq.${encodedBookingId}&calendar_event_id=eq.${encodeURIComponent(calendarEventId)}`,
            {method:"PATCH", body:JSON.stringify({calendar_status:"SYNCED"})}
          );
          if (!synced?.length) throw new Error("Could not record the Calendar sync result.");
          savedBooking = synced[0];
          return sendJson(res,200,{
            success:true, booking:savedBooking, notificationsSent:false, googleSynced:true,
            message:"Booking updated in Supabase and Google Calendar. No client email or SMS was sent.",
          });
        } catch (error) {
          console.error("Booking edit Calendar sync failed:", error.message);
          return sendJson(res,200,{
            success:true, booking:savedBooking, notificationsSent:false, googleSynced:false,
            message:`Booking saved in Supabase, but Calendar sync is pending: ${error.message}. Check the Calendar and retry Edit Booking before relying on the new slot. No client email or SMS was sent.`,
          });
        }
      }

      const bookingId =
        cleanText(
          body.id
        );

      const paymentMethod =
        cleanText(
          body.paymentMethod ||
            "CASH"
        ).toUpperCase();

      const paymentReference =
        cleanText(
          body.paymentReference
        );

      const paymentNotes =
        cleanText(
          body.paymentNotes
        );

      const paymentDate =
        cleanText(
          body.paymentDate
        ) ||
        new Date().toISOString();

      const amountReceived =
        roundCurrency(
          body.amountReceived
        );

      if (!bookingId) {
        return sendJson(
          res,
          400,
          {
            error:
              "Manual booking ID is required.",
          }
        );
      }

      if (
        !Number.isFinite(
          amountReceived
        ) ||
        amountReceived <= 0
      ) {
        return sendJson(
          res,
          400,
          {
            error:
              "Enter a payment amount greater than ₱0.",
          }
        );
      }

      if (
        !ALLOWED_PAYMENT_METHODS.includes(
          paymentMethod
        )
      ) {
        return sendJson(
          res,
          400,
          {
            error:
              "Please select a valid payment method.",
          }
        );
      }

      const manualBooking =
        await getManualBookingById(
          bookingId
        );

      if (!manualBooking) {
        return sendJson(
          res,
          404,
          {
            error:
              "Manual booking not found.",
          }
        );
      }

      const packagePrice =
        roundCurrency(
          manualBooking.package_price
        );

      const previousAmountPaid =
        roundCurrency(
          manualBooking.amount_paid
        );

      const previousBalance =
        roundCurrency(
          manualBooking.remaining_balance
        );

      if (
        previousBalance <= 0 ||
        manualBooking.payment_status ===
          "PAID"
      ) {
        return sendJson(
          res,
          409,
          {
            error:
              "This booking is already fully paid.",
          }
        );
      }

      if (
        amountReceived >
        previousBalance
      ) {
        return sendJson(
          res,
          400,
          {
            error:
              `Payment cannot be higher than the remaining balance of ₱${previousBalance.toLocaleString(
                "en-PH"
              )}.`,
          }
        );
      }

      const newAmountPaid =
        roundCurrency(
          previousAmountPaid +
            amountReceived
        );

      const newRemainingBalance =
        roundCurrency(
          Math.max(
            packagePrice -
              newAmountPaid,
            0
          )
        );

      const newPaymentStatus =
        newRemainingBalance <= 0
          ? "PAID"
          : "PARTIAL";

      const encodedBookingId =
        encodeURIComponent(
          bookingId
        );

      /*
       * Update Supabase first.
       */
      const updated =
        await supabaseRequest(
          `manual_bookings?id=eq.${encodedBookingId}`,
          {
            method:
              "PATCH",

            body:
              JSON.stringify({
                payment_status:
                  newPaymentStatus,

                amount_paid:
                  newAmountPaid,

                remaining_balance:
                  newRemainingBalance,

                payment_provider:
                  paymentMethod,

                payment_reference:
                  paymentReference || null,
              }),
          }
        );

      if (
        !updated?.length
      ) {
        return sendJson(
          res,
          404,
          {
            error:
              "The booking could not be updated.",
          }
        );
      }

      // Payment collection is internal: persist the revenue entry without Google or client messages.
      await recordPaymentTransaction({
        booking: {
          ...manualBooking,
          ...updated[0],
        },
        amount: amountReceived,
        paymentDate,
        paymentMethod,
        paymentProvider: paymentMethod,
        paymentReference,
        source: "MANUAL_PAYMENT",
        notes: paymentNotes,
      });

      return sendJson(
        res,
        200,
        {
          success:
            true,

          booking:
            updated[0],

          payment: {
            amountReceived,

            paymentMethod,

            paymentReference,

            paymentDate,

            paymentNotes,
          },

          sheetUpdated: false,
          internalOnly: true,
          notificationsSent: false,

          message:
            newPaymentStatus ===
            "PAID"
              ? "Payment recorded. This booking is now fully paid."
              : "Partial payment recorded successfully.",
        }
      );
    }

    /*
     * Delete a manual booking.
     */
    if (
      req.method === "DELETE"
    ) {
      const bookingId =
        cleanText(
          req.body?.id
        );

      if (!bookingId) {
        return sendJson(
          res,
          400,
          {
            error:
              "Manual booking ID is required.",
          }
        );
      }

      const manualBooking =
        await getManualBookingById(
          bookingId
        );

      if (!manualBooking) {
        return sendJson(
          res,
          404,
          {
            error:
              "Manual booking not found.",
          }
        );
      }

      /*
       * Delete only the linked Google Calendar
       * event. Supabase is the booking record.
       */
      const externalDeleteResult =
        cleanText(
          manualBooking.calendar_status
        ).toUpperCase() ===
        "NOT_REQUIRED"
          ? {
              calendarDeleted: false,
            }
          : await deleteCalendarBooking(
              manualBooking
            );

      /*
       * Then remove the Supabase record.
       */
      const encodedBookingId =
        encodeURIComponent(
          bookingId
        );

      const deleted =
        await supabaseRequest(
          `manual_bookings?id=eq.${encodedBookingId}`,
          {
            method:
              "DELETE",
          }
        );

      if (
        !deleted?.length
      ) {
        return sendJson(
          res,
          404,
          {
            error:
              "The Google Calendar event was removed, but the Supabase booking record could not be found.",
          }
        );
      }

      return sendJson(
        res,
        200,
        {
          success:
            true,

          booking:
            deleted[0],

          calendarDeleted:
            Boolean(
              externalDeleteResult.calendarDeleted
            ),

          message:
            "Booking deleted from Supabase and Google Calendar.",
        }
      );
    }

    return sendJson(
      res,
      405,
      {
        error:
          "Method not allowed.",
      }
    );
  } catch (error) {
    console.error(
      "Admin manual booking API error:",
      error
    );

    return sendJson(
      res,
      500,
      {
        error:
          error.message ||
          "Something went wrong.",
      }
    );
  }
}

