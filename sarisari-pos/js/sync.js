// What the two phones say to each other over Bluetooth. No Bluetooth here, so it can be tested.
// The clerk's phone asks; the manager's phone records what it was told and answers with the price list.
import { getProduct, exportPriceList, readFile, applyPriceList } from "./store.js";
import { cleanEvent, str } from "./events.js";
import { setStock } from "./stock.js";

const KEEP = 20000; // events kept per clerk

const newId = () => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, "0")).join("");

/* ---------- clerk's phone ---------- */

function record(s, kind, data) {
  if (!s.clerkPhone && !s.manager && !s.cloud) return null; // the manager's own phone has nothing to send
  const event = { id: newId(), kind, at: new Date().toISOString(), by: s.cashier, ...data };
  s.outbox.push(event);
  return event.id;
}

export const recordSale = (s, sale) => record(s, "sale", { sale });
export const recordCancel = (s, { items, total, approved }) => record(s, "cancel", { items, total, approved });
export const recordRemoved = (s, { name, amount }) => record(s, "removed", { name, amount });
export const forgetEvent = (s, id) => (s.outbox = s.outbox.filter((e) => e.id !== id));
export const waitingSales = (s) => s.outbox.filter((e) => e.kind === "sale").length;

export const buildRequest = (s) => ({ type: "sync", name: s.cashier, events: s.outbox.slice(0, 200) });

/** Returns the clerk phone's next state, and whether anything on screen changed. */
export function applyReply(current, reply) {
  if (reply?.status !== "ok") return { state: current, changed: false };
  const acked = new Set(reply.ack);
  const outbox = current.outbox.filter((e) => !acked.has(e.id));
  const next = applyPriceList(current, readFile(reply.priceList).data);
  // Sales the manager has not heard about yet have still used up stock.
  for (const event of outbox) {
    if (event.kind !== "sale") continue;
    for (const line of event.sale.lines) {
      const product = getProduct(next, line.id);
      if (product) product.stock = Math.max(0, product.stock - line.qty);
    }
  }
  next.outbox = outbox;
  const changed = !current.clerkPhone || exportPriceList(current) !== exportPriceList(next);
  return { state: next, changed };
}

/* ---------- manager's phone ---------- */

/** @param {string} address the other phone's Bluetooth address, as reported by Android */
export function handleRequest(s, address, request) {
  if (request?.type !== "sync" || !Array.isArray(request.events)) return { status: "error" };
  const clerk = s.staff[address] || (s.staff[address] = { name: "", allowed: false, lastSeen: "", events: [] });
  clerk.name = str(request.name, 30) || "Clerk";
  clerk.lastSeen = new Date().toISOString();
  if (!clerk.allowed) return { status: "waiting" };

  const seen = new Set(clerk.events.map((e) => e.id));
  const ack = [];
  for (const raw of request.events) {
    const event = cleanEvent(raw);
    if (raw?.id) ack.push(str(raw.id, 40)); // malformed ones too, so they are not sent for ever
    if (!event || seen.has(event.id)) continue;
    seen.add(event.id);
    clerk.events.unshift(event);
    if (event.kind !== "sale") continue;
    for (const line of event.sale.lines) {
      const product = getProduct(s, line.id);
      // Profit uses this phone's cost price; a clerk phone has none.
      delete line.cost;
      if (product?.cost != null) line.cost = product.cost;
      if (product) setStock(product, Math.max(0, product.stock - line.qty));
    }
  }
  clerk.events.length = Math.min(clerk.events.length, KEEP);
  return { status: "ok", ack, priceList: exportPriceList(s) };
}

export function allowClerk(s, address) {
  if (s.staff[address]) s.staff[address].allowed = true;
}
export const removeClerk = (s, address) => delete s.staff[address];

/** Today's work by person: one shared phone can have had several sellers. */
export function staffToday(s, now = new Date()) {
  const day = now.toDateString();
  const people = new Map();
  for (const phone of Object.values(s.staff).filter((c) => c.allowed)) {
    for (const e of phone.events) {
      if (new Date(e.at).toDateString() !== day) continue;
      const name = (e.kind === "sale" ? e.sale.cashier : e.by) || phone.name;
      if (!people.has(name)) people.set(name, []);
      people.get(name).push(e);
    }
  }
  return [...people].map(([name, events]) => {
    events.sort((a, b) => b.at.localeCompare(a.at));
    const sold = events.filter((e) => e.kind === "sale");
    return {
      name,
      events,
      sales: sold.length,
      total: sold.reduce((a, e) => a + Math.round(e.sale.total * 100), 0) / 100,
      cancelled: events.filter((e) => e.kind === "cancel").length,
    };
  });
}
