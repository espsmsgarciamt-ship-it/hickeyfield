// All store rules. Pure functions over one plain state object, so they can be tested.
import { SEED_PRODUCTS } from "./seed.js";
import { cleanEvent } from "./events.js";
import { setStock, isDay } from "./stock.js";
import { allSales } from "./reports.js";

export const OTHERS = "others";
const SEED_CATEGORIES = [
  ["snacks", "Snacks", "🍿"],
  ["beverages", "Drinks", "🥤"],
  ["pantry", "Pantry", "🧂"],
  ["bakery-grains", "Grains & Bakery", "🍞"],
  ["fresh-frozen", "Fresh & Frozen", "🐟"],
  ["native-delicacies", "Native Delicacies", "🍡"],
  [OTHERS, "Others", "📦"],
];

export function createState() {
  return {
    version: 1,
    storeName: "Tindahan ni Aling Neneng",
    cashier: "Aling Neneng",
    categories: SEED_CATEGORIES.map(([id, name, icon]) => ({ id, name, icon })),
    products: SEED_PRODUCTS.map(([id, name, price, stock, category]) => ({
      id, name, price, cost: null, stock, restock: stock, category, barcode: "",
    })),
    cart: [],
    sales: [],
    nextProductId: 1 + Math.max(...SEED_PRODUCTS.map((p) => p[0])),
    nextSaleNumber: 1,
    pin: null,
    approvalPin: null,
    cancelNeedsApproval: true,
    clerkPhone: false,
    clerkNames: [], // who has sold on this phone, latest first
    // Bluetooth sync (see sync.js)
    manager: null, // clerk's phone: the manager's phone it reports to
    outbox: [], // clerk's phone: not yet received by the manager
    receiving: false, // manager's phone
    staff: {}, // manager's phone: clerks by Bluetooth address
    cloud: null, // the online store this phone belongs to (see cloud.js)
  };
}

// Money is added up in centavos so that 0.1 × 3 is exactly 0.30.
const cents = (n) => Math.round(n * 100);
const money = (c) => c / 100;

const text = (v, what, max = 80) => {
  const out = String(v ?? "").trim().slice(0, max);
  if (!out) throw new Error(`Enter a ${what}.`);
  return out;
};
const amount = (v, what) => {
  const n = Number(v);
  if (String(v ?? "").trim() === "" || !Number.isFinite(n) || n < 0 || n > 1e7) throw new Error(`Enter a valid ${what}.`);
  return n;
};
const count = (v, what) => {
  const n = amount(v, what);
  if (!Number.isInteger(n)) throw new Error(`Enter a whole number for ${what}.`);
  return n;
};

// Ids of items added online are far larger than any price or count.
const identifier = (v) => {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error("Bad id.");
  return n;
};
const optionalCost = (v) => (v == null || String(v).trim() === "" ? null : money(cents(amount(v, "cost price"))));

export const getProduct = (s, id) => s.products.find((p) => p.id === id);
export const getCategory = (s, id) => s.categories.find((c) => c.id === id) ?? s.categories.find((c) => c.id === OTHERS);
// A 12-digit UPC is the same code as its 13-digit form with a leading 0.
const canonical = (code) => String(code ?? "").trim().replace(/^0(\d{12})$/, "$1");

export const findByBarcode = (s, code) => {
  const clean = canonical(code);
  return clean ? s.products.find((p) => canonical(p.barcode) === clean) : undefined;
};

export function filterProducts(s, query = "", category = "all") {
  const q = query.trim().toLowerCase();
  return s.products.filter(
    (p) => (category === "all" || p.category === category) && (!q || p.name.toLowerCase().includes(q) || p.barcode.includes(q)),
  );
}

/** Creates a product, or updates it when input.id names one. */
export function saveProduct(s, input) {
  const existing = input.id == null ? undefined : getProduct(s, input.id);
  const barcode = String(input.barcode ?? "").trim().slice(0, 64);
  const owner = findByBarcode(s, barcode);
  if (owner && owner !== existing) throw new Error(`That barcode already belongs to ${owner.name}.`);
  const stock = count(input.stock, "stock");
  const fields = {
    name: text(input.name, "product name"),
    price: money(cents(amount(input.price, "price"))),
    stock,
    category: getCategory(s, input.category).id,
    barcode,
    cost: input.cost === undefined ? (existing?.cost ?? null) : optionalCost(input.cost),
  };
  if (existing) {
    // A new stock count also becomes the level that "Restock" returns to.
    if (stock !== existing.stock) existing.restock = stock;
    setStock(existing, stock);
    return Object.assign(existing, fields);
  }
  const product = { id: s.nextProductId++, ...fields, restock: stock };
  s.products.push(product);
  return product;
}

