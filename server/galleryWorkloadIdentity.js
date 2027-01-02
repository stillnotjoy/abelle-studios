// Exchange a narrowly scoped Vercel workload token for a short-lived
// Google service-account access token. No persistent key is involved.
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.readonly";
const CLOUD_SCOPE = "https://www.googleapis.com/auth/cloud-platform";
export function validGalleryAudience(value) {
  return typeof value === "string" && /^https:\/\/iam\.googleapis\.com\/projects\/[0-9]+\/locations\/global\/workloadIdentityPools\/[a-z0-9-]{4,32}\/providers\/[a-z0-9-]{4,32}$/.test(value);
}
export async function exchangeGalleryToken({ email, audience, getOidcToken, fetchImpl = fetch }) {
  if (!validGalleryAudience(audience) || !/^[a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/.test(email || "")) throw new Error("Gallery workload identity is not configured.");
  const subjectToken = await getOidcToken({ audience });
  if (!subjectToken) throw new Error("Vercel workload identity token unavailable.");
  const sts = await fetchImpl("https://sts.googleapis.com/v1/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grantType: "urn:ietf:params:oauth:grant-type:token-exchange",
      audience: audience.replace(/^https:/, ""),
      scope: CLOUD_SCOPE,
      requestedTokenType: "urn:ietf:params:oauth:token-type:access_token",
      subjectTokenType: "urn:ietf:params:oauth:token-type:jwt",
      subjectToken
    })
  });
  if (!sts.ok) throw new Error(`Google workload identity exchange failed (HTTP ${sts.status}). Check the provider and its attribute condition.`);
  const { access_token: federatedToken } = await sts.json();
  if (!federatedToken) throw new Error("Google returned no federated token.");
  const iam = await fetchImpl(`https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(email)}:generateAccessToken`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${federatedToken}` },
    body: JSON.stringify({ scope: [DRIVE_SCOPE], lifetime: "900s" })
  });
  if (!iam.ok) throw new Error(`Google service account impersonation failed (HTTP ${iam.status}). Check the Workload Identity User binding and IAM Credentials API.`);
  const data = await iam.json();
  const expires = Date.parse(data.expireTime);
  if (!data.accessToken || !Number.isFinite(expires) || expires <= Date.now()) throw new Error("Google returned an invalid Drive access token.");
  return { token: data.accessToken, expires };
}
