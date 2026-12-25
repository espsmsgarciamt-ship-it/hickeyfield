// What a phone sends to the online store and what it does with what arrives. No Firebase here.
import { setStock } from "./stock.js";
import { cleanEvent, str } from "./events.js";

// Until then a removed item can still be undone, unless the sale has ended.
const UNDO_TIME = 2 * 60e3;

/** Ids made on different phones must not collide. */
export const freshId = () => Date.now() * 1000 + Math.floor(Math.random() * 1000);

const publicProduct = ({ name, price, stock, restock, category, barcode }) => ({ name, price, stock, restock, category, barcode });
const privateProduct = (p) => ({ cost: p.cost ?? null, batches: (p.batches || []).map(({ received, expiry, left }) => ({ received, expiry, left })) });
export const storeDoc = (s) => ({
  name: s.storeName,
  categories: s.categories.map(({ id, name, icon }) => ({ id, name, icon })),
  cancelNeedsApproval: s.cancelNeedsApproval,
  approvalPin: s.approvalPin ? { salt: s.approvalPin.salt, hash: s.approvalPin.hash } : null,
});

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const each = (products, make) => Object.fromEntries(products.map((p) => [p.id, make(p)]));

/** What the online store is known to hold, to compare the phone against. */
export const snapshot = (s) => ({ products: each(s.products, publicProduct), private: each(s.products, privateProduct), store: storeDoc(s) });

/** A sale as it is stored online: cost prices stay off it. */
const cloudSale = ({ cid, uid, number, at, cashier, storeName, lines, items, total, cash, change }) => ({
  cid, uid, number, at, cashier, storeName, items, total, cash, change,
  lines: lines.map(({ id, name, price, qty, total: sum }) => ({ id, name, price, qty, total: sum })),
});

/**
 * The writes that bring the online store up to date with this phone, and the new base.
 * Stock is sent as the number added or taken, so two phones selling at once both count.
 */
export function changes(base, s, role, uid) {
  const owner = role === "owner";
  const ops = [];
  const now = snapshot(s);
  for (const p of s.products) {
    const id = String(p.id);
    const before = base.products[id];
    const after = now.products[id];
    if (!before) {
      if (owner) ops.push({ type: "set", path: ["products", id], data: after });
    } else {
      const stockBy = after.stock - before.stock;
      const data = {};
      if (owner) for (const key of Object.keys(after)) if (key !== "stock" && after[key] !== before[key]) data[key] = after[key];
      if (owner ? stockBy || Object.keys(data).length : stockBy < 0) ops.push({ type: "update", path: ["products", id], data, stockBy });
    }
    if (owner && !same(base.private[id], now.private[id])) ops.push({ type: "set", path: ["private", id], data: now.private[id] });
  }
  if (owner) {
    for (const id of Object.keys(base.products)) {
      if (!now.products[id]) ops.push({ type: "delete", path: ["products", id] }, { type: "delete", path: ["private", id] });
    }
    if (!same(base.store, now.store)) ops.push({ type: "update", path: [], data: now.store });
  }
  // Oldest first.
  for (const sale of [...s.sales].reverse()) {
    if (sale.cid) continue;
    sale.cid = `${uid}-${sale.number}-${Date.parse(sale.at)}`;
    sale.uid = uid;
    ops.push({ type: "set", path: ["sales", sale.cid], data: cloudSale(sale) });
  }
  // Removed items and cancelled sales, for the owner. Sales themselves went above.
  s.outbox = s.outbox.filter((e) => {
    if (e.kind === "sale") return false;
    if (s.cart.length && Date.now() - Date.parse(e.at) < UNDO_TIME) return true;
    const { id, kind, at, by = "" } = e;
    const rest = kind === "removed" ? { name: e.name, amount: e.amount } : { items: e.items, total: e.total, approved: e.approved === true };
    ops.push({ type: "set", path: ["events", id], data: { uid, kind, at, by: str(by, 30), ...rest } });
    return false;
  });
  return { ops, base: { ...base, ...now } };
}