/** A delivery with its date, so old stock can be found later. */
export function addStock(s, id, { qty, received, expiry }) {
  const product = getProduct(s, id);
  if (!product) throw new Error("Choose a product.");
  const n = count(qty, "how many arrived");
  if (!n) throw new Error("Enter how many arrived.");
  if (!isDay(received)) throw new Error("Enter the date received.");
  if (expiry && !isDay(expiry)) throw new Error("Enter a valid expiry date.");
  product.batches = product.batches || [];
  product.batches.push({ received, expiry: expiry || "", left: n });
  product.stock += n;
  product.restock = Math.max(product.restock, product.stock);
  return product;
}

export function deleteProduct(s, id) {
  s.products = s.products.filter((p) => p.id !== id);
  s.cart = s.cart.filter((l) => l.id !== id);
}

export function saveCategory(s, { id, name, icon }) {
  const clean = text(name, "category name", 30);
  if (s.categories.some((c) => c.id !== id && c.name.toLowerCase() === clean.toLowerCase())) {
    throw new Error("A category with that name already exists.");
  }
  const existing = s.categories.find((c) => c.id === id);
  const mark = String(icon || "📦").slice(0, 8);
  if (existing) return Object.assign(existing, { name: clean, icon: mark });
  const category = { id: `c-${Date.now().toString(36)}-${s.categories.length}`, name: clean, icon: mark };
  s.categories.splice(s.categories.findIndex((c) => c.id === OTHERS), 0, category);
  return category;
}

export function deleteCategory(s, id) {
  if (id === OTHERS) throw new Error("The Others category cannot be deleted.");
  s.categories = s.categories.filter((c) => c.id !== id);
  for (const p of s.products) if (p.category === id) p.category = OTHERS;
}

export function setQty(s, id, qty) {
  const product = getProduct(s, id);
  if (!product) throw new Error("Product not found.");
  if (qty <= 0) {
    s.cart = s.cart.filter((l) => l.id !== id);
    return;
  }
  if (!Number.isInteger(qty)) throw new Error("Quantity must be a whole number.");
  if (qty > product.stock) throw new Error(`Not enough stock: only ${product.stock} of ${product.name}.`);
  const line = s.cart.find((l) => l.id === id);
  if (line) line.qty = qty;
  else s.cart.push({ id, qty });
}

export const addToCart = (s, id, qty = 1) => setQty(s, id, (s.cart.find((l) => l.id === id)?.qty ?? 0) + qty);

/** Whether changing this line to qty would leave nothing, which counts as cancelling the sale. */
export const emptiesSale = (s, id, qty) => qty <= 0 && s.cart.length === 1 && s.cart[0].id === id;

export function cancelSale(s) {
  s.cart = [];
}

export function cartLines(s) {
  return s.cart.map(({ id, qty }) => {
    const { name, price } = getProduct(s, id);
    return { id, name, price, qty, total: money(cents(price) * qty) };
  });
}
export const cartTotal = (s) => money(cartLines(s).reduce((a, l) => a + cents(l.total), 0));
export const cartCount = (s) => s.cart.reduce((a, l) => a + l.qty, 0);

export function rememberClerk(s, name) {
  const who = text(name, "name", 30);
  s.clerkNames = [who, ...s.clerkNames.filter((n) => n.toLowerCase() !== who.toLowerCase())].slice(0, 12);
  return who;
}

export function checkout(s, cash, seller) {
  if (!s.cart.length) throw new Error("The sale is empty.");
  const total = cartTotal(s);
  const paid = Number(cash);
  if (!Number.isFinite(paid) || cents(paid) < cents(total)) throw new Error("The cash received is less than the total.");
  if (paid > 1e7) throw new Error("The cash received is too large.");
  for (const l of s.cart) {
    const p = getProduct(s, l.id);
    if (l.qty > p.stock) throw new Error(`Not enough stock: only ${p.stock} of ${p.name}.`);
  }
  const sale = {
    number: s.nextSaleNumber++,
    at: new Date().toISOString(),
    cashier: seller || s.cashier,
    storeName: s.storeName,
    // The cost is kept with the sale, so a later price change does not rewrite old profit.
    lines: cartLines(s).map((l) => ({ ...l, cost: getProduct(s, l.id).cost })),
    items: cartCount(s),
    total,
    cash: paid,
    change: money(cents(paid) - cents(total)),
  };
  for (const l of s.cart) {
    const p = getProduct(s, l.id);
    setStock(p, p.stock - l.qty);
  }
  s.sales.unshift(sale);
  s.cart = [];
  return sale;
}

