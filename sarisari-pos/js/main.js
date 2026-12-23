import * as S from "./store.js";
import { h, svg, $, peso, when } from "./dom.js";
import { eanSvg, isEan13, nextStoreCode } from "./ean.js";
import { openScanner, closeScanner, setupScanner } from "./scanner.js";
import { load, save, KEY } from "./storage.js";
import { receipt } from "./receipt.js";
import { printPage, saveBlob, shareFile } from "./native.js";
import { showGate } from "./gate.js";
import { THEMES, currentTheme, applyTheme } from "./theme.js";

let { state, problem } = load();
let tab = "products";
let category = "all";
let cash = "";
let role = null; // "manager" or "clerk" once someone has signed in
const isManager = () => role === "manager";

const ICONS = ["🧴", "🧼", "🚬", "✏️", "💊", "📦", "🍿", "🥤", "🧂", "🍞", "🐟", "🍡", "🍬", "🥫", "🧊", "🔋"];
const sheet = $("#sheet");

/* ---------- shared ---------- */

// Held here because redrawing a dialog can remove the element from the page.
const toastBox = $("#toast");
let toastTimer;
function toast(message) {
  // Inside the open dialog, otherwise the dialog would cover it.
  const host = document.querySelector("dialog[open]") ?? document.body;
  host.append(toastBox);
  toastBox.replaceChildren(h("div", {}, message));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastBox.replaceChildren(), 2600);
}

/** Runs a change, saves it and redraws. Shows the reason if the change is refused. */
function act(change) {
  try {
    const result = change();
    if (!save(state)) toast("Could not save on this device. Export a backup now.");
    render();
    return result ?? true;
  } catch (error) {
    toast(error.message);
    return false;
  }
}

function open(...content) {
  sheet.replaceChildren(...content.flat());
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
}
const close = () => sheet.open && sheet.close();

const button = (label, onclick, cls = "btn", extra = {}) => h("button", { type: "button", class: cls, onclick, ...extra }, label);
const field = (label, props) => h("label", { class: "f" }, label, h("input", { autocomplete: "off", ...props }));

function print(node) {
  $("#print").replaceChildren(node);
  printPage(state.storeName);
}

/* ---------- screens ---------- */

function render() {
  document.body.dataset.role = role ?? "clerk";
  if (!isManager() && tab === "reports") tab = "products";
  $("#eyebrow").textContent = isManager() ? "👩‍💼 Manager" : "🧑 Store clerk";
  if (category !== "all" && !state.categories.some((c) => c.id === category)) category = "all";
  $("#store-name").textContent = state.storeName;
  document.title = `${state.storeName} — POS`;
  document.body.dataset.tab = tab;
  for (const name of ["products", "sale", "reports"]) {
    $(`#view-${name}`).hidden = name !== tab;
    $(`nav [data-tab=${name}]`).classList.toggle("on", name === tab);
  }
  $("#badge").textContent = S.cartCount(state) || "";
  renderProducts();
  renderSale();
  renderReports();
}

function renderProducts() {
  const chip = (id, label) => button(label, () => { category = id; render(); }, `chip${category === id ? " on" : ""}`);
  $("#chips").replaceChildren(
    chip("all", "All"),
    ...state.categories.map((c) => chip(c.id, c.name)),
    button("＋", () => categoryForm(), "chip add manager", { "aria-label": "New category" }),
    button("Manage", manageCategories, "chip add manager"),
  );
  const list = S.filterProducts(state, $("#search").value, category);
  $("#product-list").replaceChildren(
    ...list.map((p) =>
      h("div", { class: "row", "data-product": p.name },
        h("button", { type: "button", class: "main", onclick: () => productForm({ id: p.id }) },
          h("span", { class: "ico" }, S.getCategory(state, p.category).icon),
          h("span", { class: "grow" }, h("b", {}, p.name), h("small", {}, p.stock ? `${p.stock} in stock` : "Out of stock"))),
        h("span", { class: "price" }, peso(p.price)),
        button("+", () => act(() => { S.addToCart(state, p.id); toast(`Added: ${p.name}`); }), "plus", { "aria-label": `Add ${p.name} to sale`, disabled: !p.stock }),
        isManager() && button("🗑", () => removeProduct(p), "icon-btn", { "aria-label": `Remove ${p.name}` }))),
  );
  if (!list.length) $("#product-list").append(h("p", { class: "empty" }, "No products found."));
}

