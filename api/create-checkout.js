// Legacy checkout endpoint intentionally retired. Historical PayMongo webhooks remain available for reconciliation.
export default function handler(request, response) {
  return response.status(410).json({
    error: "This payment checkout has been retired. Refresh the booking page and choose Pay online or Pay cash in the office."
  });
}