export function report(s) {
  const sales = allSales(s);
  const sold = new Map();
  for (const sale of sales) for (const l of sale.lines) sold.set(l.name, (sold.get(l.name) ?? 0) + l.qty);
  const best = [...sold].sort((a, b) => b[1] - a[1])[0];
  return { revenue: money(sales.reduce((a, x) => a + cents(x.total), 0)), count: sales.length, best: best ? { name: best[0], qty: best[1] } : null };
}

/** Puts every count back to its usual level. Sales history is kept for the monthly reports. */
export function restockAll(s) {
  for (const p of s.products) setStock(p, p.restock);
  s.cart = [];
}

export function saveSettings(s, { storeName, cashier }) {
  const name = text(storeName, "store name", 40);
  const who = text(cashier, "cashier name", 30);
  s.storeName = name;
  s.cashier = who;
}

export const exportBackup = (s) => JSON.stringify(s, null, 2);

/** Reads a backup file or saved data. Everything in it is checked, since a file can hold anything. */
export function parseBackup(json) {
  const bad = () => new Error("That file is not a valid backup.");
  try {
    const d = JSON.parse(json);
    const s = createState();
    s.categories = [];
    s.products = [];
    saveSettings(s, d);
    for (const c of d.categories) {
      const id = text(c.id, "category id", 60);
      s.categories.push({ id, name: text(c.name, "category name", 30), icon: String(c.icon || "📦").slice(0, 8) });
    }
    if (!s.categories.some((c) => c.id === OTHERS)) s.categories.push({ id: OTHERS, name: "Others", icon: "📦" });
    const ids = new Set();
    for (const p of d.products) {
      const id = identifier(p.id);
      if (ids.has(id)) throw bad();
      ids.add(id);
      s.products.push({
        id,
        name: text(p.name, "product name"),
        price: amount(p.price, "price"),
        cost: optionalCost(p.cost),
        stock: count(p.stock, "stock"),
        restock: count(p.restock, "stock"),
        category: getCategory(s, p.category).id,
        barcode: String(p.barcode ?? "").slice(0, 64),
        ...(p.batches?.length && {
          batches: p.batches.map((b) => {
            if (!isDay(b.received) || (b.expiry && !isDay(b.expiry))) throw bad();
            return { received: b.received, expiry: b.expiry || "", left: count(b.left, "stock") };
          }),
        }),
      });
    }
    s.clerkPhone = d.clerkPhone === true;
    s.clerkNames = (Array.isArray(d.clerkNames) ? d.clerkNames : []).map((n) => String(n).slice(0, 30)).filter(Boolean).slice(0, 12);
    const secret = (v) => (v ? { salt: text(v.salt, "salt", 64), hash: text(v.hash, "hash", 64) } : null);
    s.pin = secret(d.pin);
    s.approvalPin = secret(d.approvalPin);
    s.cancelNeedsApproval = d.cancelNeedsApproval !== false;
    s.manager = d.manager ? { address: text(d.manager.address, "address", 40), name: String(d.manager.name ?? "").slice(0, 60) } : null;
    s.outbox = Array.isArray(d.outbox) ? d.outbox.map(cleanEvent).filter(Boolean) : [];
    s.receiving = d.receiving === true;
    for (const [address, c] of Object.entries(d.staff ?? {})) {
      s.staff[address.slice(0, 40)] = {
        name: String(c.name ?? "").slice(0, 30),
        allowed: c.allowed === true,
        lastSeen: String(c.lastSeen ?? "").slice(0, 40),
        events: c.events.map(cleanEvent).filter(Boolean),
      };
    }
    s.cart = d.cart.filter((l) => ids.has(l.id) && Number.isInteger(l.qty) && l.qty > 0).map(({ id, qty }) => ({ id, qty }));
    s.sales = d.sales.map((x) => ({
      number: count(x.number, "number"),
      at: text(x.at, "date", 40),
      cashier: String(x.cashier ?? "").slice(0, 30),
      storeName: String(x.storeName ?? s.storeName).slice(0, 40),
      lines: x.lines.map((l) => ({ id: identifier(l.id), name: text(l.name, "name"), price: amount(l.price, "price"), qty: count(l.qty, "quantity"), total: amount(l.total, "total"), ...(l.cost != null && { cost: amount(l.cost, "cost price") }) })),
      items: count(x.items, "items"),
      total: amount(x.total, "total"),
      cash: amount(x.cash, "cash"),
      change: amount(x.change, "change"),
      ...(x.cid && { cid: String(x.cid).slice(0, 200), uid: String(x.uid ?? "").slice(0, 128) }),
    }));
    if (d.cloud) {
      s.cloud = {
        store: text(d.cloud.store, "store", 60),
        role: d.cloud.role === "owner" ? "owner" : "clerk",
        uid: text(d.cloud.uid, "user", 128),
        name: String(d.cloud.name ?? "").slice(0, 30),
        status: d.cloud.status === "allowed" ? "allowed" : "waiting",
        ...(d.cloud.before && { before: true }),
      };
    }
    s.nextProductId = Math.max(0, ...ids, Number(d.nextProductId) - 1 || 0) + 1;
    s.nextSaleNumber = Math.max(0, ...s.sales.map((x) => x.number), Number(d.nextSaleNumber) - 1 || 0) + 1;
    return s;
  } catch {
    throw bad();
  }
}