function removeProduct(p) {
  if (confirm(`Remove ${p.name}?`) && act(() => S.deleteProduct(state, p.id))) {
    close();
    toast(`Removed: ${p.name}`);
  }
}

function renderSale() {
  const view = $("#view-sale");
  const lines = S.cartLines(state);
  const scanNext = button("📷 Scan next item", scan, "btn alt");
  if (!lines.length) {
    cash = "";
    view.replaceChildren(h("h2", {}, "Current sale"), h("p", { class: "empty" }, "No items yet. Scan a barcode or tap + on a product."), scanNext);
    return;
  }
  const total = S.cartTotal(state);
  const change = h("b", { id: "change" });
  const complete = button("Complete sale", finishSale, "btn", { id: "complete" });
  const input = h("input", { id: "cash", type: "number", inputmode: "decimal", min: "0", step: "0.01", value: cash, placeholder: "0.00" });
  const quick = [["Exact", total], ...[20, 50, 100, 200, 500, 1000].filter((n) => n > total).slice(0, 3).map((n) => [`₱${n}`, n])];
  const update = () => {
    cash = input.value;
    const enough = cash !== "" && Number(cash) >= total;
    change.textContent = enough ? peso(Math.round((Number(cash) - total) * 100) / 100) : "—";
    complete.disabled = !enough;
  };
  input.addEventListener("input", update);
  input.addEventListener("keydown", (e) => e.key === "Enter" && !complete.disabled && finishSale());

  view.replaceChildren(
    h("h2", {}, "Current sale"),
    ...lines.map((l) =>
      h("div", { class: "row" },
        h("div", { class: "grow" }, h("b", {}, l.name), h("small", {}, `${peso(l.price)} each`)),
        h("div", { class: "step" },
          button("−", () => act(() => S.setQty(state, l.id, l.qty - 1)), "", { "aria-label": `Less ${l.name}` }),
          String(l.qty),
          button("+", () => act(() => S.setQty(state, l.id, l.qty + 1)), "", { "aria-label": `More ${l.name}` })),
        h("b", { class: "price" }, peso(l.total)))),
    h("div", { class: "total" }, h("span", {}, "Total"), h("b", { id: "total" }, peso(total))),
    h("label", { class: "f" }, "Cash received (₱)", input),
    h("div", { class: "chips" }, quick.map(([label, value]) => button(label, () => { input.value = value; update(); }, "chip"))),
    h("div", { class: "change" }, h("span", {}, "Change"), change),
    complete,
    scanNext,
  );
  update();
}

function renderReports() {
  if (!isManager()) return $("#view-reports").replaceChildren();
  const r = S.report(state);
  const stat = (label, value, wide) => h("div", { class: `stat${wide ? " wide" : ""}` }, h("small", {}, label), h("b", {}, value));
  $("#view-reports").replaceChildren(
    h("h2", {}, "Sales report"),
    h("div", { class: "stats" },
      stat("Total revenue", peso(r.revenue)), stat("Sales", String(r.count)),
      stat("Best seller", r.best ? `${r.best.name} (${r.best.qty})` : "No sales yet", true)),
    h("h3", {}, "Transactions"),
    ...state.sales.map((sale) =>
      h("div", { class: "row" },
        h("div", { class: "grow" }, h("b", {}, `Sale #${sale.number} · ${peso(sale.total)}`), h("small", {}, `${when(sale.at)} · ${sale.items} items`)),
        button("Receipt 🧾", () => showReceipt(sale), "icon-btn"))),
  );
  if (!state.sales.length) $("#view-reports").append(h("p", { class: "empty" }, "No sales yet."));
}