/** @param {Object<string, object>} docs every online product by id */
export function applyProducts(base, s, docs) {
  s.products = Object.keys(docs)
    .sort((a, b) => a - b)
    .map((id) => {
      const known = base.raw?.[id] ?? base.private[id] ?? { cost: null, batches: [] };
      // Two phones can sell the last item at once; the count never shows below zero.
      const stock = Math.max(0, Math.trunc(docs[id].stock) || 0);
      const product = { id: Number(id), ...publicProduct(docs[id]), stock, cost: known.cost ?? null };
      if (known.batches?.length) {
        product.batches = known.batches.map((b) => ({ ...b }));
        setStock(product, stock);
      }
      return product;
    });
  s.cart = s.cart
    .map(({ id, qty }) => ({ id, qty: Math.min(qty, s.products.find((p) => p.id === id)?.stock ?? 0) }))
    .filter((l) => l.qty > 0);
  base.products = each(s.products, publicProduct);
  base.private = each(s.products, privateProduct);
}

export function applyPrivate(base, s, docs) {
  base.raw = docs;
  for (const p of s.products) {
    const doc = docs[p.id];
    if (!doc) continue;
    p.cost = doc.cost ?? null;
    p.batches = (doc.batches || []).map((b) => ({ ...b }));
    setStock(p, p.stock);
    base.private[p.id] = privateProduct(p);
  }
}

export function applyStore(base, s, doc) {
  s.storeName = doc.name;
  s.categories = doc.categories.map(({ id, name, icon }) => ({ id, name, icon }));
  s.cancelNeedsApproval = doc.cancelNeedsApproval !== false;
  s.approvalPin = doc.approvalPin ?? null;
  base.store = storeDoc(s);
}

const num = (v) => typeof v === "number" && v >= 0 && v <= 1e7;
const id = (v) => Number.isSafeInteger(v) && v >= 0;
const date = (v) => typeof v === "string" && !Number.isNaN(Date.parse(v));

/** A sale from the store, rebuilt field by field. Anything that would damage saved data is skipped. */
function cleanSale(x) {
  if (!x?.cid || !date(x.at) || ![x.number, x.items, x.total, x.cash, x.change].every(num) || !Array.isArray(x.lines)) return null;
  if (!x.lines.length || !x.lines.every((l) => l && id(l.id) && typeof l.name === "string" && l.name && [l.price, l.qty, l.total].every(num) && Number.isInteger(l.qty))) return null;
  if (!Number.isInteger(x.number) || !Number.isInteger(x.items)) return null;
  return {
    cid: str(x.cid, 200), uid: str(x.uid, 128), number: x.number, at: str(x.at, 40), cashier: str(x.cashier, 30), storeName: str(x.storeName, 40),
    items: x.items, total: x.total, cash: x.cash, change: x.change,
    lines: x.lines.map((l) => ({ id: l.id, name: str(l.name), price: l.price, qty: l.qty, total: l.total })),
  };
}

/** Adds sales made on other phones. The cost is the one known when the sale first arrives. */
export function applySales(s, list) {
  const known = new Set(s.sales.map((x) => x.cid));
  const added = list.map(cleanSale).filter((x) => x && !known.has(x.cid)).map((x) => ({
    ...x,
    lines: x.lines.map((l) => ({ ...l, cost: s.products.find((p) => p.id === l.id)?.cost ?? null })),
  }));
  if (added.length) s.sales = [...s.sales, ...added].sort((a, b) => b.at.localeCompare(a.at));
  return added.length;
}

/** Removals and cancels of every phone, listed with the staff on the Reports screen. */
export function applyEvents(s, list) {
  for (const key of Object.keys(s.staff)) if (key.startsWith("online:")) delete s.staff[key];
  for (const raw of list) {
    const event = raw && (raw.kind === "removed" || raw.kind === "cancel") && cleanEvent(raw);
    if (!event) continue;
    const phone = s.staff[`online:${str(raw.uid, 28)}`] || (s.staff[`online:${str(raw.uid, 28)}`] = { name: event.by || "Clerk", allowed: true, lastSeen: event.at, events: [] });
    phone.events.push(event);
  }
}
