/* global process */

import { createClient } from "@supabase/supabase-js";
import { requireAdmin } from "../server/adminAuth.js";

const GOOGLE_APPS_SCRIPT_URL = process.env.GOOGLE_APPS_SCRIPT_URL;
const GOOGLE_APPS_SCRIPT_SECRET = process.env.GOOGLE_APPS_SCRIPT_SECRET;

const APPS_SCRIPT_REQUEST_HEADERS = {
  Accept: "application/json,text/plain,*/*",
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140 Safari/537.36",
};

function getSupabaseClient() {
  const supabaseUrl =
    process.env.SUPABASE_URL ||
    process.env.BASE_URL ||
    process.env.URL;

  const serviceRoleKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error(
      `Missing Supabase env vars. Found URL: ${Boolean(
        supabaseUrl
      )}, Found service key: ${Boolean(serviceRoleKey)}`
    );
  }

  return createClient(supabaseUrl, serviceRoleKey);
}

function normalizePhone(value) {
  let digits = String(value || "").replace(/\D/g, "");

  if (digits.startsWith("0") && digits.length === 11) {
    digits = `63${digits.slice(1)}`;
  }

  if (digits.startsWith("9") && digits.length === 10) {
    digits = `63${digits}`;
  }

  return digits;
}

function normalizeMessage(rawMessage, index) {
  const message = rawMessage || {};

  return {
    id:
      message.id ||
      message.uid ||
      message.messageId ||
      message.reference ||
      message.ref ||
      `sms-${index}`,
    text:
      message.text ||
      message.message ||
      message.body ||
      message.content ||
      "",
    date:
      message.date ||
      message.createdAt ||
      message.created_at ||
      message.timestamp ||
      message.sentAt ||
      message.sent_at ||
      "",
    direction: String(
      message.direction ||
        message.type ||
        message.messageType ||
        message.smsType ||
        "outbound"
    )
      .toLowerCase()
      .includes("in")
      ? "inbound"
      : "outbound",
    status:
      message.status ||
      message.deliveryStatus ||
      message.delivery_status ||
      message.state ||
      "unknown",
  };
}

function getMessagesFromPayload(payload) {
  if (Array.isArray(payload)) {
    return payload;
  }

  if (Array.isArray(payload?.messages)) {
    return payload.messages;
  }

  if (Array.isArray(payload?.data)) {
    return payload.data;
  }

  if (Array.isArray(payload?.records)) {
    return payload.records;
  }

  return [];
}

function getExpectedSecret() {
  return (
    process.env.ABELLE_LOG_SECRET ||
    process.env.PAYMONGO_WEBHOOK_SECRET ||
    process.env.GOOGLE_APPS_SCRIPT_SECRET ||
    process.env.WEBHOOK_SECRET ||
    process.env.SECRET_KEY
  );
}

function normalizeSupabaseConversation(row, index) {
  const type = row.type || "email";

  return {
    id: row.id || `${type}-${index}`,
    text: row.message || "",
    subject: row.subject || "",
    date: row.created_at || "",
    direction: row.direction || "outbound",
    status: row.status || "sent",
    type,
    provider: row.provider || "supabase",
    bookingReference: row.booking_reference || "",
  };
}

function normalizeActivity(row, index) {
  return {
    id: row.id || `activity-${index}`,
    date: row.created_at || "",
    type: row.activity_type || "system_event",
    title: row.title || "Customer activity",
    description: row.description || "",
    oldValue: row.old_value || "",
    newValue: row.new_value || "",
    createdBy: row.created_by || "system",
    bookingReference: row.booking_reference || "",
  };
}

function sortByDateDescending(items) {
  return [...items].sort((a, b) => {
    const first = new Date(a.date).getTime();
    const second = new Date(b.date).getTime();

    if (Number.isNaN(first) || Number.isNaN(second)) {
      return 0;
    }

    return second - first;
  });
}

