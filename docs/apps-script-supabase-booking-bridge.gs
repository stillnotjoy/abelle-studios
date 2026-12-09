// ABELLE STUDIOS — SUPABASE BOOKING BRIDGE
//
// Add this as a NEW .gs file in the hello@abellestudios.xyz Apps Script project.
//
// Then add ONE route inside your existing doPost(e), after the secret check:
//
// if (payload.action === "supabase_booking") {
//   return jsonResponse(handleSupabaseBooking_(payload));
// }
//
// This file intentionally does NOT use SpreadsheetApp.
// Supabase is the source of truth. Google Calendar is only the scheduling surface.

function handleSupabaseBooking_(p) {
  var operation = String(p.operation || "").trim();

  if (!operation) {
    throw new Error("Missing Supabase booking operation.");
  }

  if (operation === "notify_pending_booking") {
    return supabaseBookingNotifyPending_(p);
  }

  if (operation === "calendar_create_manual_booking") {
    return supabaseBookingCreateManual_(p);
  }

  if (operation === "calendar_confirm_pending_booking") {
    return supabaseBookingConfirmPending_(p);
  }

  if (operation === "calendar_create_paid_booking") {
    return supabaseBookingCreatePaid_(p);
  }

  if (operation === "calendar_delete_booking") {
    return supabaseBookingDelete_(p);
  }

  if (operation === "send_customer_sms") {
    return supabaseBookingSendCustomerSms_(p);
  }

  throw new Error(
    "Unknown Supabase booking operation: " + operation
  );
}

function supabaseBookingCalendar_() {
  var calendar =
    CalendarApp.getCalendarById(CALENDAR_ID);

  if (!calendar) {
    throw new Error(
      "Abelle Studios calendar could not be found. Check CALENDAR_ID and calendar access."
    );
  }

  return calendar;
}

function supabaseBookingText_(value) {
  return String(value || "").trim();
}

function supabaseBookingNumber_(value) {
  var number = Number(value || 0);
  return isFinite(number) ? number : 0;
}

function supabaseBookingStart_(p) {
  var date =
    supabaseBookingText_(p.date);

  var time =
    supabaseBookingText_(p.time);

  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !/^\d{2}:\d{2}$/.test(time)
  ) {
    throw new Error(
      "A valid booking date and time are required."
    );
  }

  var start =
    new Date(
      date + "T" + time + ":00+08:00"
    );

  if (isNaN(start.getTime())) {
    throw new Error(
      "The booking date or time is invalid."
    );
  }

  return start;
}

function supabaseBookingDuration_(p) {
  var duration =
    Math.round(
      supabaseBookingNumber_(
        p.durationMinutes
      )
    );

  if (
    !duration ||
    duration < 1 ||
    duration > 720
  ) {
    return 40;
  }

  return duration;
}

function supabaseBookingEnd_(p, start) {
  return new Date(
    start.getTime() +
      supabaseBookingDuration_(p) *
        60 *
        1000
  );
}

function supabaseBookingReference_(p) {
  var reference =
    supabaseBookingText_(
      p.bookingReference
    );

  if (!reference) {
    throw new Error(
      "Booking reference is required."
    );
  }

  return reference;
}

function supabaseBookingFindEvent_(
  calendar,
  p
) {
  var eventId =
    supabaseBookingText_(
      p.calendarEventId
    );

  if (eventId) {
    try {
      var byId =
        calendar.getEventById(
          eventId
        );

      if (byId) {
        return byId;
      }
    } catch (ignoredIdError) {
      // Fall through to reference lookup.
    }
  }

  var reference =
    supabaseBookingReference_(p);

  var start =
    supabaseBookingStart_(p);

  var dayStart =
    new Date(
      start.getFullYear(),
      start.getMonth(),
      start.getDate(),
      0,
      0,
      0,
      0
    );

  var dayEnd =
    new Date(
      start.getFullYear(),
      start.getMonth(),
      start.getDate() + 1,
      0,
      0,
      0,
      0
    );

  var events =
    calendar.getEvents(
      dayStart,
      dayEnd
    );

  for (
    var i = 0;
    i < events.length;
    i++
  ) {
    var event = events[i];

    var haystack =
      String(
        event.getTitle() || ""
      ) +
      "\n" +
      String(
        event.getDescription() || ""
      );

    if (
      haystack.indexOf(
        reference
      ) >= 0
    ) {
      return event;
    }
  }

  return null;
}

