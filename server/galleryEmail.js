import { createHash, createHmac } from "node:crypto";
import { digestCode, safeEqual, isOpen } from "./gallerySecurity.js";

function escapeHtml(value) {
  return value.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
}

export function galleryMessage(g, body, env = process.env) {
  if (!isOpen(g)) throw Error("Publish the gallery and check its expiry before emailing.");
  const to = String(body.to || "").trim();
  if (to.length > 254 || !/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/.test(to)) throw Error("Enter one valid email address.");
  const code = String(body.code || "").trim();
  if (!/^[\w-]{24}$/.test(code) || !safeEqual(digestCode(code),g.access_hash)) throw Error("Enter the current gallery code. If you lost it, generate a new one first.");
  const preview = env.VERCEL_ENV !== "production";
  const host = preview ? env.VERCEL_URL : "abellestudios.xyz";
  if (preview && !/^abelle-studios-[a-z0-9-]+-gabrielle-gamboas-projects\.vercel\.app$/.test(host || "")) throw Error("Open the studio preview deployment to review this email.");
  const link = "https://" + host + "/gallery/" + g.slug;
  const subject = (preview ? "[Studio test] " : "") + "Your photographs are ready | Abelle Studios";
  const intro = "Thank you for choosing Abelle Studios. Your private gallery is ready. You can view your photographs, mark your favourites and download the originals.";
  const expiry = g.expires_at ? "Available until " + new Intl.DateTimeFormat("en-PH",{dateStyle:"long",timeZone:"Asia/Manila"}).format(new Date(g.expires_at)) + " (Philippine time)." : "";
  const privacy = "Please keep your link and access code private.";
  const text = ["Hello!",intro,g.title,link,"Access code: " + code,expiry,privacy,"With love,\nAbelle Studios"].filter(Boolean).join("\n\n");
  const html = `<div style="background:#f5f5f4;padding:24px 10px"><div style="max-width:480px;margin:auto;background:#fff;padding:28px;color:#282b30;font:15px/1.6 Arial,sans-serif;overflow-wrap:anywhere">
  <div style="letter-spacing:3px;font-size:12px;text-align:center">ABELLE STUDIOS</div>
  <h1 style="font:normal 30px Georgia;text-align:center">${escapeHtml(g.title)}</h1>
  <p>Hello!</p><p>${intro}</p>
  <p style="text-align:center;margin:30px 0"><a style="display:inline-block;background:#24272b;color:white;padding:12px 20px;text-decoration:none;border-radius:5px" href="${link}">View your private gallery</a></p>
  <div style="text-align:center;background:#f5f5f4;padding:14px">Access code<br><strong style="font:16px monospace;word-break:break-all">${code}</strong></div>
  <p>${expiry}</p><p>${privacy}</p><p>With love,<br>Abelle Studios</p></div></div>`;
  const review = createHash("sha256").update(JSON.stringify([to,subject,html,text,g.session_version])).digest("hex");
  return { to, subject, html, text, link, review, preview };
}

export async function deliverGallery(message, approval, env = process.env) {
  if (!safeEqual(message.review, approval)) throw Error("The email has changed. Please review it again.");
  const url = env.GOOGLE_APPS_SCRIPT_URL, secret = env.GOOGLE_APPS_SCRIPT_SECRET;
  if (!env.GALLERY_MAIL_KEY || env.GALLERY_MAIL_KEY.length < 32 || !secret || !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url || "")) throw Error("Gallery delivery is not connected yet.");
  const { to,subject,html,text,review } = message;
  const time = Date.now();
  const signature = createHmac("sha256",env.GALLERY_MAIL_KEY).update(JSON.stringify([time,review,to,subject,html,text])).digest("base64");
  try {
    const response = await fetch(url, {method:"POST",headers:{"Content-Type":"application/json"},signal:AbortSignal.timeout(18000),
      body:JSON.stringify({secret,time,signature,action:"send_gallery_email",to,subject,html,text,review})});
    const result = await response.json();
    if (response.ok && result.ok === true && result.galleryReceipt === review) return { sent:true };
  } catch { /* A timeout can occur after Gmail accepted the message. */ }
  throw Error("Sending could not be confirmed. Check Gmail Sent before trying again.");
}
