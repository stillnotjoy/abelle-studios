/* global process */

const GOOGLE_APPS_SCRIPT_URL =
  process.env.GOOGLE_APPS_SCRIPT_URL;

const GOOGLE_APPS_SCRIPT_SECRET =
  process.env.GOOGLE_APPS_SCRIPT_SECRET;

const APPS_SCRIPT_REQUEST_HEADERS = {
  Accept: "application/json,text/plain,*/*",
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140 Safari/537.36",
};

function cleanText(value) {
  return String(value || "").trim();
}

function requireGoogleBridge() {
  if (
    !GOOGLE_APPS_SCRIPT_URL ||
    !GOOGLE_APPS_SCRIPT_SECRET
  ) {
    throw new Error(
      "Google Calendar bridge is not configured."
    );
  }
}

async function callCalendarBridge(
  action,
  payload = {}
) {
  requireGoogleBridge();

  const response = await fetch(
    GOOGLE_APPS_SCRIPT_URL,
    {
      method: "POST",
      headers: {
        ...APPS_SCRIPT_REQUEST_HEADERS,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        secret:
          GOOGLE_APPS_SCRIPT_SECRET,
        action: "supabase_booking",
        operation: action,
        ...payload,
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
      `Apps Script ${action} returned non-JSON:`,
      responseText.slice(0, 500)
    );

    throw new Error(
      "Google Calendar returned an unreadable response."
    );
  }

  if (!response.ok || !data?.ok) {
    console.error(
      `Apps Script ${action} failed:`,
      data
    );

    throw new Error(
      cleanText(data?.error) ||
        "Google Calendar could not be updated."
    );
  }

  return data;
}

function getCommonBookingPayload(
  booking
) {
  return {
    bookingReference:
      cleanText(
        booking.booking_reference ||
          booking.bookingReference
      ),

    calendarEventId:
      cleanText(
        booking.calendar_event_id ||
          booking.calendarEventId
      ),

    name:
      cleanText(
        booking.client_name ||
          booking.name
      ),

    email:
      cleanText(booking.email),

    phone:
      cleanText(booking.phone),

    packageTitle:
      cleanText(
        booking.package_title ||
          booking.packageTitle
      ),

    packagePrice:
      Number(
        booking.package_price ??
          booking.packagePrice ??
          0
      ),

    durationMinutes:
      Number(
        booking.duration_minutes ??
          booking.package_details?.durationMinutes ??
          booking.durationMinutes ??
          40
      ),

    date:
      cleanText(
        booking.shoot_date ||
          booking.date
      ),

    time:
      cleanText(
        booking.shoot_time ||
          booking.time
      ),

    paymentStatus:
      cleanText(
        booking.payment_status ||
          booking.paymentStatus
      ),

    amountPaid:
      Number(
        booking.amount_paid ??
          booking.amountPaid ??
          0
      ),

    remainingBalance:
      Number(
        booking.remaining_balance ??
          booking.remainingBalance ??
          0
      ),

    depositDue:
      Number(
        booking.deposit_due ??
          booking.depositDue ??
          0
      ),

    notes:
      cleanText(booking.notes),

    paymentMethod:
      cleanText(
        booking.payment_provider ||
          booking.paymentMethod
      ),

    paymentOption: cleanText(booking.payment_option || booking.paymentOption),
    holdExpiresAt: cleanText(booking.calendar_hold_expires_at || booking.holdExpiresAt),

    paymentReference:
      cleanText(
        booking.payment_reference ||
          booking.paymentReference
      ),
  };
}

function requireEventResult(data) {
  const eventId = cleanText(
    data?.eventId ||
      data?.calendarEventId
  );

  if (!eventId) {
    throw new Error(
      "Google Calendar did not return an event ID."
    );
  }

  return {
    ...data,
    eventId,
  };
}

export async function createManualCalendarBooking(
  booking
) {
  return requireEventResult(
    await callCalendarBridge(
      "calendar_create_manual_booking",
      getCommonBookingPayload(booking)
    )
  );
}

export async function sendDirectBookingNotification(booking) {
  return callCalendarBridge("notify_direct_booking", getCommonBookingPayload(booking));
}

export async function sendPendingBookingNotification(
  booking
) {
  return callCalendarBridge(
    "notify_pending_booking",
    getCommonBookingPayload(booking)
  );
}

export async function createPendingCalendarHold(
  booking
) {
  const data =
    requireEventResult(
      await callCalendarBridge(
        "calendar_create_pending_hold",
        getCommonBookingPayload(booking)
      )
    );

  return {
    ...data,
    holdExpiresAt:
      cleanText(
        data.holdExpiresAt
      ) || null,
  };
}

export async function confirmPendingCalendarBooking(
  booking
) {
  return requireEventResult(
    await callCalendarBridge(
      "calendar_confirm_pending_booking",
      getCommonBookingPayload(booking)
    )
  );
}

export async function createPaidCalendarBooking(
  booking
) {
  return requireEventResult(
    await callCalendarBridge(
      "calendar_create_paid_booking",
      getCommonBookingPayload(booking)
    )
  );
}

export async function deleteCalendarBooking(
  booking
) {
  const data =
    await callCalendarBridge(
      "calendar_delete_booking",
      {
        bookingReference:
          cleanText(
            booking.booking_reference ||
              booking.bookingReference
          ),

        calendarEventId:
          cleanText(
            booking.calendar_event_id ||
              booking.calendarEventId
          ),

        date:
          cleanText(
            booking.shoot_date ||
              booking.date
          ),

        time:
          cleanText(
            booking.shoot_time ||
              booking.time
          ),
      }
    );

  return {
    ...data,
    calendarDeleted:
      Boolean(
        data.calendarDeleted
      ),
  };
}

export async function validateCalendarBookingUpdate(booking) {
  return requireEventResult(await callCalendarBridge(
    "calendar_validate_booking_update",
    getCommonBookingPayload(booking)
  ));
}

export async function updateCalendarBooking(booking) {
  return requireEventResult(await callCalendarBridge(
    "calendar_update_booking",
    getCommonBookingPayload(booking)
  ));
}