function supabaseBookingAssertAvailable_(
  calendar,
  p,
  ignoreEvent
) {
  var start =
    supabaseBookingStart_(p);

  var end =
    supabaseBookingEnd_(
      p,
      start
    );

  var dayStart =
    new Date(
      start.getFullYear(),
      start.getMonth(),
      start.getDate(),
      0,
      0,
      0,
      0
    );

  var dayEnd =
    new Date(
      start.getFullYear(),
      start.getMonth(),
      start.getDate() + 1,
      0,
      0,
      0,
      0
    );

  var ignoreId =
    ignoreEvent
      ? String(
          ignoreEvent.getId()
        )
      : "";

  var events =
    calendar.getEvents(
      dayStart,
      dayEnd
    );

  for (
    var i = 0;
    i < events.length;
    i++
  ) {
    var event = events[i];

    if (
      ignoreId &&
      String(event.getId()) ===
        ignoreId
    ) {
      continue;
    }

    if (
      event.getStartTime() <
        end &&
      event.getEndTime() >
        start
    ) {
      throw new Error(
        "That studio time is already occupied in Google Calendar."
      );
    }
  }

  return {
    start: start,
    end: end,
  };
}

function supabaseBookingAddress_() {
  if (
    typeof STUDIO_ADDRESS !==
      "undefined" &&
    STUDIO_ADDRESS
  ) {
    return STUDIO_ADDRESS;
  }

  return "Room 208, 2nd Floor, E.I. Building, Tradetown Funda-Dalipe, San Jose, Antique";
}

function supabaseBookingConfirmedTitle_(p) {
  return (
    supabaseBookingReference_(p) +
    " - CONFIRMED - " +
    supabaseBookingText_(
      p.packageTitle
    ) +
    " - " +
    supabaseBookingText_(p.name)
  );
}

function supabaseBookingDescription_(p) {
  return [
    "Abelle Studios Booking",
    "",
    "Booking Reference: " +
      supabaseBookingReference_(p),
    "",
    "Client: " +
      supabaseBookingText_(p.name),
    "Email: " +
      supabaseBookingText_(p.email),
    "Phone: " +
      supabaseBookingText_(p.phone),
    "",
    "Package: " +
      supabaseBookingText_(
        p.packageTitle
      ),
    "Date: " +
      supabaseBookingText_(p.date),
    "Time: " +
      supabaseBookingText_(p.time),
    "",
    "Package Price: PHP " +
      supabaseBookingNumber_(
        p.packagePrice
      ),
    "Amount Paid: PHP " +
      supabaseBookingNumber_(
        p.amountPaid
      ),
    "Remaining Balance: PHP " +
      supabaseBookingNumber_(
        p.remainingBalance
      ),
    "",
    "Notes:",
    supabaseBookingText_(p.notes) ||
      "None",
  ].join("\n");
}

function supabaseBookingUpsertEvent_(p) {
  var calendar =
    supabaseBookingCalendar_();

  var existing =
    supabaseBookingFindEvent_(
      calendar,
      p
    );

  var slot =
    supabaseBookingAssertAvailable_(
      calendar,
      p,
      existing
    );

  var title =
    supabaseBookingConfirmedTitle_(
      p
    );

  var description =
    supabaseBookingDescription_(
      p
    );

  var reused = false;
  var event;

  if (existing) {
    event = existing;
    reused = true;

    event.setTitle(title);
    event.setDescription(
      description
    );
    event.setLocation(
      supabaseBookingAddress_()
    );
    event.setTime(
      slot.start,
      slot.end
    );
  } else {
    event =
      calendar.createEvent(
        title,
        slot.start,
        slot.end,
        {
          description:
            description,
          location:
            supabaseBookingAddress_(),
        }
      );
  }

  return {
    event: event,
    start: slot.start,
    end: slot.end,
    reused: reused,
  };
}

