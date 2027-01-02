import { test } from "node:test";
import assert from "node:assert/strict";
import { exchangeGalleryToken, validGalleryAudience } from "../server/galleryWorkloadIdentity.js";

const audience = "https://iam.googleapis.com/projects/123456789012/locations/global/workloadIdentityPools/abelle-vercel/providers/vercel-oidc";
const email = "gallery-reader@synthetic-project.iam.gserviceaccount.com";
test("workload identity exchanges an audience-bound OIDC assertion for Drive read-only access", async () => {
  const calls = [];
  const result = await exchangeGalleryToken({
    email, audience,
    getOidcToken: async requested => { assert.deepEqual(requested, { audience }); return "synthetic-oidc"; },
    fetchImpl: async (url, request) => {
      calls.push({ url, request, body: JSON.parse(request.body) });
      if (calls.length === 1) return Response.json({ access_token: "synthetic-federated" });
      return Response.json({ accessToken: "synthetic-drive", expireTime: new Date(Date.now() + 900000).toISOString() });
    }
  });
  assert.equal(calls[0].url, "https://sts.googleapis.com/v1/token");
  assert.equal(calls[0].body.audience, audience.replace("https:", ""));
  assert.equal(calls[0].body.subjectToken, "synthetic-oidc");
  assert.equal(calls[1].url, `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(email)}:generateAccessToken`);
  assert.deepEqual(calls[1].body.scope, ["https://www.googleapis.com/auth/drive.readonly"]);
  assert.equal(calls[1].body.lifetime, "900s");
  assert.equal(calls[1].request.headers.Authorization, "Bearer synthetic-federated");
  assert.equal(result.token, "synthetic-drive");
});
test("invalid workload providers are rejected before any token is sent", async () => {
  assert(!validGalleryAudience("https://example.com/"));
  await assert.rejects(exchangeGalleryToken({ email, audience: "https://example.com/", getOidcToken: async () => { throw Error("not called"); } }), /not configured/);
});
test("failed federation never attempts service account impersonation", async () => {
  let requests = 0;
  await assert.rejects(exchangeGalleryToken({ email, audience, getOidcToken: async () => "synthetic", fetchImpl: async () => { requests++; return new Response("", { status: 403 }); } }), /exchange failed/);
  assert.equal(requests, 1);
});
