import { createOnlineBookingReference } from "../lib/booking-reference.js";
import { sendPendingBookingNotification } from "../server/googleCalendarBridge.js";

const SUPABASE_URL = process.env.SUPABASE_URL;

const SUPABASE_SERVICE_ROLE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY;

function sendJson(response, status, data) {
  return response.status(status).json(data);
}

function cleanText(value) {
  return String(value || "").trim();
}

async function getPackageFromSupabase(packageId) {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error(
      "Supabase environment variables are missing."
    );
  }

  const encodedPackageId = encodeURIComponent(packageId);

  const url =
    `${SUPABASE_URL}/rest/v1/abelle_packages` +
    `?select=id,name,description,default_price,default_deposit,duration_minutes,is_active` +
    `&id=eq.${encodedPackageId}` +
    `&limit=1`;

  const supabaseResponse = await fetch(url, {
    method: "GET",
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
    },
    cache: "no-store",
  });

  const responseText = await supabaseResponse.text();

  let data = null;

  try {
    data = responseText
      ? JSON.parse(responseText)
      : null;
  } catch {
    data = responseText;
  }

  if (!supabaseResponse.ok) {
    console.error(
      "Supabase package lookup failed:",
      data
    );

    throw new Error(
      typeof data === "object" && data?.message
        ? data.message
        : "Could not retrieve the selected package."
    );
  }

  return Array.isArray(data) ? data[0] || null : null;
}

async function saveOnlineBookingToCrm({
  bookingReference,
  customerName,
  email,
  phone,
  selectedPackage,
  date,
  time,
  notes,
  holdExpiresAt,
  paymentOption,
  paymentProvider,
  bookingTotal,
  amountDueToday,
}) {

  const crmResponse = await fetch(
    `${SUPABASE_URL}/rest/v1/manual_bookings?on_conflict=booking_reference`,
    {
      method: "POST",
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        "Content-Type": "application/json",
        Prefer:
          "resolution=merge-duplicates,return=representation",
      },
      body: JSON.stringify({
        booking_reference: bookingReference,
        client_name: customerName,
        email,
        phone,
        package_title: selectedPackage.name,
        package_price: bookingTotal,
        shoot_date: date,
        shoot_time: time,
        notes,
        payment_status: "UNPAID",
        amount_paid: 0,
        remaining_balance: bookingTotal,
        booking_status: "PENDING",
        calendar_event_id: null,
        calendar_status: "PENDING",
        booking_source: "WEBSITE",
        payment_provider: paymentProvider,
        payment_option: paymentOption,
        deposit_due: amountDueToday,
        calendar_hold_expires_at:
          holdExpiresAt || null,
        shoot_status: "SCHEDULED",
        post_production_status:
          "NOT_STARTED",
      }),
    }
  );

  const responseText =
    await crmResponse.text();

  let crmData = null;

  try {
    crmData = responseText
      ? JSON.parse(responseText)
      : null;
  } catch {
    crmData = responseText;
  }

  if (!crmResponse.ok) {
    console.error(
      "CRM booking save failed:",
      crmData
    );

    throw new Error(
      typeof crmData === "object" &&
        crmData?.message
        ? crmData.message
        : "The booking could not be added to the CRM."
    );
  }

  return Array.isArray(crmData)
    ? crmData[0] || null
    : crmData;
}

function normalizeCode(code) {
  return String(code || "").trim().toUpperCase();
}

async function supabaseRequest(path, options = {}) {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("Supabase environment variables are missing.");
  }

  const supabaseResponse = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });

  const responseText = await supabaseResponse.text();

  let data = null;

  try {
    data = responseText ? JSON.parse(responseText) : null;
  } catch {
    data = responseText;
  }

  if (!supabaseResponse.ok) {
    console.error("Supabase API error:", data);

    throw new Error(
      typeof data === "object" && data?.message
        ? data.message
        : "Supabase request failed."
    );
  }

  return data;
}

