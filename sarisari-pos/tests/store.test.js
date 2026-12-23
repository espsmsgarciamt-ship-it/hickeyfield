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
