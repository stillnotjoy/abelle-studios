import { getVercelOidcToken } from "@vercel/oidc";
import { exchangeGalleryToken, validGalleryAudience } from "./galleryWorkloadIdentity.js";
import { assertDirectChild, validDriveId } from "./gallerySecurity.js";

const fields = "id,name,mimeType,parents,trashed,size,thumbnailLink";
let cached;
function settings() {
  const email = process.env.GALLERY_DRIVE_SERVICE_ACCOUNT_EMAIL;
  const audience = process.env.GALLERY_WIF_AUDIENCE;
  const root = process.env.GALLERY_DRIVE_ROOT_FOLDER_ID;
  if (!email || !validGalleryAudience(audience) || !validDriveId(root)) throw new Error("Gallery Drive workload identity is not configured.");
  return { email, audience, root };
}
async function accessToken() {
  const { email, audience } = settings();
  if (cached?.expires > Date.now() + 60000) return cached.token;
  cached = await exchangeGalleryToken({ email, audience, getOidcToken: getVercelOidcToken });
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