/* ---------- selling ---------- */

function finishSale() {
  const sale = act(() => {
    const done = S.checkout(state, Number(cash));
    cash = "";
    return done;
  });
  if (sale) showReceipt(sale, true);
}

function showReceipt(sale, justSold = false) {
  open(
    h("h2", {}, justSold ? "Sale complete ✓" : `Sale #${sale.number}`),
    receipt(sale),
    h("div", { class: "two" },
      button("🖨 Print", () => print(receipt(sale))),
      button(justSold ? "New sale" : "Close", () => { close(); if (justSold) { tab = "products"; render(); } }, "btn alt")),
  );
}

function sellByCode(code) {
  const product = S.findByBarcode(state, code);
  if (!product) return productForm({ barcode: code, sell: true });
  close();
  if (act(() => S.addToCart(state, product.id))) {
    tab = "sale";
    render();
    toast(`Added: ${product.name}`);
  }
}
const scan = () => openScanner(sellByCode);

/* ---------- products ---------- */

/** Looks up a name in the free Open Food Facts database. Failing is normal. */
async function lookupName(code) {
  try {
    const res = await fetch(`https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=product_name,quantity`, { signal: AbortSignal.timeout(5000) });
    const { product } = await res.json();
    return [product?.product_name, product?.quantity].filter(Boolean).join(" ").slice(0, 80);
  } catch {
    return "";
  }
}

function productForm({ id, barcode = "", sell = false, draft }) {
  if (!isManager()) return barcode ? toast("New barcode. Ask the manager to add this product.") : undefined;
  const product = id == null ? undefined : S.getProduct(state, id);
  const v = draft ?? product ?? { name: "", cost: "", price: "", stock: "", category: category === "all" ? S.OTHERS : category, barcode };
  const name = field("Product name", { name: "name", value: v.name, maxlength: 80 });
  const cost = field("Cost price / puhunan (₱)", { name: "cost", type: "number", inputmode: "decimal", min: 0, step: "0.01", value: v.cost ?? "" });
  const price = field("Selling price (₱)", { name: "price", type: "number", inputmode: "decimal", min: 0, step: "0.01", value: v.price });
  const stock = field("Stock", { name: "stock", type: "number", inputmode: "numeric", min: 0, step: 1, value: v.stock });
  const code = field("Barcode", { name: "barcode", value: v.barcode, maxlength: 64, placeholder: "Scan or type" });
  const select = h("select", { name: "category" },
    state.categories.map((c) => h("option", { value: c.id }, `${c.icon} ${c.name}`)),
    h("option", { value: "__new" }, "＋ New category"));
  select.value = S.getCategory(state, v.category).id;
  const note = h("p", { class: "note" });
  const profit = h("b", { id: "profit" });
  const margin = () => {
    const [c, p] = [cost, price].map((f) => f.querySelector("input").value);
    profit.textContent = c === "" || p === "" ? "—" : peso(Math.round((p - c) * 100) / 100);
  };
  cost.addEventListener("input", margin);
  price.addEventListener("input", margin);
  margin();
  const codeInput = code.querySelector("input");
  const nameInput = name.querySelector("input");

  const read = () => ({
    name: nameInput.value, cost: cost.querySelector("input").value, price: price.querySelector("input").value, stock: stock.querySelector("input").value,
    category: select.value === "__new" ? v.category : select.value, barcode: codeInput.value,
  });
  let previous = select.value;
  select.addEventListener("change", () => {
    if (select.value !== "__new") return void (previous = select.value);
    const kept = { ...read(), category: previous };
    categoryForm(undefined, (created) => productForm({ id, sell, draft: { ...kept, category: created?.id ?? kept.category } }));
  });

  const submit = (e) => {
    e.preventDefault();
    let soldOut = false;
    const saved = act(() => {
      const p = S.saveProduct(state, { ...read(), id });
      if (sell) {
        if (p.stock > 0) S.addToCart(state, p.id);
        else soldOut = true;
      }
      return p;
    });
    if (!saved) return;
    const createdCode = saved.barcode !== v.barcode && saved.barcode.startsWith("20") && isEan13(saved.barcode);
    if (sell) tab = "sale";
    render();
    if (createdCode) showLabel(saved);
    else close();
    toast(soldOut ? "Saved. Stock is 0, so it was not added to the sale." : `Saved: ${saved.name}`);
  };

  open(
    h("h2", {}, product ? "Edit product" : "Add product"),
    barcode && h("p", { class: "note" }, "This barcode is not in your list yet."),
    h("form", { onsubmit: submit, novalidate: true },
      name, note,
      h("div", { class: "two" }, cost, price),
      h("div", { class: "change", style: "margin:0 0 10px" }, h("span", {}, "Profit each"), profit),
      stock,
      h("label", { class: "f" }, "Category", select),
      code,
      h("div", { class: "two" },
        button("📷 Scan it", () => openScanner((c) => { codeInput.value = c; }), "btn alt"),
        button("▮▯▮ Create a barcode", () => {
          if (codeInput.value.trim()) return toast("Clear the barcode box first.");
          codeInput.value = nextStoreCode(state.products.map((p) => p.barcode));
        }, "btn alt")),
      h("button", { class: "btn" }, sell ? "Save & add to sale" : "Save product"),
      product && isEan13(product.barcode) && button("Barcode & stickers", () => showLabel(product), "btn alt"),
      product && button("Remove product", () => removeProduct(product), "btn danger"),
      button("Cancel", close, "ghost")),
  );

  if (barcode && !draft && /^\d{8,13}$/.test(barcode)) {
    note.textContent = "Looking up the name…";
    lookupName(barcode).then((found) => {
      note.textContent = "";
      if (found && !nameInput.value && codeInput.value === barcode) {
        nameInput.value = found;
        note.textContent = "✓ Name filled in automatically. You can edit it.";
      }
    });
  }
}

