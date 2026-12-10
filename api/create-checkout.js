// New PayMongo checkouts are retired. Existing webhook and payment records are preserved.
export default function handler(req, res) {
  return res.status(410).json({ error: "PayMongo checkout is no longer available. Please book using GCash or GoTyme Bank." });
}
