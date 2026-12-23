import test from "node:test";
import assert from "node:assert/strict";
import * as S from "../js/store.js";

const fresh = () => S.createState();
const crackers = { name: "Crackers", price: 55, stock: 3, category: "snacks", barcode: "4800016644931" };

test("starts with 50 products and 6 categories plus Others", () => {
  const s = fresh();
  assert.equal(s.products.length, 50);
  assert.equal(s.categories.length, 7);
  assert.equal(s.storeName, "Tindahan ni Aling Neneng");
});

test("adds a product and finds it by barcode", () => {
  const s = fresh();
  const p = S.saveProduct(s, crackers);
  assert.equal(S.findByBarcode(s, "4800016644931").id, p.id);
  assert.equal(S.findByBarcode(s, ""), undefined);
});

test("rejects bad products", () => {
  const s = fresh();
  S.saveProduct(s, crackers);
  assert.throws(() => S.saveProduct(s, { ...crackers, name: "Other" }), /barcode/i);
  assert.throws(() => S.saveProduct(s, { ...crackers, barcode: "", name: " " }), /name/i);
  assert.throws(() => S.saveProduct(s, { ...crackers, barcode: "", price: "" }), /price/i);
  assert.throws(() => S.saveProduct(s, { ...crackers, barcode: "", price: -1 }), /price/i);
  assert.throws(() => S.saveProduct(s, { ...crackers, barcode: "", stock: 1.5 }), /stock/i);
});

test("cart stops at available stock", () => {
  const s = fresh();
  const p = S.saveProduct(s, crackers);
  S.addToCart(s, p.id, 3);
  assert.throws(() => S.addToCart(s, p.id, 1), /stock/i);
  S.setQty(s, p.id, 0);
  assert.equal(s.cart.length, 0);
});

test("checkout records the sale, lowers stock and gives change", () => {
  const s = fresh();
  const p = S.saveProduct(s, { ...crackers, price: 0.1 });
  S.addToCart(s, p.id, 3);
  assert.throws(() => S.checkout(s, 0.2), /cash/i);
  const sale = S.checkout(s, 1);
  assert.equal(sale.total, 0.3);
  assert.equal(sale.change, 0.7);
  assert.equal(sale.number, 1);
  assert.equal(sale.items, 3);
  assert.equal(p.stock, 0);
  assert.equal(s.cart.length, 0);
  assert.throws(() => S.checkout(s, 5), /empty/i);
});

test("deleting a product removes it from the cart", () => {
  const s = fresh();
  S.addToCart(s, 1, 1);
  S.deleteProduct(s, 1);
  assert.equal(s.cart.length, 0);
});

test("deleting a category moves its products to Others", () => {
  const s = fresh();
  const c = S.saveCategory(s, { name: "Toiletries", icon: "🧴" });
  const p = S.saveProduct(s, { ...crackers, category: c.id });
  S.deleteCategory(s, c.id);
  assert.equal(p.category, "others");
  assert.throws(() => S.deleteCategory(s, "others"));
  assert.throws(() => S.saveCategory(s, { name: "snacks" }), /already/i);
});

test("restock restores stock levels and clears sales but keeps products", () => {
  const s = fresh();
  const p = S.saveProduct(s, crackers);
  S.addToCart(s, p.id, 2);
  S.checkout(s, 200);
  S.restockAndReset(s);
  assert.equal(S.getProduct(s, p.id).stock, 3);
  assert.equal(s.sales.length, 0);
});

test("backup round-trips and rejects junk", () => {
  const s = fresh();
  S.saveSettings(s, { storeName: "Tindahan ni Maria", cashier: "Maria" });
  S.saveProduct(s, crackers);
  const back = S.parseBackup(S.exportBackup(s));
  assert.equal(back.storeName, "Tindahan ni Maria");
  assert.equal(back.products.length, 51);
  assert.throws(() => S.parseBackup("nope"));
  assert.throws(() => S.parseBackup('{"products":[{"id":1}]}'));
  assert.throws(() => S.saveSettings(s, { storeName: "  " }), /name/i);
});

test("refuses cash so large that the saved sale could not be read back", () => {
  const s = fresh();
  S.addToCart(s, 1, 1);
  assert.throws(() => S.checkout(s, 1e8), /cash/i);
  S.checkout(s, 1e7);
  assert.doesNotThrow(() => S.parseBackup(S.exportBackup(s)));
});

test("keeps an optional cost price", () => {
  const s = fresh();
  assert.equal(S.getProduct(s, 1).cost, null);
  const p = S.saveProduct(s, { ...crackers, cost: "40" });
  assert.equal(p.cost, 40);
  assert.equal(S.saveProduct(s, { ...crackers, id: p.id, cost: "" }).cost, null);
  assert.throws(() => S.saveProduct(s, { ...crackers, id: p.id, cost: -1 }), /cost/i);
  S.saveProduct(s, { ...crackers, id: p.id, cost: 40 });
  S.saveProduct(s, { ...crackers, id: p.id });
  assert.equal(p.cost, 40, "saving without a cost field keeps it");
});