/* ---------- barcode labels ---------- */

const bars = (p, height) => [svg(eanSvg(p.barcode, height)), h("div", { class: "num" }, p.barcode)];

function showLabel(p) {
  open(
    h("h2", {}, "Barcode"),
    h("div", { class: "label" }, h("b", {}, p.name), bars(p, 70), h("h2", {}, peso(p.price))),
    button("🖨 Print stickers", () => stickers(p)),
    button("⬇ Save as picture", () => savePicture(p), "btn alt"),
    button("Done", close, "ghost"),
  );
}

function stickers(p) {
  const grid = h("div", { class: "sheet-grid" });
  const go = h("button", { type: "button", class: "btn", onclick: () => print(grid.cloneNode(true)) });
  const qty = field("How many stickers", { type: "number", inputmode: "numeric", min: 1, max: 120, value: 12 });
  const input = qty.querySelector("input");
  const draw = () => {
    const n = Math.min(120, Math.max(1, Math.floor(Number(input.value)) || 1));
    grid.replaceChildren(...Array.from({ length: n }, () => h("div", { class: "sticker" }, h("b", {}, `${p.name} · ${peso(p.price)}`), bars(p, 45))));
    go.textContent = `🖨 Print ${n} stickers`;
  };
  input.addEventListener("input", draw);
  draw();
  open(h("h2", {}, "Print stickers"), qty, grid, go, button("Back", () => showLabel(p), "ghost"));
}

function savePicture(p) {
  const image = new Image();
  image.onload = () => {
    const canvas = h("canvas", { width: 600, height: 400 });
    const g = canvas.getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, 600, 400);
    g.imageSmoothingEnabled = false;
    g.drawImage(image, 66, 80, 468, 210); // 4 pixels per bar, so it stays sharp
    g.fillStyle = "#000";
    g.textAlign = "center";
    g.font = "bold 32px sans-serif";
    g.fillText(p.name, 300, 52, 560);
    g.font = "24px monospace";
    g.fillText(p.barcode, 300, 322);
    g.font = "bold 40px sans-serif";
    g.fillText(peso(p.price), 300, 375);
    canvas.toBlob((blob) => saveBlob(`barcode-${p.barcode}.png`, blob), "image/png");
  };
  image.src = "data:image/svg+xml," + encodeURIComponent(eanSvg(p.barcode, 105));
}

