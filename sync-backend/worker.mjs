import { DurableObject } from "cloudflare:workers";

const MAX_BYTES = 512 * 1024;
const ROOM = /^[a-f0-9]{48}$/;
const ID = /^[A-Za-z0-9_-]{1,100}$/;
const categories = new Set(["food", "trans", "stay", "ticket", "shop", "fun", "other"]);
const json = (body, status = 200) => Response.json(body, {
  status, headers: { "Cache-Control": "no-store" }
});
const shortText = (value, max) => typeof value === "string" && value.trim() && value.length <= max;
const numberMap = (value) => value === undefined || (
  value && typeof value === "object" && !Array.isArray(value) &&
  Object.entries(value).length <= 200 &&
  Object.entries(value).every(([key, number]) => shortText(key, 100) && Number.isFinite(number) && number >= 0)
);

async function readLimitedJSON(request) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("missing body");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0, body = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return JSON.parse(body + decoder.decode());
      size += value.byteLength;
      if (size > MAX_BYTES) throw new RangeError("body too large");
      body += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  }
}

function validTrip(trip) {
  if (!trip || !shortText(trip.name, 160) || typeof trip.id !== "string" || !ID.test(trip.id)) return false;
  const { members, expenses } = trip;
  if (!Array.isArray(members) || !members.length || members.length > 100 ||
      !members.every(member => shortText(member, 100)) || new Set(members).size !== members.length) return false;
  if (!Array.isArray(expenses) || expenses.length > 3000) return false;
  const memberSet = new Set(members), ids = new Set();
  for (const entry of expenses) {
    if (!entry || typeof entry.id !== "string" || !ID.test(entry.id) || ids.has(entry.id) ||
        !shortText(entry.desc, 2000) || !Number.isFinite(entry.amount) || entry.amount <= 0 ||
        !memberSet.has(entry.payer) || !categories.has(entry.cat) ||
        typeof entry.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(entry.date) ||
        !["avg", "weight", "custom"].includes(entry.mode) ||
        !Array.isArray(entry.participants) || entry.participants.length > members.length ||
        new Set(entry.participants).size !== entry.participants.length ||
        !entry.participants.every(person => memberSet.has(person)) ||
        !numberMap(entry.weights) || !numberMap(entry.customs)) return false;
    ids.add(entry.id);
  }
  return true;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const [, kind, key, extra] = url.pathname.split("/");
    if (kind !== "room" || extra !== undefined || !ROOM.test(key || "")) return json({ error: "not found" }, 404);
    const origin = request.headers.get("Origin");
    if (origin !== env.SITE_ORIGIN && origin !== "https://travel-ledger-sync-jiananwangg.pages.dev") {
      return json({ error: "forbidden" }, 403);
    }
    const cors = {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Vary": "Origin"
    };
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    const response = await env.ROOMS.get(env.ROOMS.idFromName(key)).fetch(request);
    if (response.status === 101) return response;
    const headers = new Headers(response.headers);
    for (const [header, value] of Object.entries(cors)) headers.set(header, value);
    return new Response(response.body, { status: response.status, headers });
  }
};

export class LedgerRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS ledger (id INTEGER PRIMARY KEY, revision INTEGER NOT NULL, trip TEXT NOT NULL)");
  }

  current() {
    const [row] = this.sql.exec("SELECT revision, trip FROM ledger WHERE id = 1").toArray();
    return row ? { revision: row.revision, trip: JSON.parse(row.trip) } : null;
  }

  async fetch(request) {
    if (request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      const [client, server] = Object.values(new WebSocketPair());
      const current = this.current();
      if (current) {
        this.ctx.acceptWebSocket(server);
        server.send(JSON.stringify(current));
      } else {
        server.accept();
        server.close(4004, "Room not found");
      }
      return new Response(null, { status: 101, webSocket: client });
    }
    if (request.method === "GET") {
      const current = this.current();
      if (!current) return json({ error: "room_not_found" }, 404);
      const since = new URL(request.url).searchParams.get("since");
      if (since === String(current.revision)) return new Response(null, {
        status: 204, headers: { "Cache-Control": "no-store" }
      });
      return json(current);
    }
    if (request.method !== "PUT" && request.method !== "POST") return json({ error: "method not allowed" }, 405);
    let input;
    try {
      input = await readLimitedJSON(request);
    } catch (error) {
      return json({ error: "invalid request" }, error instanceof RangeError ? 413 : 400);
    }
    if (!input || !Number.isSafeInteger(input.revision) || input.revision < 0 || !validTrip(input.trip)) {
      return json({ error: "invalid trip" }, 422);
    }

    const current = this.current();
    if ((current?.revision ?? 0) !== input.revision) return json(current, 409);
    if (current && current.trip.id !== input.trip.id) return json({ error: "trip ID mismatch" }, 422);

    // The revision check and SQLite write are synchronous in this room.
    const revision = input.revision + 1;
    this.sql.exec("INSERT OR REPLACE INTO ledger (id, revision, trip) VALUES (1, ?, ?)",
      revision, JSON.stringify(input.trip));
    await this.ctx.storage.sync();
    const snapshot = { revision, trip: input.trip };
    const message = JSON.stringify(snapshot);
    for (const socket of this.ctx.getWebSockets()) {
      try { socket.send(message); } catch { /* A disconnected peer will reconnect. */ }
    }
    return json(snapshot);
  }

  webSocketClose(socket, code, reason) {
    if (code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code)) socket.close(code, reason);
  }
}