/* ---------- manager PIN ---------- */

// This stops a clerk on a shared phone from looking; it is not protection against a determined person.
async function digest(salt, pin) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}:${pin}`));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function secretFor(pin) {
  if (!/^\d{4,8}$/.test(pin)) throw new Error("Use a PIN of 4 to 8 digits.");
  const salt = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
  return { salt, hash: await digest(salt, pin) };
}
const matches = async (secret, pin) => !!secret && (await digest(secret.salt, pin)) === secret.hash;

export async function setPin(s, pin) {
  s.pin = await secretFor(pin);
}
export const checkPin = (s, pin) => matches(s.pin, pin);

/** The PIN that approves cancelling a sale. It travels to clerk phones, so it must not be the manager's. */
export async function setApprovalPin(s, pin) {
  if (await checkPin(s, pin)) throw new Error("Use a PIN that is different from your manager PIN.");
  s.approvalPin = await secretFor(pin);
}
export const checkApproval = async (s, pin) => (await matches(s.approvalPin, pin)) || checkPin(s, pin);

/* ---------- moving data between phones ---------- */

const PRICE_LIST = "sarisari-price-list";

/** What a clerk's phone gets: built field by field, so nothing private can slip in. */
export const exportPriceList = (s) =>
  JSON.stringify({
    kind: PRICE_LIST,
    storeName: s.storeName,
    approvalPin: s.approvalPin,
    cancelNeedsApproval: s.cancelNeedsApproval,
    categories: s.categories.map(({ id, name, icon }) => ({ id, name, icon })),
    products: s.products.map(({ id, name, price, stock, restock, category, barcode }) => ({ id, name, price, stock, restock, category, barcode })),
  });

/** Tells a price list from a full backup, and checks either one. */
export function readFile(json) {
  let d;
  try {
    d = JSON.parse(json);
  } catch {
    d = null;
  }
  if (d?.kind !== PRICE_LIST) return { kind: "backup", data: parseBackup(json) };
  const data = parseBackup(JSON.stringify({ storeName: d.storeName, cashier: "Clerk", approvalPin: d.approvalPin, cancelNeedsApproval: d.cancelNeedsApproval, categories: d.categories, products: d.products, cart: [], sales: [] }));
  for (const p of data.products) p.cost = null;
  return { kind: "prices", data };
}

/** Returns the clerk phone's new state: the list's products, this phone's own name and sales. */
export function applyPriceList(current, list) {
  if (current.cloud) throw new Error("This phone is in an online store. Its list comes from the owner.");
  if (current.pin) throw new Error("This is the manager's phone. A price list is for a clerk's phone.");
  // The sale in progress stays, or reloading the list would be a way to cancel it without approval.
  const cart = current.cart
    .map(({ id, qty }) => ({ id, qty: Math.min(qty, getProduct(list, id)?.stock ?? 0) }))
    .filter((l) => l.qty > 0);
  return { ...list, cart, clerkNames: current.clerkNames, manager: current.manager, outbox: current.outbox, cashier: current.cashier, sales: current.sales, nextSaleNumber: current.nextSaleNumber, clerkPhone: true };
}
