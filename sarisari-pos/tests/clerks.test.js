import test from "node:test";
import assert from "node:assert/strict";
import * as S from "../js/store.js";
import * as Y from "../js/sync.js";
import * as R from "../js/reports.js";

test("a sale carries the seller's name without renaming the store's cashier", () => {
  const s = S.createState();
  S.addToCart(s, s.products[0].id);
  assert.equal(S.checkout(s, 1000, "Ben").cashier, "Ben");
  S.addToCart(s, s.products[0].id);
  assert.equal(S.checkout(s, 1000).cashier, "Aling Neneng");
});

test("names used on a phone are remembered, newest first, and saved", () => {
  const s = S.createState();
  S.rememberClerk(s, "Ben");
  S.rememberClerk(s, " Ana ");
  S.rememberClerk(s, "ben");
  assert.deepEqual(s.clerkNames, ["ben", "Ana"]);
  assert.throws(() => S.rememberClerk(s, "  "), /name/);
  assert.deepEqual(S.parseBackup(S.exportBackup(s)).clerkNames, ["ben", "Ana"]);
  assert.ok(!S.exportPriceList(s).includes("clerkNames"));
  const phone = S.createState();
  phone.clerkNames = ["Cora"];
  assert.deepEqual(S.applyPriceList(phone, S.readFile(S.exportPriceList(s)).data).clerkNames, ["Cora"]);
});

test("a month is split by clerk", () => {
  const s = S.createState();
  const sell = (who, qty) => {
    S.addToCart(s, s.products[0].id, qty);
    const sale = S.checkout(s, 100000, who);
    sale.at = new Date("2026-12-05T10:00:00").toISOString();
    return sale;
  };
  const a = sell("Ben", 1), b = sell("Ana", 3), c = sell("Ben", 1);
  assert.deepEqual(R.byClerk(s, "2026-12").map((x) => [x.name, x.count, x.items, x.total]),
    [["Ana", 1, 3, b.total], ["Ben", 2, 2, a.total + c.total]]);
});

test("one shared clerk phone is reported per person, not per phone", () => {
  const manager = S.createState();
  const clerk = S.createState();
  clerk.clerkPhone = true;
  const send = () => Y.handleRequest(manager, "AA", JSON.parse(JSON.stringify(Y.buildRequest(clerk))));
  clerk.cashier = "Ben";
  send();
  Y.allowClerk(manager, "AA");
  S.addToCart(clerk, clerk.products[0].id);
  Y.recordSale(clerk, S.checkout(clerk, 1000));
  Y.recordCancel(clerk, { items: 2, total: 20, approved: true });
  clerk.cashier = "Ana";
  Y.recordRemoved(clerk, { name: "Sardines", amount: 25 });
  send();
  const staff = Y.staffToday(manager);
  assert.deepEqual(staff.map((c) => [c.name, c.sales, c.cancelled, c.events.length]).sort(), [["Ana", 0, 0, 1], ["Ben", 1, 1, 2]]);
});
