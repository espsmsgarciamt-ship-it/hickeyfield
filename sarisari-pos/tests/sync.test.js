import test from "node:test";
import assert from "node:assert/strict";
import * as S from "../js/store.js";
import * as Y from "../js/sync.js";

const BEN = "AA:BB:CC:00:11:22";

async function phones() {
  const manager = S.createState();
  await S.setPin(manager, "4821");
  S.saveProduct(manager, { id: 1, name: "Dried Mangoes (200g)", price: 180, cost: 100, stock: 24, category: "snacks" });
  const clerk = S.createState();
  clerk.cashier = "Ben";
  clerk.manager = { address: "11:22:33:44:55:66", name: "Neneng's phone" };
  return { manager, clerk };
}
const trip = (manager, clerk) => {
  const reply = Y.handleRequest(manager, BEN, JSON.parse(JSON.stringify(Y.buildRequest(clerk))));
  return { reply, ...Y.applyReply(clerk, JSON.parse(JSON.stringify(reply))) };
};

test("a new clerk waits until the manager allows them", async () => {
  const { manager, clerk } = await phones();
  const first = trip(manager, clerk);
  assert.equal(first.reply.status, "waiting");
  assert.equal(first.reply.priceList, undefined);
  assert.equal(manager.staff[BEN].name, "Ben");
  Y.allowClerk(manager, BEN);
  const second = trip(manager, first.state);
  assert.equal(second.reply.status, "ok");
  assert.equal(second.state.clerkPhone, true);
  assert.equal(second.state.pin, null);
  assert.equal(S.getProduct(second.state, 1).cost, null);
  assert.equal(second.state.manager.address, "11:22:33:44:55:66");
});

test("clerk sales reach the manager once and lower the manager's stock", async () => {
  let { manager, clerk } = await phones();
  trip(manager, clerk);
  Y.allowClerk(manager, BEN);
  clerk = trip(manager, clerk).state;
  S.addToCart(clerk, 1, 3);
  Y.recordSale(clerk, S.checkout(clerk, 1000));
  const request = JSON.parse(JSON.stringify(Y.buildRequest(clerk)));
  Y.handleRequest(manager, BEN, request);
  Y.handleRequest(manager, BEN, request); // the reply got lost and it was sent again
  assert.equal(S.getProduct(manager, 1).stock, 21);
  assert.equal(S.report(manager).revenue, 540);
  assert.equal(S.report(manager).count, 1);
  const after = trip(manager, clerk);
  assert.equal(after.state.outbox.length, 0);
  assert.equal(S.getProduct(after.state, 1).stock, 21);
});

test("cancelled sales and items taken off are reported, not counted as sales", async () => {
  const { manager, clerk } = await phones();
  trip(manager, clerk);
  Y.allowClerk(manager, BEN);
  Y.recordCancel(clerk, { items: 4, total: 410, approved: true });
  const id = Y.recordRemoved(clerk, { name: "Sardines", amount: 25 });
  Y.recordRemoved(clerk, { name: "Banana Chips", amount: 120 });
  Y.forgetEvent(clerk, id); // undone before it was sent
  trip(manager, clerk);
  const [ben] = Y.staffToday(manager);
  assert.deepEqual([ben.total, ben.sales, ben.cancelled], [0, 0, 1]);
  assert.deepEqual(ben.events.map((e) => e.kind).sort(), ["cancel", "removed"]);
});

test("a sale made while the reply was on its way keeps its stock taken", async () => {
  let { manager, clerk } = await phones();
  trip(manager, clerk);
  Y.allowClerk(manager, BEN);
  clerk = trip(manager, clerk).state;
  const reply = Y.handleRequest(manager, BEN, Y.buildRequest(clerk));
  S.addToCart(clerk, 1, 2);
  Y.recordSale(clerk, S.checkout(clerk, 1000));
  const { state } = Y.applyReply(clerk, reply);
  assert.equal(S.getProduct(state, 1).stock, 22);
  assert.equal(state.outbox.length, 1);
});

test("junk from the other phone is ignored, and sync data is saved", async () => {
  const { manager, clerk } = await phones();
  assert.equal(Y.handleRequest(manager, BEN, { type: "nope" }).status, "error");
  trip(manager, clerk);
  Y.allowClerk(manager, BEN);
  Y.handleRequest(manager, BEN, { type: "sync", name: "Ben", events: [null, { id: "x" }, { id: "y", kind: "sale", at: "z" }] });
  assert.equal(manager.staff[BEN].events.length, 0);
  Y.recordCancel(clerk, { items: 1, total: 5, approved: false });
  trip(manager, clerk);
  manager.receiving = true;
  const back = S.parseBackup(S.exportBackup(manager));
  assert.equal(back.staff[BEN].events.length, 1);
  assert.equal(back.receiving, true);
  assert.ok(!S.exportPriceList(manager).includes(BEN));
});