function supabaseBookingFormatMoney_(
  amount
) {
  return (
    "₱" +
    Number(amount || 0)
      .toLocaleString(
        "en-PH",
        {
          minimumFractionDigits: 0,
          maximumFractionDigits: 2,
        }
      )
  );
}

function supabaseBookingClientEmail_(
  p,
  subject,
  heading,
  extraLines
) {
  var email =
    supabaseBookingText_(
      p.email
    );

  if (!email) {
    return false;
  }

  var fromEmail =
    "hello@abellestudios.xyz";

  var lines = [
    "Hi " +
      (
        supabaseBookingText_(
          p.name
        ) ||
        "there"
      ) +
      ",",
    "",
    heading,
    "",
    "Booking Reference: " +
      supabaseBookingReference_(p),
    "Package: " +
      supabaseBookingText_(
        p.packageTitle
      ),
    "Date: " +
      supabaseBookingText_(p.date),
    "Time: " +
      supabaseBookingText_(p.time),
    "",
  ];

  (extraLines || []).forEach(
    function(line) {
      lines.push(line);
    }
  );

  lines.push(
    "",
    "Studio:",
    supabaseBookingAddress_(),
    "",
    "Thank you,",
    "Abelle Studios"
  );

  var plainBody =
    lines.join("\n");

  var htmlBody =
    "<div style=\"font-family:Arial,sans-serif;line-height:1.6;color:#181818;max-width:620px\">" +
    "<p>Hi " +
    supabaseBookingText_(
      p.name
    ) +
    ",</p>" +
    "<p><strong>" +
    heading +
    "</strong></p>" +
    "<p><strong>Booking Reference:</strong> " +
    supabaseBookingReference_(p) +
    "<br><strong>Package:</strong> " +
    supabaseBookingText_(
      p.packageTitle
    ) +
    "<br><strong>Date:</strong> " +
    supabaseBookingText_(p.date) +
    "<br><strong>Time:</strong> " +
    supabaseBookingText_(p.time) +
    "</p>" +
    (extraLines || [])
      .map(
        function(line) {
          return (
            "<p>" +
            String(line) +
            "</p>"
          );
        }
      )
      .join("") +
    "<p><strong>Studio:</strong><br>" +
    supabaseBookingAddress_() +
    "</p>" +
    "<p>Thank you,<br>Abelle Studios</p>" +
    "</div>";

  GmailApp.sendEmail(
    email,
    subject,
    plainBody,
    {
      replyTo:
        fromEmail,
      name:
        "Abelle Studios",
      htmlBody:
        htmlBody,
    }
  );

  return true;
}

function supabaseBookingStaffEmail_(
  p,
  subject,
  message
) {
  if (
    typeof NOTIFICATION_EMAIL ===
      "undefined" ||
    !NOTIFICATION_EMAIL
  ) {
    return false;
  }

  GmailApp.sendEmail(
    NOTIFICATION_EMAIL,
    subject,
    message,
    {
      replyTo:
        "hello@abellestudios.xyz",
      name:
        "Abelle Studios",
    }
  );

  return true;
}

function supabaseBookingSendCustomerSms_(p) {
  var phone =
    supabaseBookingText_(
      p.phone
    );

  var message =
    supabaseBookingText_(
      p.message
    );

  if (!phone) {
    throw new Error(
      "A customer mobile number is required."
    );
  }

  if (!message) {
    throw new Error(
      "A text message is required."
    );
  }

  if (
    typeof sendPhilSms !==
      "function"
  ) {
    throw new Error(
      "PhilSMS helper is not installed."
    );
  }

  var providerResult =
    sendPhilSms(
      phone,
      message
    );

  return {
    ok: true,
    smsSent: true,
    providerMessageId:
      providerResult &&
      (
        providerResult.id ||
        providerResult.uid ||
        providerResult.messageId
      )
        ? String(
            providerResult.id ||
            providerResult.uid ||
            providerResult.messageId
          )
        : "",
  };
}