function calculateDiscountAmount(discount, packagePrice) {
  const value = Number(discount.discount_value || 0);

  if (discount.discount_type === "fixed") {
    return Math.min(value, packagePrice);
  }

  if (discount.discount_type === "percent") {
    return Math.round(packagePrice * (value / 100));
  }

  return 0;
}

async function getDiscountValidation(code, packagePrice) {

  const cleanCode = normalizeCode(code);
  const numericPackagePrice = Number(packagePrice || 0);

  if (!cleanCode) {
    return {
      valid: false,
      error: "Please enter a discount code.",
    };
  }

  if (!numericPackagePrice || numericPackagePrice <= 0) {
    return {
      valid: false,
      error: "Invalid package price.",
    };
  }

  const encodedCode = encodeURIComponent(cleanCode);

  const discounts = await supabaseRequest(
    `discount_codes?code=eq.${encodedCode}&select=*&limit=1`
  );

  const discount = discounts?.[0];

  if (!discount) {
    return {
      valid: false,
      error: "Discount code not found.",
    };
  }

  if (!discount.is_active) {
    return {
      valid: false,
      error: "This discount code is inactive.",
    };
  }

  const now = new Date();

  if (discount.starts_at) {
    const startDate = new Date(discount.starts_at);
    startDate.setHours(0, 0, 0, 0);

    if (startDate > now) {
      return {
        valid: false,
        error: "This discount code is not active yet.",
      };
    }
  }

  if (discount.ends_at) {
    const endDate = new Date(discount.ends_at);
    endDate.setHours(23, 59, 59, 999);

    if (endDate < now) {
      return {
        valid: false,
        error: "This discount code has expired.",
      };
    }
  }

  const discountAmount = calculateDiscountAmount(
    discount,
    numericPackagePrice
  );

  if (discountAmount <= 0) {
    return {
      valid: false,
      error: "This discount code could not be applied.",
    };
  }

  return {
    valid: true,
    code: discount.code,
    discountType: discount.discount_type,
    discountValue: Number(discount.discount_value),
    discountAmount,
    message:
      discount.discount_type === "fixed"
        ? `₱${discountAmount.toLocaleString()} discount applied.`
        : `${Number(discount.discount_value)}% discount applied.`,
  };
}

async function validateDiscountCode(request, response) {
  const {code, packagePrice} = request.body || {};
  return sendJson(response, 200, await getDiscountValidation(code, packagePrice));
}