/* ---------- categories ---------- */

function categoryForm(existing, done) {
  let icon = existing?.icon ?? ICONS[0];
  const name = field("Name", { value: existing?.name ?? "", maxlength: 30 });
  const picks = ICONS.map((i) => button(i, () => { icon = i; mark(); }, "chip", { "aria-label": `Icon ${i}` }));
  const mark = () => picks.forEach((b) => b.classList.toggle("on", b.textContent === icon));
  mark();
  const leave = (result) => (done ? done(result) : existing ? manageCategories() : close());
  open(
    h("h2", {}, existing ? "Edit category" : "New category"),
    h("form", { onsubmit: (e) => {
      e.preventDefault();
      const saved = act(() => S.saveCategory(state, { id: existing?.id, name: name.querySelector("input").value, icon }));
      if (saved) leave(saved);
    } },
      name,
      h("div", { class: "chips" }, picks),
      h("button", { class: "btn" }, "Save category"),
      button("Cancel", () => leave(), "ghost")),
  );
}

function manageCategories() {
  open(
    h("h2", {}, "Categories"),
    state.categories.map((c) => {
      const used = state.products.filter((p) => p.category === c.id).length;
      return h("div", { class: "row" },
        h("span", { class: "ico" }, c.icon),
        h("div", { class: "grow" }, h("b", {}, c.name), h("small", {}, `${used} products`)),
        button("✏️", () => categoryForm(c), "icon-btn", { "aria-label": `Edit ${c.name}` }),
        c.id !== S.OTHERS && button("🗑", () => {
          if (confirm(`Delete ${c.name}? Its products move to Others.`) && act(() => S.deleteCategory(state, c.id))) manageCategories();
        }, "icon-btn", { "aria-label": `Delete ${c.name}` }));
    }),
    button("＋ New category", () => categoryForm(undefined, manageCategories), "dashed"),
    button("Close", close, "ghost"),
  );
}

/* ---------- settings, sharing and backup ---------- */

const today = () => new Date().toISOString().slice(0, 10);

// One hidden file picker, used by Settings and by the sign-in screen.
const picker = h("input", { type: "file", accept: ".json,.txt,application/json", hidden: true, id: "import-file" });
document.body.append(picker);
picker.addEventListener("change", async () => {
  if (!picker.files[0]) return;
  try {
    const { kind, data } = S.readFile(await picker.files[0].text());
    if (kind === "prices") {
      const next = S.applyPriceList(state, data);
      if (!confirm("Load this price list? Products and prices on this phone will be replaced.")) return;
      if (!act(() => { state = next; })) return;
      close();
      $("#gate").close();
      enter("clerk");
      toast("Price list loaded.");
    } else {
      // A full backup holds cost prices and sales, so only a signed-in manager may load it.
      if (!isManager()) throw new Error("Only the manager can load a full backup.");
      if (!confirm("Replace everything on this device with the backup?")) return;
      if (!act(() => { state = data; })) return;
      close();
      toast("Backup restored.");
      start();
    }
  } catch (error) {
    toast(error.message);
  } finally {
    picker.value = "";
  }
});
const importFile = () => picker.click();

function sendDialog() {
  open(
    h("h2", {}, "Send to another phone"),
    h("p", { class: "note" }, "A price list has products and selling prices, with no cost prices or sales."),
    button("📤 Share price list", () => shareFile(`price-list-${today()}.json`, S.exportPriceList(state))),
    button("⬇ Save price list", () => saveBlob(`price-list-${today()}.json`, new Blob([S.exportPriceList(state)], { type: "application/json" })), "btn alt"),
    h("h3", {}, "For another manager"),
    h("p", { class: "note" }, "A full backup has everything, including cost prices. Never send it to a clerk."),
    button("🔒 Share full backup", () => shareFile(`store-backup-${today()}.json`, S.exportBackup(state)), "btn alt"),
    button("Back", settings, "ghost"),
  );
}