async function handleConversationFetch(request, response) {
  const phone = String(request.query.phone || "").trim();
  const email = String(request.query.email || "").trim().toLowerCase();
  const normalizedPhone = normalizePhone(phone);

  if (!normalizedPhone && !email) {
    return response.status(400).json({
      error: "A customer mobile number or email address is required.",
    });
  }

  let smsMessages = [];
  let supabaseMessages;
  let activities;

  let smsWarning = "";

  try {
    if (phone && GOOGLE_APPS_SCRIPT_URL && GOOGLE_APPS_SCRIPT_SECRET) {
      const appsScriptUrl = new URL(GOOGLE_APPS_SCRIPT_URL);
      const endDate = new Date();
      const startDate = new Date();
      startDate.setMonth(startDate.getMonth() - 4);

      const startDateText = String(request.query.start_date || "").trim() ||
        startDate.toISOString().slice(0, 10);
      const endDateText = String(request.query.end_date || "").trim() ||
        endDate.toISOString().slice(0, 10);

      appsScriptUrl.searchParams.set("action", "philsms_history");
      appsScriptUrl.searchParams.set("secret", GOOGLE_APPS_SCRIPT_SECRET);
      appsScriptUrl.searchParams.set("phone", phone);
      appsScriptUrl.searchParams.set("start_date", startDateText);
      appsScriptUrl.searchParams.set("end_date", endDateText);
      appsScriptUrl.searchParams.set("date", endDateText);

      const appsScriptResponse = await fetch(appsScriptUrl.toString(), {
        method: "GET",
        headers: APPS_SCRIPT_REQUEST_HEADERS,
        signal: AbortSignal.timeout(20000),
      });
      const payload = await appsScriptResponse.json();

      if (!appsScriptResponse.ok || payload?.ok === false) {
        smsWarning = String(payload?.error || "").toLowerCase() === "unauthorized"
          ? "SMS history could not load because the Google connection credentials were rejected. Saved conversations are shown below."
          : "SMS history is temporarily unavailable. Saved conversations are shown below.";
      } else {
        smsWarning = String(payload.warning || "");
        smsMessages = getMessagesFromPayload(payload).map((message, index) => ({
          ...normalizeMessage(message, index),
          type: "sms",
          provider: "philsms",
        }));
      }
    } else if (phone) {
      smsWarning = "SMS history is not configured. Saved conversations are shown below.";
    }
  } catch (error) {
    smsWarning = error.name === "AbortError" || error.name === "TimeoutError"
      ? "SMS history timed out. Saved conversations are shown below."
      : "SMS history is temporarily unavailable. Saved conversations are shown below.";
  }

  try {
    const supabase = getSupabaseClient();

    let conversationQuery = supabase
      .from("customer_conversations")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(100);

    if (normalizedPhone && email) {
      conversationQuery = conversationQuery.or(
        `normalized_phone.eq.${normalizedPhone},customer_email.eq.${email}`
      );
    } else if (normalizedPhone) {
      conversationQuery = conversationQuery.eq("normalized_phone", normalizedPhone);
    } else {
      conversationQuery = conversationQuery.eq("customer_email", email);
    }

    const { data: conversationRows, error: conversationError } =
      await conversationQuery;

    if (conversationError) {
      throw conversationError;
    }

    supabaseMessages = (conversationRows || []).map(
      normalizeSupabaseConversation
    );

    let activityQuery = supabase
      .from("customer_activity_logs")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(100);

    if (normalizedPhone && email) {
      activityQuery = activityQuery.or(
        `normalized_phone.eq.${normalizedPhone},customer_email.eq.${email}`
      );
    } else if (normalizedPhone) {
      activityQuery = activityQuery.eq("normalized_phone", normalizedPhone);
    } else {
      activityQuery = activityQuery.eq("customer_email", email);
    }

    const { data: activityRows, error: activityError } = await activityQuery;

    if (activityError) {
      throw activityError;
    }

    activities = (activityRows || []).map(normalizeActivity);
  } catch (error) {
    console.error("Supabase customer conversation fetch failed:", error);

    return response.status(500).json({
      error: "Could not load saved customer conversation logs.",
      details: error.message,
    });
  }

  const messages = sortByDateDescending([
    ...smsMessages,
    ...supabaseMessages,
  ]);

  return response.status(200).json({
    ok: true,
    messages,
    warning: smsWarning,
    activities: sortByDateDescending(activities),
  });
}