export default async function handler(request, response) {
  if (request.method !== "POST") {
    return sendJson(response, 405, {
      error: "Method not allowed.",
    });
  }

  try {
    const action = cleanText(request.query?.action);

    if (action === "validate_discount") {
      return validateDiscountCode(request, response);
    }
    const body = request.body || {};

    const packageId = cleanText(body.packageId);
    const date = cleanText(body.date);
    const time = cleanText(body.time);
    const customerName = cleanText(body.name);
    const phone = cleanText(body.phone);
    const email = cleanText(body.email);
    let notes = cleanText(body.notes);
    const paymentOption = cleanText(body.paymentOption) || "dp_gcash_balance_instudio";
    const allowedOptions = ["gcash_full","gotyme_full","dp_gcash_balance_instudio","dp_gotyme_balance_instudio"];
    if (!allowedOptions.includes(paymentOption)) {
      return sendJson(response, 400, {error:"Choose GCash or GoTyme Bank."});
    }
    const isFullPayment = paymentOption.endsWith("_full");
    const paymentProvider = paymentOption.includes("gotyme") ? "GOTYME" : "GCASH";
    const discountCode = cleanText(body.discountCode);

    if (!packageId) {
      return sendJson(response, 400, {
        error: "Please select a studio package.",
      });
    }

    if (
      !date ||
      !time ||
      !customerName ||
      !phone ||
      !email
    ) {
      return sendJson(response, 400, {
        error:
          "Please complete all required booking details.",
      });
    }

    const selectedPackage =
      await getPackageFromSupabase(packageId);

    if (!selectedPackage) {
      return sendJson(response, 404, {
        error:
          "The selected package could not be found.",
      });
    }

    if (!selectedPackage.is_active) {
      return sendJson(response, 409, {
        error:
          "This package is no longer available for booking. Please choose another package.",
      });
    }

    const packagePrice = Number(
      selectedPackage.default_price
    );

    const packageDeposit = Number(
      selectedPackage.default_deposit || 0
    );

    const durationMinutes = Number(
      selectedPackage.duration_minutes || 60
    );

    if (
      !Number.isFinite(packagePrice) ||
      packagePrice < 0
    ) {
      return sendJson(response, 500, {
        error:
          "The selected package has an invalid price.",
      });
    }

    if (
      !Number.isFinite(packageDeposit) ||
      packageDeposit < 0
    ) {
      return sendJson(response, 500, {
        error:
          "The selected package has an invalid deposit.",
      });
    }

    if (packageDeposit > packagePrice) {
      return sendJson(response, 500, {
        error:
          "The package deposit cannot be higher than the package price.",
      });
    }

    let bookingTotal = packagePrice;
    if (discountCode) {
      if (!isFullPayment) return sendJson(response,400,{error:"Discount codes are available for full payment only."});
      const discount = await getDiscountValidation(discountCode, packagePrice);
      if (!discount.valid) return sendJson(response,400,{error:discount.error || "Invalid discount code."});
      bookingTotal = Math.round((packagePrice - discount.discountAmount) * 100) / 100;
      if (bookingTotal <= 0) return sendJson(response,400,{error:"Please contact Abelle Studios to complete this discounted booking."});
      notes = [notes, `Discount ${discount.code}: ₱${discount.discountAmount} off original price ₱${packagePrice}.`].filter(Boolean).join("\n");
    }
    const amountDueToday = isFullPayment ? bookingTotal : packageDeposit;
    const remainingBalance = Math.max(Math.round((bookingTotal - amountDueToday)*100)/100, 0);

    const bookingReference =
      createOnlineBookingReference(
        date,
        selectedPackage.name
      );

    const holdExpiresAt =
      new Date(
        Date.now() +
          2 * 60 * 60 * 1000
      ).toISOString();

    const bookingPayload = {
      bookingReference,
      packageTitle: selectedPackage.name,
      packagePrice: bookingTotal,
      durationMinutes,
      depositDue: amountDueToday,
      amountPaid: 0,
      remainingBalance,
      paymentStatus: "UNPAID",
      date,
      time,
      name: customerName,
      phone,
      email,
      notes,
      paymentMethod: paymentProvider,
      paymentOption,
      holdExpiresAt,
    };

    const crmBooking =
      await saveOnlineBookingToCrm({
        bookingReference,
        customerName,
        email,
        phone,
        selectedPackage,
        date,
        time,
        notes,
        holdExpiresAt,
        paymentOption,
        paymentProvider,
        bookingTotal,
        amountDueToday,
      });

    let notificationWarning = "";

    try {
      const result = await sendPendingBookingNotification(bookingPayload);
      if (result?.qrPaymentVersion !== 1 || result?.emailSent !== true) {
        throw new Error("QR payment email not verified as sent.");
      }
    } catch (notificationError) {
      notificationWarning =
        "The booking was saved, but the confirmation/payment-instructions message could not be sent.";

      console.warn(
        "Pending booking notification failed after Supabase save:",
        notificationError
      );
    }

    return sendJson(response, 200, {
      ok: true,
      bookingReference,
      crmBooking,
      holdExpiresAt,
      calendarStatus:
        crmBooking?.calendar_status || "PENDING",
      ...(notificationWarning
        ? { notificationWarning }
        : {}),
    });
  } catch (error) {
    console.error(
      "Booking request error:",
      error
    );

    return sendJson(response, 500, {
      error:
        error.message ||
        "Something went wrong while saving the booking request.",
    });
  }
}