function themePicker() {
  return [
    h("h3", {}, "Color theme"),
    h("div", { class: "themes" }, THEMES.map(([id, name]) =>
      button(name, () => { applyTheme(id); settings(); }, `chip${currentTheme() === id ? " on" : ""}`, { "aria-pressed": String(currentTheme() === id) }))),
  ];
}

function settings() {
  const store = field("Store name", { value: state.storeName, maxlength: 40 });
  const cashier = field("Cashier name", { value: state.cashier, maxlength: 30 });
  if (!isManager()) store.hidden = true;
  const save = h("form", { onsubmit: (e) => {
    e.preventDefault();
    if (act(() => S.saveSettings(state, { storeName: store.querySelector("input").value, cashier: cashier.querySelector("input").value }))) {
      close();
      toast("Saved.");
    }
  } }, store, cashier, h("button", { class: "btn" }, "Save"));

  const forManager = () => [
    h("h3", {}, "Other phones"),
    button("📤 Send to another phone", sendDialog, "btn alt"),
    button("⬇ Export backup", () => saveBlob(`store-backup-${today()}.json`, new Blob([S.exportBackup(state)], { type: "application/json" })), "btn alt"),
    button("⬆ Import backup", importFile, "btn alt"),
    h("h3", {}, "Start over"),
    button("Restock & reset sales", () => {
      if (confirm("Restock all items and erase the sales records?") && act(() => S.restockAndReset(state))) close();
    }, "btn danger"),
  ];

  open(
    h("h2", {}, "Settings"),
    save,
    themePicker(),
    isManager() ? forManager() : state.clerkPhone && [h("h3", {}, "Prices"), button("⬆ Import price list", importFile, "btn alt")],
    button("Switch user", () => { close(); signIn(); }, "btn alt"),
    button("Close", close, "ghost"),
  );
}

/* ---------- signing in ---------- */

function enter(who) {
  role = who;
  tab = "products";
  cash = "";
  render();
}

const signIn = () => showGate({ state: () => state, persist: () => save(state), enter, importFile });

// A clerk's own phone goes straight to selling. Anywhere else, ask who it is.
function start() {
  if (state.clerkPhone) {
    $("#gate").close();
    enter("clerk");
  } else {
    role = null;
    render();
    signIn();
  }
}

/* ---------- start ---------- */

for (const b of document.querySelectorAll("nav [data-tab]")) b.addEventListener("click", () => { tab = b.dataset.tab; render(); });
$("#scan-btn").addEventListener("click", scan);
$("#settings-btn").addEventListener("click", settings);
$("#add-product").addEventListener("click", () => productForm({}));
$("#search").addEventListener("input", renderProducts);
setupScanner((code) => {
  if (!role || $("#gate").open) return;
  if (sheet.open) {
    const box = sheet.querySelector("[name=barcode]");
    if (box) box.value = code;
    return;
  }
  $("#search").value = "";
  sellByCode(code);
});
// Another tab changed the store: show the new data instead of overwriting it later.
window.addEventListener("storage", (e) => {
  if (e.key === KEY) { state = load().state; render(); }
});
// The phone's Back button: close what is open, then go to Products, then leave.
window.androidBack = () => {
  if ($("#gate").open) return false;
  if ($("#scanner").open) closeScanner();
  else if (sheet.open) close();
  else if (tab !== "products") {
    tab = "products";
    render();
  } else return false;
  return true;
};
// The sign-in screen cannot be dismissed.
$("#gate").addEventListener("cancel", (e) => e.preventDefault());
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && $("#gate").open) e.preventDefault(); });
applyTheme();
start();
if (problem) toast(problem);
