// What goes to the online store, and what comes back.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as S from "../js/store.js";
import * as M from "../js/cloud-model.js";

const store = () => {
  const s = S.createState();
  s.products = [];
  s.nextProductId = 1;
  S.saveProduct(s, { name: "Noodles", price: 12, cost: 9, stock: 10, category: "others" });
  return s;
};
const paths = (ops) => ops.map((o) => `${o.type} ${o.path.join("/")}`);

test("nothing changed, nothing sent", () => {
  const s = store();
  assert.deepEqual(M.changes(M.snapshot(s), s, "owner", "u").ops, []);
});

test("a sale sends the stock taken and the sale, without the cost price", () => {
  const s = store();
  const base = M.snapshot(s);
  S.addToCart(s, 1, 3);
  S.checkout(s, 100);
  const { ops } = M.changes(base, s, "clerk", "u1");
  assert.deepEqual(paths(ops), ["update products/1", `set sales/${s.sales[0].cid}`]);
  assert.equal(ops[0].stockBy, -3);
  assert.deepEqual(ops[0].data, {});
  assert.equal(ops[1].data.uid, "u1");
  assert.ok(!JSON.stringify(ops).includes('"cost"'));
  assert.deepEqual(M.changes(M.changes(base, s, "clerk", "u1").base, s, "clerk", "u1").ops, []);
});

test("a clerk phone sends no product, price or cost changes", () => {
  const s = store();
  const base = M.snapshot(s);
  S.saveProduct(s, { id: 1, name: "Cheap", price: 1, cost: 0, stock: 99, category: "others" });
  S.saveProduct(s, { name: "New", price: 1, stock: 1, category: "others" });
  assert.deepEqual(M.changes(base, s, "clerk", "u").ops, []);
});

test("an owner sends edits, new items and removals; cost goes to the private part", () => {
  const s = store();
  const base = M.snapshot(s);
  S.saveProduct(s, { id: 1, name: "Noodles", price: 13, cost: 10, stock: 15, category: "others" });
  const made = S.saveProduct(s, { name: "Soy", price: 8, cost: 5, stock: 2, category: "others" });
  const first = M.changes(base, s, "owner", "u");
  assert.deepEqual(paths(first.ops), ["update products/1", "set private/1", `set products/${made.id}`, `set private/${made.id}`]);
  assert.deepEqual([first.ops[0].data, first.ops[0].stockBy], [{ price: 13, restock: 15 }, 5]);
  assert.equal(first.ops[2].data.cost, undefined);
  S.deleteProduct(s, 1);
  assert.deepEqual(paths(M.changes(first.base, s, "owner", "u").ops), ["delete products/1", "delete private/1"]);
});

test("what arrives replaces the list, keeps cost prices for owners and trims the cart", () => {
  const s = store();
  const base = M.snapshot(s);
  S.addToCart(s, 1, 5);
  M.applyProducts(base, s, { 1: { name: "Noodles", price: 14, stock: 2, restock: 10, category: "others", barcode: "" } });
  assert.deepEqual([s.products[0].price, s.products[0].cost, s.cart[0].qty], [14, 9, 2]);
  M.applyPrivate(base, s, { 1: { cost: 11, batches: [] } });
  assert.equal(s.products[0].cost, 11);
  assert.deepEqual(M.changes(base, s, "owner", "u").ops, []);
});

test("sales from other phones are added once, newest first", () => {
  const s = store();
  const sale = { cid: "x-1", uid: "x", number: 1, at: "2026-01-02T00:00:00.000Z", cashier: "Ben", storeName: "T", lines: [{ id: 1, name: "Noodles", price: 12, qty: 1, total: 12 }], items: 1, total: 12, cash: 20, change: 8 };
  M.applySales(s, [sale]);
  M.applySales(s, [sale]);
  assert.equal(s.sales.length, 1);
  assert.equal(s.sales[0].lines[0].cost, 9);
});

test("big online ids and the online link survive saving", () => {
  const s = store();
  s.cloud = { store: "abc", role: "owner", uid: "u", name: "Neneng", status: "allowed" };
  s.nextProductId = M.freshId();
  const p = S.saveProduct(s, { name: "Soy", price: 8, stock: 2, category: "others" });
  S.addToCart(s, p.id);
  S.checkout(s, 10);
  M.changes(M.snapshot(s), s, "owner", "u");
  const back = S.parseBackup(S.exportBackup(s));
  assert.equal(back.products.at(-1).id, p.id);
  assert.equal(back.sales[0].cid, s.sales[0].cid);
  assert.deepEqual(back.cloud, s.cloud);
});
