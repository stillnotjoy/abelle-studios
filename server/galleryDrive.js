import { createSign } from "node:crypto";
import { assertDirectChild, validDriveId } from "./gallerySecurity.js";

const fields = "id,name,mimeType,parents,trashed,size,thumbnailLink";
let cached;
function settings() {
  const email = process.env.GALLERY_DRIVE_SERVICE_ACCOUNT_EMAIL;
  const key = process.env.GALLERY_DRIVE_PRIVATE_KEY?.replace(/\\n/g, "\n");
  const root = process.env.GALLERY_DRIVE_ROOT_FOLDER_ID;
  if (!email || !key || !validDriveId(root)) throw new Error("Gallery Drive connection is not configured.");
  return { email, key, root };
}
async function accessToken() {
  const { email, key } = settings();
  if (cached?.expires > Date.now() + 60000) return cached.token;
  const now = Math.floor(Date.now() / 1000);
  const enc = v => Buffer.from(JSON.stringify(v)).toString("base64url");
  const payload = `${enc({ alg: "RS256", typ: "JWT" })}.${enc({ iss: email, scope: "https://www.googleapis.com/auth/drive.readonly", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 })}`;
  const jwt = `${payload}.${createSign("RSA-SHA256").update(payload).end().sign(key, "base64url")}`;
  const res = await fetch("https://oauth2.googleapis.com/token", { method: "POST", body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }) });
  if (!res.ok) throw new Error("Google Drive authentication failed.");
  const data = await res.json();
  cached = { token: data.access_token, expires: Date.now() + Number(data.expires_in) * 1000 };
  return cached.token;
}
async function drive(path, params = {}) {
  const url = new URL("https://www.googleapis.com/drive/v3/" + path);
  for (const [key, value] of Object.entries({ supportsAllDrives: "true", ...params })) url.searchParams.set(key, value);
  const res = await fetch(url, { headers: { Authorization: `Bearer ${await accessToken()}` }, cache: "no-store" });
  if (!res.ok) throw new Error("Google Drive could not read this item. Check the studio gallery folder permissions.");
  return res;
}
async function metadata(id) {
  if (!validDriveId(id)) throw new Error("Invalid Drive item.");
  return (await drive("files/" + id, { fields })).json();
}
export async function verifyFolder(folderId) {
  const { root } = settings();
  if (!assertDirectChild(await metadata(folderId), root, "folder")) throw new Error("Choose a direct subfolder of the dedicated studio gallery folder.");
}
export async function listPhotos(folderId, pageToken) {
  await verifyFolder(folderId);
  const result = await (await drive("files", {
    q: `'${folderId}' in parents and trashed = false and mimeType contains 'image/'`, fields: `nextPageToken,files(${fields})`, pageSize: "100", orderBy: "name_natural", includeItemsFromAllDrives: "true",
    ...(pageToken ? { pageToken } : {})
  })).json();
  return { files: (result.files || []).filter(file => assertDirectChild(file, folderId)), nextPageToken: result.nextPageToken || null };
}
export async function photoResponse(folderId, fileId, preview) {
  await verifyFolder(folderId);
  const file = await metadata(fileId);
  if (!assertDirectChild(file, folderId)) throw new Error("This photograph is not available in this gallery.");
  if (!preview) return { file, response: await drive("files/" + fileId, { alt: "media" }) };
  if (!file.thumbnailLink) return null;
  const url = new URL(file.thumbnailLink);
  if (url.protocol !== "https:" || !/^(?:[a-z0-9-]+\.)*googleusercontent\.com$/i.test(url.hostname)) return null;
  // Do not forward credentials through arbitrary redirects.
  const response = await fetch(url, { headers: { Authorization: `Bearer ${await accessToken()}` }, redirect: "error", cache: "no-store" });
  if (!response.ok || !String(response.headers.get("content-type")).startsWith("image/")) return null;
  return { file, response };
}
