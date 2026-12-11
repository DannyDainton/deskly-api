/**
 * Deskly API Mock
 *
 * Endpoints:
 *   GET    /health           — public health check
 *   GET    /desks            — list all desks  (X-API-Key required)
 *   GET    /desks/:id        — get a single desk  (X-API-Key required)
 *   GET    /bookings         — list bookings, optional ?date= / ?deskId=  (X-API-Key required)
 *   POST   /bookings         — create a booking  (X-API-Key required)
 *   GET    /bookings/:id     — get a single booking  (X-API-Key required)
 *   DELETE /bookings/:id     — cancel a booking  (X-API-Key required)
 */
const http = require("http");
const PORT = process.env.PORT || 4500;
const JSON_HEADER = { "Content-Type": "application/json" };

// ─── seed data ───────────────────────────────────────────────────────────────

const DESKS = [
  { id: "desk-1", name: "Desk 1", zone: "north", available: true,  amenities: ["monitor", "standing"] },
  { id: "desk-2", name: "Desk 2", zone: "south", available: true,  amenities: ["monitor"] },
  { id: "desk-3", name: "Desk 3", zone: "quiet", available: false, amenities: ["monitor", "phone"] },
  { id: "desk-4", name: "Desk 4", zone: "north", available: true,  amenities: [] },
];

const SEED_BOOKINGS = [
  { id: "booking-1", deskId: "desk-1", date: "2026-12-15", bookedBy: "alice@example.com", status: "confirmed", createdAt: "2026-12-01T09:00:00Z" },
  { id: "booking-2", deskId: "desk-3", date: "2026-12-16", bookedBy: "bob@example.com",   status: "confirmed", createdAt: "2026-12-02T10:30:00Z" },
];

// ─── helpers ─────────────────────────────────────────────────────────────────

function parseBody(req) {
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch { resolve({}); }
    });
  });
}

function send(res, status, body) {
  res.writeHead(status, JSON_HEADER);
  res.end(JSON.stringify(body));
}

function requireApiKey(req, res) {
  if (!req.headers["x-api-key"]) {
    send(res, 401, { error: "Unauthorized", message: "Missing X-API-Key header." });
    return false;
  }
  return true;
}

function parseUrl(rawUrl) {
  const parsed = new URL(rawUrl, "http://localhost");
  return { pathname: parsed.pathname, params: parsed.searchParams };
}

// ─── server ──────────────────────────────────────────────────────────────────

const server = http.createServer(async (req, res) => {
  const { method } = req;
  const { pathname, params } = parseUrl(req.url);

  // @endpoint GET /health
  if (method === "GET" && pathname === "/health") {
    return send(res, 200, { status: "ok", service: "deskly-api", timestamp: new Date().toISOString() });
  }

  // @endpoint GET /desks
  if (method === "GET" && pathname === "/desks") {
    if (!requireApiKey(req, res)) return;
    const zone = params.get("zone");
    const result = zone ? DESKS.filter((d) => d.zone === zone) : DESKS;
    return send(res, 200, { desks: result, total: result.length });
  }

  // @endpoint GET /desks/:id
  const deskMatch = pathname.match(/^\/desks\/([^/]+)$/);
  if (method === "GET" && deskMatch) {
    if (!requireApiKey(req, res)) return;
    const desk = DESKS.find((d) => d.id === deskMatch[1]);
    if (!desk) return send(res, 404, { error: "Not Found", message: `Desk '${deskMatch[1]}' not found.` });
    return send(res, 200, { desk });
  }

  // load bookings from state (persisted across requests within a session)
  const bookings = (await pm.state.get("bookings")) || SEED_BOOKINGS;

  // @endpoint GET /bookings
  if (method === "GET" && pathname === "/bookings") {
    if (!requireApiKey(req, res)) return;
    let result = [...bookings];
    if (params.get("date"))   result = result.filter((b) => b.date   === params.get("date"));
    if (params.get("deskId")) result = result.filter((b) => b.deskId === params.get("deskId"));
    return send(res, 200, { bookings: result, total: result.length });
  }

  // @endpoint POST /bookings
  if (method === "POST" && pathname === "/bookings") {
    if (!requireApiKey(req, res)) return;
    const body = await parseBody(req);
    const { deskId, date, bookedBy } = body;
    if (!deskId || !date || !bookedBy) {
      return send(res, 400, { error: "Bad Request", message: "deskId, date, and bookedBy are required." });
    }
    const desk = DESKS.find((d) => d.id === deskId);
    if (!desk) return send(res, 404, { error: "Not Found", message: `Desk '${deskId}' not found.` });
    if (!desk.available) return send(res, 409, { error: "Conflict", message: `Desk '${deskId}' is not available.` });
    const newBooking = {
      id: `booking-${Date.now()}`,
      deskId,
      date,
      bookedBy,
      status: "confirmed",
      createdAt: new Date().toISOString(),
    };
    bookings.push(newBooking);
    await pm.state.set("bookings", bookings);
    return send(res, 201, { booking: newBooking });
  }

  // @endpoint GET /bookings/:id
  const bookingMatch = pathname.match(/^\/bookings\/([^/]+)$/);
  if (method === "GET" && bookingMatch) {
    if (!requireApiKey(req, res)) return;
    const booking = bookings.find((b) => b.id === bookingMatch[1]);
    if (!booking) return send(res, 404, { error: "Not Found", message: `Booking '${bookingMatch[1]}' not found.` });
    return send(res, 200, { booking });
  }

  // @endpoint DELETE /bookings/:id
  if (method === "DELETE" && bookingMatch) {
    if (!requireApiKey(req, res)) return;
    const idx = bookings.findIndex((b) => b.id === bookingMatch[1]);
    if (idx === -1) return send(res, 404, { error: "Not Found", message: `Booking '${bookingMatch[1]}' not found.` });
    const [cancelled] = bookings.splice(idx, 1);
    await pm.state.set("bookings", bookings);
    return send(res, 200, { message: "Booking cancelled.", booking: { ...cancelled, status: "cancelled" } });
  }

  send(res, 404, { error: "Not Found", message: `No handler for ${method} ${pathname}.` });
});

server.listen(PORT, () => console.log(`Deskly mock server running on port ${PORT}`));