function supabaseBookingSms_(
  p,
  message
) {
  if (
    typeof sendPhilSms !==
    "function"
  ) {
    throw new Error(
      "PhilSMS helper is not installed."
    );
  }

  var phone =
    supabaseBookingText_(
      p.phone
    );

  if (!phone) {
    return false;
  }

  sendPhilSms(
    phone,
    message
  );

  return true;
}

function supabaseBookingSendConfirmedNotifications_(
  p
) {
  var warnings = [];
  var emailSent = false;
  var smsSent = false;
  var staffEmailSent = false;

  try {
    var paymentLines = [
      "Amount paid: " +
        supabaseBookingFormatMoney_(
          p.amountPaid
        ),
      "Remaining balance: " +
        supabaseBookingFormatMoney_(
          p.remainingBalance
        ),
    ];

    emailSent =
      supabaseBookingClientEmail_(
        p,
        "Your Abelle Studios booking is confirmed - " +
          supabaseBookingReference_(p),
        "Your studio booking is confirmed.",
        paymentLines
      );
  } catch (emailError) {
    warnings.push(
      "Client email could not be sent: " +
        emailError.message
    );
  }

  try {
    var firstName =
      supabaseBookingText_(p.name)
        .split(/\s+/)[0] ||
      "there";

    smsSent =
      supabaseBookingSms_(
        p,
        "Abelle Studios: Hi " +
          firstName +
          ", your booking is confirmed for " +
          supabaseBookingText_(
            p.date
          ) +
          " at " +
          supabaseBookingText_(
            p.time
          ) +
          ". Ref: " +
          supabaseBookingReference_(
            p
          ) +
          "."
      );
  } catch (smsError) {
    warnings.push(
      "SMS could not be sent: " +
        smsError.message
    );
  }

  try {
    staffEmailSent =
      supabaseBookingStaffEmail_(
        p,
        "Abelle booking confirmed - " +
          supabaseBookingReference_(p),
        [
          "Booking confirmed.",
          "",
          "Reference: " +
            supabaseBookingReference_(p),
          "Client: " +
            supabaseBookingText_(
              p.name
            ),
          "Package: " +
            supabaseBookingText_(
              p.packageTitle
            ),
          "Date: " +
            supabaseBookingText_(
              p.date
            ),
          "Time: " +
            supabaseBookingText_(
              p.time
            ),
        ].join("\n")
      );
  } catch (staffError) {
    warnings.push(
      "Staff email could not be sent: " +
        staffError.message
    );
  }

  return {
    emailSent:
      emailSent,
    smsSent:
      smsSent,
    staffEmailSent:
      staffEmailSent,
    notificationWarnings:
      warnings,
  };
}

