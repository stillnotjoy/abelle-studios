import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const validSlug = s => typeof s === "string" && /^[a-f0-9]{32}$/.test(s);
export const validDriveId = s => typeof s === "string" && /^[\w-]{10,160}$/.test(s);
export const newSlug = () => randomBytes(16).toString("hex");
export const newCode = () => randomBytes(18).toString("base64url");
export const digestCode = code => createHash("sha256").update(String(code)).digest("hex");
export function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const aa = Buffer.from(a), bb = Buffer.from(b);
  return aa.length === bb.length && timingSafeEqual(aa, bb);
}
export const isOpen = (g, now = Date.now()) => Boolean(g?.published && !g.deleted_at && (!g.expires_at || Date.parse(g.expires_at) > now));
const signature = (g, expires, secret) => createHmac("sha256", secret).update(`${g.slug}:${g.access_hash}:${g.session_version}:${expires}`).digest("base64url");
export function issueSession(g, secret, now = Date.now()) {
  const expires = Math.floor(Math.min(now + 8 * 3600000, g.expires_at ? Date.parse(g.expires_at) : Infinity) / 1000);
  return `${expires}.${signature(g, expires, secret)}`;
}
export function verifySession(g, token, secret, now = Date.now()) {
  if (!isOpen(g, now) || !secret || typeof token !== "string") return false;
  const match = /^(\d{10})\.([\w-]{43})$/.exec(token);
  return Boolean(match && Number(match[1]) * 1000 > now && safeEqual(match[2], signature(g, Number(match[1]), secret)));
}
export const cookieName = slug => `__Host-abelle_gallery_${slug}`;
export function readCookie(header, name) {
  return String(header || "").split(";").map(v => v.trim()).find(v => v.startsWith(name + "="))?.slice(name.length + 1) || "";
}
export const sessionCookie = (slug, token, clear = false) => `${cookieName(slug)}=${token}; Path=/; Max-Age=${clear ? 0 : 28800}; Secure; HttpOnly; SameSite=Strict`;
export function publicPhoto(file) {
  return { id: file.id, name: file.name, mimeType: file.mimeType, size: Number(file.size || 0), hasPreview: Boolean(file.thumbnailLink) };
}
export function assertDirectChild(file, parent, kind = "image") {
  if (!file || file.trashed || !file.parents?.includes(parent)) return false;
  return kind === "folder" ? file.mimeType === "application/vnd.google-apps.folder" : /^image\/(jpeg|png|webp|gif|tiff|heic|heif|avif|x-canon-cr2|x-canon-cr3|x-adobe-dng)$/.test(file.mimeType || "");
}