test("manager PIN is checked and never stored as typed", async () => {
  const s = fresh();
  await assert.rejects(S.setPin(s, "12"), /4/);
  await assert.rejects(S.setPin(s, "abcd"));
  await S.setPin(s, "4821");
  assert.ok(!S.exportBackup(s).includes('"4821"'));
  assert.equal(await S.checkPin(s, "4821"), true);
  assert.equal(await S.checkPin(s, "0000"), false);
  assert.equal(await S.checkPin(S.parseBackup(S.exportBackup(s)), "4821"), true);
});

test("a price list holds no cost prices, sales or PIN", async () => {
  const s = fresh();
  await S.setPin(s, "4821");
  S.saveProduct(s, { ...crackers, cost: 41.5 });
  S.addToCart(s, 1, 1);
  S.checkout(s, 500);
  const file = S.exportPriceList(s);
  assert.ok(!/"cost"|41\.5|"pin"|"sales"/.test(file));
  assert.equal(S.readFile(file).kind, "prices");
  assert.equal(S.readFile(S.exportBackup(s)).kind, "backup");
});

test("importing a price list makes a clerk phone and keeps its own sales", () => {
  const manager = fresh();
  S.saveSettings(manager, { storeName: "Tindahan ni Maria", cashier: "Maria" });
  S.saveProduct(manager, { ...crackers, cost: 40 });
  const clerk = fresh();
  clerk.cashier = "Ben";
  S.addToCart(clerk, 1, 1);
  S.checkout(clerk, 500);
  S.addToCart(clerk, 2, 1);
  const next = S.applyPriceList(clerk, S.readFile(S.exportPriceList(manager)).data);
  assert.equal(next.clerkPhone, true);
  assert.equal(next.storeName, "Tindahan ni Maria");
  assert.equal(next.cashier, "Ben");
  assert.equal(next.sales.length, 1);
  assert.equal(next.cart.length, 1);
  assert.equal(next.pin, null);
  assert.equal(S.findByBarcode(next, "4800016644931").cost, null);
  assert.equal(S.parseBackup(S.exportBackup(next)).clerkPhone, true);
});

test("a phone with a manager PIN refuses a price list", async () => {
  const s = fresh();
  await S.setPin(s, "4821");
  assert.throws(() => S.applyPriceList(s, S.readFile(S.exportPriceList(s)).data), /manager/i);
});

test("cancelling needs approval unless the manager turns it off", () => {
  const s = fresh();
  assert.equal(s.cancelNeedsApproval, true);
  S.addToCart(s, 1, 1);
  S.addToCart(s, 2, 1);
  assert.equal(S.emptiesSale(s, 1, 0), false);
  S.setQty(s, 1, 0);
  assert.equal(S.emptiesSale(s, 2, 0), true, "removing the last item cancels the sale");
  assert.equal(S.emptiesSale(s, 2, 1), false);
  S.cancelSale(s);
  assert.equal(s.cart.length, 0);
});

test("the approval PIN is separate from the manager PIN", async () => {
  const s = fresh();
  await S.setPin(s, "4821");
  await assert.rejects(S.setApprovalPin(s, "4821"), /different/i);
  await assert.rejects(S.setApprovalPin(s, "1"), /4/);
  await S.setApprovalPin(s, "1357");
  assert.equal(await S.checkApproval(s, "1357"), true);
  assert.equal(await S.checkApproval(s, "4821"), true, "the manager's own PIN also approves");
  assert.equal(await S.checkApproval(s, "0000"), false);
  assert.equal(await S.checkPin(s, "1357"), false, "it does not open manager mode");
});

test("a price list carries the cancel rule and approval PIN only", async () => {
  const s = fresh();
  await S.setPin(s, "4821");
  await S.setApprovalPin(s, "1357");
  s.cancelNeedsApproval = false;
  const clerk = S.applyPriceList(fresh(), S.readFile(S.exportPriceList(s)).data);
  assert.equal(clerk.cancelNeedsApproval, false);
  assert.equal(clerk.pin, null);
  assert.equal(await S.checkApproval(clerk, "1357"), true);
  assert.equal(await S.checkApproval(clerk, "4821"), false);
});

test("loading a price list does not empty the sale in progress", () => {
  const clerk = fresh();
  S.addToCart(clerk, 1, 3);
  S.addToCart(clerk, 2, 1);
  const manager = fresh();
  S.getProduct(manager, 1).stock = 2;
  S.deleteProduct(manager, 2);
  const next = S.applyPriceList(clerk, S.readFile(S.exportPriceList(manager)).data);
  assert.deepEqual(next.cart, [{ id: 1, qty: 2 }]);
});

test("a UPC code matches whether it is read as 12 or 13 digits", () => {
  const s = fresh();
  const p = S.saveProduct(s, { ...crackers, barcode: "036000291452" });
  assert.equal(S.findByBarcode(s, "0036000291452")?.id, p.id);
  assert.throws(() => S.saveProduct(s, { ...crackers, name: "Twin", barcode: "0036000291452" }), /barcode/i);
});