async function handleSendSms(request, response) {
  const phone = String(request.body?.phone || "").trim();
  const message = String(request.body?.message || "").trim();
  const customerName = String(request.body?.customerName || "").trim();
  const customerEmail = String(request.body?.customerEmail || "").trim().toLowerCase();
  const bookingReference = String(request.body?.bookingReference || "").trim();
  const normalizedPhone = normalizePhone(phone);

  if (!/^639\d{9}$/.test(normalizedPhone)) {
    return response.status(400).json({
      error: "Save a valid Philippine mobile number before sending a text.",
    });
  }

  if (!message) {
    return response.status(400).json({
      error: "Type a message before sending.",
    });
  }

  if (message.length > 480) {
    return response.status(400).json({
      error: "Keep SMS messages to 480 characters or fewer.",
    });
  }

  if (!GOOGLE_APPS_SCRIPT_URL || !GOOGLE_APPS_SCRIPT_SECRET) {
    return response.status(500).json({
      error: "The SMS connection is not configured.",
    });
  }

  let providerData = null;

  try {
    const appsScriptResponse = await fetch(GOOGLE_APPS_SCRIPT_URL, {
      method: "POST",
      headers: {
        ...APPS_SCRIPT_REQUEST_HEADERS,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(20000),
      body: JSON.stringify({
        secret: GOOGLE_APPS_SCRIPT_SECRET,
        action: "supabase_booking",
        operation: "send_customer_sms",
        phone,
        message,
      }),
    });

    const responseText = await appsScriptResponse.text();

    try {
      providerData = responseText ? JSON.parse(responseText) : null;
    } catch {
      throw new Error(
        "The SMS service returned an unreadable response. Check the Apps Script deployment."
      );
    }

    if (!appsScriptResponse.ok || !providerData?.ok || !providerData?.smsSent) {
      throw new Error(
        providerData?.error || "PhilSMS could not send this message."
      );
    }
  } catch (error) {
    console.error("Manual SMS send failed:", error);
    return response.status(502).json({
      error: error.message || "Could not send the text message.",
    });
  }

  try {
    const supabase = getSupabaseClient();
    const { error: logError } = await supabase
      .from("customer_conversations")
      .insert({
        customer_name: customerName || null,
        customer_phone: phone || null,
        normalized_phone: normalizedPhone || null,
        customer_email: customerEmail || null,
        type: "sms",
        direction: "outbound",
        status: "sent",
        subject: null,
        message,
        provider: "philsms",
        provider_uid: providerData?.providerMessageId || null,
        booking_reference: bookingReference || null,
        raw_response: providerData || {},
      });

    if (logError) {
      console.error("Manual SMS was sent but conversation logging failed:", logError);
    }
  } catch (logError) {
    console.error("Manual SMS logging failed:", logError);
  }

  return response.status(200).json({
    ok: true,
    smsSent: true,
    message: "Text sent successfully.",
  });
}

async function handleCustomerEventLog(request, response) {
  let supabase;

  try {
    supabase = getSupabaseClient();
  } catch (error) {
    console.error(error.message);

    return response.status(500).json({
      error: error.message,
    });
  }

  const secret = request.headers["x-abelle-log-secret"];
  const expectedSecret = getExpectedSecret();

  if (!expectedSecret) {
    return response.status(500).json({
      error: "Missing log secret.",
    });
  }

  if (secret !== expectedSecret) {
    return response.status(401).json({
      error: "Unauthorized.",
    });
  }

  let payload = request.body || {};

  if (typeof payload === "string") {
    try {
      payload = JSON.parse(payload);
    } catch (error) {
      return response.status(400).json({
        error: "Invalid JSON body.",
        details: error.message,
      });
    }
  }

  const normalizedPhone = normalizePhone(payload.customerPhone);

  if (payload.kind === "conversation") {
    const { error } = await supabase
      .from("customer_conversations")
      .insert({
        customer_name: payload.customerName || null,
        customer_phone: payload.customerPhone || null,
        normalized_phone: normalizedPhone || null,
        customer_email: payload.customerEmail || null,

        type: payload.type || "email",
        direction: payload.direction || "outbound",
        status: payload.status || "sent",

        subject: payload.subject || null,
        message: payload.message || null,

        provider: payload.provider || "apps_script",
        provider_uid: payload.providerUid || null,

        booking_reference: payload.bookingReference || null,
        raw_response: payload.rawResponse || payload,
      });

    if (error) {
      console.error("Conversation log failed:", error);

      return response.status(500).json({
        error: "Conversation log failed.",
        details: error.message,
      });
    }

    return response.status(200).json({
      ok: true,
    });
  }

  if (payload.kind === "activity") {
    const { error } = await supabase
      .from("customer_activity_logs")
      .insert({
        customer_name: payload.customerName || null,
        customer_phone: payload.customerPhone || null,
        normalized_phone: normalizedPhone || null,
        customer_email: payload.customerEmail || null,

        booking_reference: payload.bookingReference || null,

        activity_type: payload.activityType || "system_event",
        title: payload.title || "Customer activity",
        description: payload.description || null,

        old_value: payload.oldValue || null,
        new_value: payload.newValue || null,

        created_by: payload.createdBy || "system",
        raw_data: payload.rawData || payload,
      });

    if (error) {
      console.error("Activity log failed:", error);

      return response.status(500).json({
        error: "Activity log failed.",
        details: error.message,
      });
    }

    return response.status(200).json({
      ok: true,
    });
  }

  return response.status(400).json({
    error: "Invalid log kind.",
  });
}

export default async function handler(request, response) {
  if (request.method === "GET") {
    if (!(await requireAdmin(request, response))) return;
    return handleConversationFetch(request, response);
  }

  if (request.method === "POST") {
    if (request.body?.action === "send_sms") {
      if (!(await requireAdmin(request, response))) return;
      return handleSendSms(request, response);
    }

    return handleCustomerEventLog(request, response);
  }

  response.setHeader("Allow", "GET, POST");

  return response.status(405).json({
    error: "Method not allowed.",
  });
}
