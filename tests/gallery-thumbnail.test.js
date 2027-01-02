import { test } from "node:test";
import assert from "node:assert/strict";
import { thumbnailCandidates } from "../server/galleryDrive.js";
test("larger Google thumbnail rendition is optional and preserves the original URL", () => {
  const link = "https://lh3.googleusercontent.com/drive-storage/synthetic=s220?x=1";
  assert.deepEqual(thumbnailCandidates(link), [
    "https://lh3.googleusercontent.com/drive-storage/synthetic=s1400?x=1",
    link
  ]);
  const unknown = "https://lh3.googleusercontent.com/drive-storage/synthetic";
  assert.deepEqual(thumbnailCandidates(unknown), [unknown]);
});
test("thumbnail requests never target other hosts, unsafe schemes or ports", () => {
  for (const link of ["https://googleusercontent.com.evil.test/file=s220", "http://lh3.googleusercontent.com/file=s220", "https://lh3.googleusercontent.com:8080/file=s220", "https://user:secret@lh3.googleusercontent.com/file=s220", "not-a-URL"]) {
    assert.deepEqual(thumbnailCandidates(link), []);
  }
});
