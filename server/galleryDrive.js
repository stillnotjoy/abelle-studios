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
// Drive supplies short-lived, credentialed thumbnail URLs. When a known
// Google image-size suffix is present, request a larger rendition first.
// This is an optional enhancement, not a guaranteed Drive API capability.
export function thumbnailCandidates(link) {
  if (!link) return [];
  let url;
  try { url = new URL(link); } catch { return []; }
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443") || !/^(?:[a-z0-9-]+\.)*googleusercontent\.com$/i.test(url.hostname)) return [];
  const larger = new URL(url);
  larger.pathname = larger.pathname.replace(/=s\d+$/, "=s1400");
  return larger.href === url.href ? [url.href] : [larger.href, url.href];
}
export async function checkedPhoto(folderId, fileId) {
  await verifyFolder(folderId);
  const file = await metadata(fileId);
  if (!assertDirectChild(file, folderId)) throw new Error("This photograph is not available in this gallery.");
  return file;
}
export async function photoResponse(folderId, fileId, preview, small = false) {
  const file = await checkedPhoto(folderId, fileId);
  if (!preview) return { file, response: await drive("files/" + fileId, { alt: "media" }) };
  const urls = thumbnailCandidates(file.thumbnailLink);
  if (!urls.length) return null;
  const token = await accessToken();
  // Only credentialed, same-provider thumbnail requests; no redirects.
  for (const url of (small ? urls.slice(-1) : urls)) {
    try {
      const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, redirect: "error", cache: "no-store" });
      if (response.ok && String(response.headers.get("content-type")).startsWith("image/")) return { file, response };
      await response.body?.cancel();
    } catch {
      // Google may reject a modified size; continue to its original thumbnail.
    }
  }
  return null;
}
