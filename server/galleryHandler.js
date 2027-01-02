import { galleryMessage, deliverGallery } from "./galleryEmail.js";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { requireAdmin } from "./adminAuth.js";
import { checkedPhoto, listPhotos, photoResponse, verifyFolder } from "./galleryDrive.js";
import { newSlug, newCode, digestCode, validSlug, validDriveId, isOpen, safeEqual, issueSession, verifySession, cookieName, readCookie, sessionCookie, publicPhoto } from "./gallerySecurity.js";

const production = process.env.VERCEL_ENV === "production";
const fields = "slug,title,shoot_date,drive_folder_id,cover_file_id,published,expires_at,created_at,deleted_at";
const adminFields = fields + (production ? ",booking_id,needs_code,booking:manual_bookings!booking_id(booking_reference,email)" : "");
const internalFields = fields + (production ? ",booking_id,needs_code" : "") + ",access_hash,session_version";
const json = (res, status, data) => res.status(status).json(data);
const safeText = v => typeof v === "string" ? v.trim() : "";
function dbSettings() {
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Gallery database is not configured.");
  return { url, key };
}
async function db(params, options = {}) {
  const { url, key } = dbSettings();
  // Preview and local testing must never write to the production gallery table.
  const table = production ? "client_galleries" : "client_galleries_pilot";
  const resource = options.trash ? "rpc/" + table + "_trash" : options.link ? "rpc/link_booking_gallery" : table;
  const endpoint = new URL(url + "/rest/v1/" + resource);
  for (const [k, v] of Object.entries(params)) endpoint.searchParams.set(k, v);
  const r = await fetch(endpoint, { method: options.method || "GET", headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=representation" }, ...(options.body ? { body: JSON.stringify(options.body) } : {}) });
  if (r.status === 409 && !options.trash) throw new Error("This folder is already linked. Check Client galleries and Trash.");
  if (!r.ok && options.trash) throw new Error("Could not update Trash. Refresh and check the selection before retrying.");
  if (!r.ok) throw new Error("Gallery database is unavailable. Check that the gallery migration has been applied.");
  return r.json();
}
const bySlug = (slug, select = internalFields) => db({ slug: `eq.${slug}`, select }).then(rows => rows[0]);
function parseDate(value) {
  if (!value) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) throw new Error("Choose a valid date.");
  return value;
}
function folderId(value) {
  let id = safeText(value);
  if (id.startsWith("https://")) {
    const u = new URL(id);
    if (u.hostname !== "drive.google.com") throw new Error("Use a Google Drive folder link or ID.");
    id = /^\/drive\/(?:u\/\d+\/)?folders\/([\w-]+)\/?$/.exec(u.pathname)?.[1] || "";
  }
  if (!validDriveId(id)) throw new Error("Use a valid Google Drive folder link or ID.");
  return id;
}
async function adminAction(req, res, action, slug) {
  if (!await requireAdmin(req, res)) return;
  if (action === "admin-list" && req.method === "GET") {
    const galleries = [];
    let cursor;
    do {
      const rows = await db({ select: adminFields, order: "slug.asc", limit: "250", ...(cursor ? { slug: "gt." + cursor } : {}) });
      galleries.push(...rows);
      cursor = rows.length === 250 ? rows.at(-1).slug : null;
    } while (cursor);
    galleries.sort((a,b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    return json(res, 200, { galleries });
  }
  if (req.method !== "POST") return json(res, 405, { error: "Method not allowed." });
  const body = req.body || {};
  if (["admin-trash", "admin-restore", "admin-purge"].includes(action)) {
    const operation = action.slice(6);
    if (!Array.isArray(body.items) || !body.items.length || body.confirm !== operation)
      return json(res, 400, { error: "Confirm your gallery selection." });
    const seen = new Set(), items = [];
    for (const item of body.items) {
      if (!validSlug(item?.slug) || seen.has(item.slug) ||
          (operation === "trash" ? item.deleted_at != null : typeof item.deleted_at !== "string" || !Number.isFinite(Date.parse(item.deleted_at))))
        return json(res, 400, { error: "Invalid selection. Refresh your galleries." });
      seen.add(item.slug);
      items.push({ slug: item.slug, deleted_at: item.deleted_at ?? null });
    }
    const count = await db({}, { method: "POST", trash: true, body: { operation, items } });
    return json(res, 200, { count });
  }
  if (action === "admin-link-booking") {
    if (!production) return json(res, 403, {error:"Booking links are only available on the studio website."});
    const folder = folderId(body.folder), booking = safeText(body.booking);
    if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(booking))
      return json(res, 400, {error:"Invalid booking."});
    await verifyFolder(folder);
    const linked = await db({}, {method:"POST", link:true, body:{booking,folder}});
    if (!validSlug(linked)) return json(res,409,{error:"Check the saved booking folder. It may already belong to another gallery."});
    return json(res,200,{slug:linked});
  }
  if (action === "admin-create") {
    const title = safeText(body.title), id = folderId(body.folder);
    if (!title || title.length > 120) return json(res, 400, { error: "Enter a title of 1–120 characters." });
    const shootDate = parseDate(body.shootDate), expiry = parseDate(body.expiry);
    const expiresAt = expiry ? new Date(expiry + "T23:59:59+08:00").toISOString() : null;
    if (expiresAt && Date.parse(expiresAt) <= Date.now()) return json(res, 400, { error: "Choose a future expiry date." });
    await verifyFolder(id);
    const code = newCode();
    const rows = await db({ select: adminFields }, { method: "POST", body: { slug: newSlug(), title, shoot_date: shootDate, drive_folder_id: id, access_hash: digestCode(code), expires_at: expiresAt } });
    return json(res, 201, { gallery: rows[0], code });
  }
  if (!validSlug(slug)) return json(res, 400, { error: "Invalid gallery." });
  const g = await bySlug(slug);
  if (!g || g.deleted_at) return json(res, 404, { error: "Gallery not found." });
  if (action === "admin-email-review" || action === "admin-email-send") {
    const message = galleryMessage(g, body);
    if (action === "admin-email-review") return json(res, 200, { ...message, connected: Boolean(process.env.GALLERY_MAIL_KEY?.length >= 32 && process.env.GOOGLE_APPS_SCRIPT_URL && process.env.GOOGLE_APPS_SCRIPT_SECRET) });
    return json(res, 200, await deliverGallery(message, body.approval));
  }
  let patch, code;
  if (action === "admin-photos") {
    const page = safeText(body.page);
    if (page.length > 2000) return json(res, 400, { error: "Invalid page." });
    const photos = await listPhotos(g.drive_folder_id, page || undefined);
    return json(res, 200, { photos: photos.files.map(publicPhoto), nextPage: photos.nextPageToken });
  }
  if (action === "admin-thumbnail") {
    const result = await photoResponse(g.drive_folder_id, body.file, true, true);
    if (!result?.response.body) return json(res, 404, { error: "Preview unavailable." });
    res.setHeader("Content-Type", result.response.headers.get("content-type"));
    return await pipeline(Readable.fromWeb(result.response.body), res);
  }
  if (action === "admin-cover") {
    if (body.file !== null) {
      if (!validDriveId(body.file)) return json(res, 400, { error: "Choose a photograph." });
      const photo = await checkedPhoto(g.drive_folder_id, body.file);
      if (!photo.thumbnailLink) return json(res, 400, { error: "Choose a photo with a preview." });
    }
    patch = { cover_file_id: body.file };
  } else if (action === "admin-publish") {
    if (g.expires_at && Date.parse(g.expires_at) <= Date.now()) return json(res, 400, { error: "This gallery has expired." });
    if (!(await listPhotos(g.drive_folder_id)).files.length) return json(res, 400, { error: "Add photographs directly inside the folder before publishing." });
    patch = { published: true, session_version: randomUUID() };
    if (g.needs_code) {
      code = newCode();
      Object.assign(patch, {access_hash:digestCode(code), needs_code:false});
    }
  } else if (action === "admin-unpublish") patch = { published: false, session_version: randomUUID() };
  else if (action === "admin-rotate") { code = newCode(); patch = { access_hash: digestCode(code), session_version: randomUUID(), ...(production ? {needs_code:false} : {}) }; }
  else return json(res, 404, { error: "Unknown action." });
  const rows = await db({ slug: `eq.${slug}`, deleted_at: "is.null", session_version: `eq.${g.session_version}`, select: adminFields }, { method: "PATCH", body: patch });
  if (!rows.length) return json(res, 409, { error: "Gallery changed. Please refresh." });
  return json(res, 200, { gallery: rows[0], ...(code ? { code } : {}) });
}
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Content-Type-Options", "nosniff");
  const action = safeText(req.query?.action), slug = safeText(req.query?.slug);
  const secret = process.env.GALLERY_SESSION_SECRET;
  if (process.env.GALLERY_ENABLED !== "true" || !secret || secret.length < 32) return json(res, 503, { error: "Client galleries are not enabled yet." });
  const admin = action.startsWith("admin-");
  try {
    if (admin) return await adminAction(req, res, action, slug);
    if (!validSlug(slug)) return json(res, 404, { error: "Gallery unavailable." });
    if (action === "logout" && req.method === "POST") {
      res.setHeader("Set-Cookie", sessionCookie(slug, "", true));
      return json(res, 200, { ok: true });
    }
    const g = await bySlug(slug);
    if (!isOpen(g)) return json(res, 404, { error: "Gallery unavailable or expired." });
    if (action === "unlock" && req.method === "POST") {
      const code = safeText(req.body?.code);
      if (code.length !== 24 || !safeEqual(digestCode(code), g.access_hash)) return json(res, 401, { error: "Incorrect access code." });
      res.setHeader("Set-Cookie", sessionCookie(slug, issueSession(g, secret)));
      return json(res, 200, { ok: true });
    }
    if (req.method !== "GET") return json(res, 405, { error: "Method not allowed." });
    if (!verifySession(g, readCookie(req.headers.cookie, cookieName(slug)), secret)) return json(res, 401, { error: "Enter your access code to view this gallery." });
    if (action === "list") {
      const page = safeText(req.query.page);
      if (page.length > 2000) return json(res, 400, { error: "Invalid page." });
      const photos = await listPhotos(g.drive_folder_id, page || undefined);
      return json(res, 200, { title: g.title, coverId: g.cover_file_id, shootDate: g.shoot_date, expiresAt: g.expires_at, photos: photos.files.map(publicPhoto), nextPage: photos.nextPageToken });
    }
    if (action === "preview" || action === "download") {
      const file = safeText(req.query.file);
      if (!validDriveId(file)) return json(res, 404, { error: "Photograph unavailable." });
      const result = await photoResponse(g.drive_folder_id, file, action === "preview");
      if (!result?.response.body) return json(res, 404, { error: "Photograph unavailable." });
      const { response, file: item } = result;
      res.setHeader("Content-Type", action === "download" ? "application/octet-stream" : response.headers.get("content-type"));
      if (action === "download") {
        const encoded = encodeURIComponent(item.name).replace(/['()*]/g, c => "%" + c.charCodeAt(0).toString(16));
        res.setHeader("Content-Disposition", `attachment; filename="photo"; filename*=UTF-8''${encoded}`);
      }
      return await pipeline(Readable.fromWeb(response.body), res);
    }
    return json(res, 404, { error: "Unknown action." });
  } catch (err) {
    if (res.headersSent) { res.destroy(); return; }
    return json(res, admin ? 400 : 503, { error: admin ? (err.message || "Gallery operation failed.") : "This gallery is temporarily unavailable." });
  }
}
