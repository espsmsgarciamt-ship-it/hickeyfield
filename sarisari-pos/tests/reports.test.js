import test from "node:test";
import assert from "node:assert/strict";
import * as S from "../js/store.js";
import * as Y from "../js/sync.js";
import * as R from "../js/reports.js";

const at = (day) => new Date(`${day}T10:00:00`).toISOString();
function shop() {
  const s = S.createState();
  s.products = [];
  S.saveProduct(s, { id: 1, name: "Sardines", price: 25, cost: 20, stock: 100, category: "pantry" });
  S.saveProduct(s, { id: 2, name: "Noodles", price: 12, cost: "", stock: 50, category: "pantry" });
  S.saveProduct(s, { id: 3, name: "Banana Chips", price: 120, cost: 90, stock: 24, category: "snacks" });
  s.products.forEach((p, i) => (p.id = i + 1));
  return s;
}
const sell = (s, items, day) => {
  for (const [id, qty] of items) S.addToCart(s, id, qty);
  const sale = S.checkout(s, 100000);
  sale.at = at(day);
  return sale;
};

test("a month adds up sales, profit, transactions and items", () => {
  const s = shop();
  sell(s, [[1, 4]], "2026-11-30");
  sell(s, [[1, 2], [2, 3]], "2026-12-01");
  sell(s, [[3, 1]], "2026-12-23");
  s.products[0].cost = 24; // a later price change does not rewrite old profit
  const m = R.monthly(s, "2026-12");
  assert.deepEqual([m.total, m.profit, m.count, m.items, m.withoutCost], [206, 40, 2, 6, 3]);
  assert.deepEqual(R.byMonth(s, 3, new Date("2026-12-23T12:00:00")).map((x) => [x.month, x.total]), [["2026-10", 0], ["2026-11", 100], ["2026-12", 206]]);
});

test("clerk sales count, using the manager's cost prices", () => {
  const s = shop();
  Y.handleRequest(s, "AA", { type: "sync", name: "Ben", events: [] });
  Y.allowClerk(s, "AA");
  const sale = { number: 1, items: 2, total: 50, cash: 50, change: 0, lines: [{ id: 1, name: "Sardines", price: 25, qty: 2, total: 50, cost: 0 }] };
  Y.handleRequest(s, "AA", { type: "sync", name: "Ben", events: [{ id: "e1", kind: "sale", at: at("2026-12-05"), sale }] });
  const m = R.monthly(s, "2026-12");
  assert.deepEqual([m.total, m.profit, m.count], [50, 10, 1]);
});

test("fast moving ranks what sold between the two dates", () => {
  const s = shop();
  sell(s, [[2, 20]], "2026-11-01");
  sell(s, [[1, 30], [2, 5]], "2026-12-02");
  sell(s, [[1, 60]], "2026-12-03");
  const f = R.fastMoving(s, "2026-12-01", "2026-12-10");
  assert.deepEqual(f.fast.map((x) => [x.name, x.qty, x.stock, x.soon]), [["Sardines", 90, 10, true], ["Noodles", 5, 25, false]]);
  assert.deepEqual(f.still.map((x) => x.name), ["Banana Chips"]);
});

test("old stock follows the dates entered, oldest sold first", () => {
  const s = shop();
  S.addStock(s, 3, { qty: 10, received: "2026-06-03", expiry: "" });
  S.addStock(s, 3, { qty: 12, received: "2026-12-20", expiry: "2027-01-05" });
  assert.equal(S.getProduct(s, 3).stock, 46);
  sell(s, [[3, 28]], "2026-12-21"); // the 24 undated first, then 4 of June's
  const o = R.oldStock(s, "2026-10-01", new Date("2026-12-23T12:00:00"));
  assert.deepEqual(o.old.map((b) => [b.name, b.received, b.left, b.days]), [["Banana Chips", "2026-06-03", 6, 203]]);
  assert.deepEqual(o.expiring.map((b) => [b.expiry, b.left, b.in]), [["2027-01-05", 12, 13]]);
  assert.equal(o.undated, 2);
  S.saveProduct(s, { ...S.getProduct(s, 3), stock: 5 }); // counted again: fewer on the shelf
  assert.deepEqual(R.oldStock(s, "2026-10-01", new Date("2026-12-23T12:00:00")).old, []);
});

test("stock dates are checked, saved, and never sent to clerks", () => {
  const s = shop();
  assert.throws(() => S.addStock(s, 3, { qty: 0, received: "2026-12-01" }), /how many/);
  assert.throws(() => S.addStock(s, 3, { qty: 5, received: "soon" }), /date received/);
  S.addStock(s, 3, { qty: 5, received: "2026-12-01", expiry: "" });
  sell(s, [[1, 1]], "2026-12-02");
  const back = S.parseBackup(S.exportBackup(s));
  assert.deepEqual(back.products[2].batches, [{ received: "2026-12-01", expiry: "", left: 5 }]);
  assert.equal(back.sales[0].lines[0].cost, 20);
  assert.ok(!S.exportPriceList(s).includes("batches"));
});

test("restocking keeps the sales history", () => {
  const s = shop();
  sell(s, [[1, 5]], "2026-12-02");
  S.restockAll(s);
  assert.equal(S.getProduct(s, 1).stock, 100);
  assert.equal(R.monthly(s, "2026-12").count, 1);
});
