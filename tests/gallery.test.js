import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { newCode, newSlug, validSlug, digestCode, safeEqual, issueSession, verifySession, isOpen, cookieName, readCookie, sessionCookie, publicPhoto, assertDirectChild } from "../server/gallerySecurity.js";
const secret = "test-only-long-synthetic-secret-not-production";
const now = 1800000000000;
const gallery = () => ({ slug: newSlug(), access_hash: digestCode(newCode()), session_version: randomUUID(), published: true, expires_at: null });
test("access codes and slugs have high entropy and are safe for URLs", () => {
  const code = newCode();
  assert.match(code, /^[A-Za-z0-9_-]{24}$/);
  assert.equal(new Set(Array.from({length: 1000}, newCode)).size, 1000);
  assert(validSlug(newSlug()));
  assert(!validSlug("../admin"));
  assert(safeEqual(digestCode(code), digestCode(code)));
  assert(!safeEqual(digestCode(code), digestCode(newCode())));
});
test("sessions are bound to the correct gallery, code, and version", () => {
  const g = gallery(), token = issueSession(g, secret, now);
  assert(verifySession(g, token, secret, now));
  assert(!verifySession(gallery(), token, secret, now));
  assert(!verifySession({...g, access_hash: digestCode(newCode())}, token, secret, now));
  assert(!verifySession({...g, session_version: randomUUID()}, token, secret, now));
  assert(!verifySession({...g, published: false}, token, secret, now));
  assert(!verifySession(g, token, "wrong secret", now));
  assert(!verifySession(g, token.slice(0,-1) + (token.endsWith("A") ? "B" : "A"), secret, now));
  assert(!verifySession(g, token, secret, now + 8 * 3600000));
});
test("gallery expiry applies even to an existing session", () => {
  const g = {...gallery(), expires_at: new Date(now + 120000).toISOString()}, token = issueSession(g, secret, now);
  assert(isOpen(g, now));
  assert(!isOpen(g, now + 120000));
  assert(!verifySession(g, token, secret, now + 120000));
});
test("session cookies cannot be read by Javascript and do not cross sites", () => {
  const g = gallery(), name = cookieName(g.slug);
  assert.match(sessionCookie(g.slug, "test"), /Secure; HttpOnly; SameSite=Strict/);
  assert.equal(readCookie("irrelevant=x; " + name + "=token", name), "token");
  assert.match(sessionCookie(g.slug, "", true), /Max-Age=0/);
});
test("only direct, untrashed photo children are exposed", () => {
  const file = {id:"photo",name:"portrait.jpg",mimeType:"image/jpeg",parents:["folder"],thumbnailLink:"https://private.example/",size:"123"};
  assert(assertDirectChild(file, "folder"));
  assert(!assertDirectChild(file, "other"));
  assert(!assertDirectChild({...file, trashed:true}, "folder"));
  assert(!assertDirectChild({...file, mimeType:"image/svg+xml"}, "folder"));
  assert(!assertDirectChild({...file, mimeType:"application/vnd.google-apps.shortcut"}, "folder"));
  assert(!("thumbnailLink" in publicPhoto(file)));
  assert(!("parents" in publicPhoto(file)));
  assert(assertDirectChild({parents:["root"],mimeType:"application/vnd.google-apps.folder"},"root","folder"));
});