function supabaseBookingNotifyPending_(
  p
) {
  var warnings = [];
  var emailSent = false;
  var staffEmailSent = false;

  var depositDue =
    supabaseBookingNumber_(
      p.depositDue
    );

  var remaining =
    supabaseBookingNumber_(
      p.remainingBalance
    );

  try {
    var clientLines = [];

    if (depositDue > 0) {
      clientLines.push(
        "Required deposit to confirm: " +
          supabaseBookingFormatMoney_(
            depositDue
          )
      );

      if (
        typeof GCASH_ACCOUNT_NAME !==
          "undefined" &&
        GCASH_ACCOUNT_NAME
      ) {
        clientLines.push(
          "GCash account: " +
            GCASH_ACCOUNT_NAME
        );
      }

      if (
        typeof GCASH_ACCOUNT_NUMBER !==
          "undefined" &&
        GCASH_ACCOUNT_NUMBER
      ) {
        clientLines.push(
          "GCash number: " +
            GCASH_ACCOUNT_NUMBER
        );
      }

      clientLines.push(
        "Remaining balance after deposit: " +
          supabaseBookingFormatMoney_(
            remaining
          )
      );

      if (
        typeof MESSENGER_PROOF_LINK !==
          "undefined" &&
        MESSENGER_PROOF_LINK
      ) {
        clientLines.push(
          "After payment, send your proof here: " +
            MESSENGER_PROOF_LINK
        );
      }
    } else {
      clientLines.push(
        "No deposit is required for this package. Our team will confirm the booking."
      );
    }

    emailSent =
      supabaseBookingClientEmail_(
        p,
        "We received your Abelle Studios booking - " +
          supabaseBookingReference_(p),
        "We received your booking request.",
        clientLines
      );
  } catch (emailError) {
    warnings.push(
      "Client email could not be sent: " +
        emailError.message
    );
  }

  try {
    staffEmailSent =
      supabaseBookingStaffEmail_(
        p,
        "New Abelle booking request - " +
          supabaseBookingReference_(p),
        [
          "New pending website booking.",
          "",
          "Reference: " +
            supabaseBookingReference_(p),
          "Client: " +
            supabaseBookingText_(
              p.name
            ),
          "Package: " +
            supabaseBookingText_(
              p.packageTitle
            ),
          "Date: " +
            supabaseBookingText_(
              p.date
            ),
          "Time: " +
            supabaseBookingText_(
              p.time
            ),
          "Deposit due: " +
            supabaseBookingFormatMoney_(
              depositDue
            ),
        ].join("\n")
      );
  } catch (staffError) {
    warnings.push(
      "Staff email could not be sent: " +
        staffError.message
    );
  }

  return {
    ok: true,
    emailSent:
      emailSent,
    staffEmailSent:
      staffEmailSent,
    notificationWarnings:
      warnings,
  };
}

function supabaseBookingCreateManual_(
  p
) {
  var result =
    supabaseBookingUpsertEvent_(p);

  var notifications =
    supabaseBookingSendConfirmedNotifications_(
      p
    );

  return {
    ok: true,
    eventId:
      result.event.getId(),
    reused:
      result.reused,
    emailSent:
      notifications.emailSent,
    smsSent:
      notifications.smsSent,
    staffEmailSent:
      notifications.staffEmailSent,
    notificationWarnings:
      notifications.notificationWarnings,
  };
}

function supabaseBookingConfirmPending_(
  p
) {
  var result =
    supabaseBookingUpsertEvent_(p);

  var notifications =
    supabaseBookingSendConfirmedNotifications_(
      p
    );

  return {
    ok: true,
    eventId:
      result.event.getId(),
    reused:
      result.reused,
    emailSent:
      notifications.emailSent,
    smsSent:
      notifications.smsSent,
    staffEmailSent:
      notifications.staffEmailSent,
    notificationWarnings:
      notifications.notificationWarnings,
  };
}

function supabaseBookingCreatePaid_(
  p
) {
  var result =
    supabaseBookingUpsertEvent_(p);

  var notifications =
    supabaseBookingSendConfirmedNotifications_(
      p
    );

  return {
    ok: true,
    eventId:
      result.event.getId(),
    reused:
      result.reused,
    emailSent:
      notifications.emailSent,
    smsSent:
      notifications.smsSent,
    staffEmailSent:
      notifications.staffEmailSent,
    notificationWarnings:
      notifications.notificationWarnings,
  };
}

function supabaseBookingDelete_(p) {
  var calendar =
    supabaseBookingCalendar_();

  var event =
    supabaseBookingFindEvent_(
      calendar,
      p
    );

  if (!event) {
    return {
      ok: true,
      calendarDeleted:
        false,
      bookingReference:
        supabaseBookingReference_(p),
    };
  }

  event.deleteEvent();

  return {
    ok: true,
    calendarDeleted:
      true,
    bookingReference:
      supabaseBookingReference_(p),
  };
}

// Run once from the Apps Script editor after adding this file.
// This performs no writes and sends no messages.
function authorizeSupabaseBookingBridge() {
  var calendar =
    supabaseBookingCalendar_();

  calendar.getEvents(
    new Date(),
    new Date(
      Date.now() +
        60 * 1000
    )
  );

  MailApp.getRemainingDailyQuota();

  console.log(
    "Supabase booking bridge authorization OK."
  );

  console.log(
    "Calendar: " +
      calendar.getName()
  );

  console.log(
    "Sender: hello@abellestudios.xyz"
  );
}
