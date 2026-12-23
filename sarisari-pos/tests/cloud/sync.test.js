// Three phones against a local copy of Firebase, with the real security rules.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import * as F from "../../tools/firebase-entry.js";
import { createCloud } from "../../js/cloud.js";
import * as S from "../../js/store.js";

const config = { apiKey: "test", authDomain: "demo-rules.firebaseapp.com", projectId: "demo-rules", appId: "1:1:web:1" };
const phones = [];

function phone(name) {
  const cloud = createCloud(F, { config, name, emulator: "127.0.0.1", persist: false });
  const p = { cloud, state: S.createState(), members: [], errors: [], removed: false };
  p.watch = () => cloud.watch({
    state: () => p.state, changed: () => cloud.push(p.state), members: (m) => (p.members = m),
    removed: () => (p.removed = true), error: (e) => p.errors.push(e),
  });
  phones.push(cloud);
  return p;
}
after(async () => { for (const c of phones) await c.close(); });

async function until(what, check) {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail(`timed out waiting for ${what}`);
}
const named = (p, name) => p.state.products.find((x) => x.name === name);

test("owner, clerk and second owner share one store", async () => {
  const owner = phone("owner");
  await owner.cloud.signUp(`boss${Date.now()}@example.com`, "secret123");
  S.saveProduct(owner.state, { name: "Noodles", price: 12, cost: 9, stock: 10, category: "others" });
  await owner.cloud.createStore(owner.state, "Neneng");
  owner.watch();
  await owner.cloud.flush();

  const link = await owner.cloud.invite(owner.state, "clerk");
  const clerk = phone("clerk");
  await clerk.cloud.join(clerk.state, `Join us: ${link}`, "Ben");
  clerk.watch();
  await until("the request", () => owner.members.some((m) => m.name === "Ben" && m.status === "waiting"));
  assert.equal(clerk.state.cloud.status, "waiting");

  const thief = phone("thief");
  await assert.rejects(thief.cloud.join(thief.state, link, "Eve"), /already used or has expired/);

  await owner.cloud.allow(owner.state, clerk.state.cloud.uid);
  await until("the price list", () => named(clerk, "Noodles") && clerk.state.products.length === owner.state.products.length);
  assert.equal(named(clerk, "Noodles").cost, null);

  // A sale on each phone: both are counted.
  for (const p of [clerk, owner]) {
    S.addToCart(p.state, named(p, "Noodles").id, p === clerk ? 3 : 2);
    S.checkout(p.state, 1000, p === clerk ? "Ben" : "Neneng");
    p.cloud.push(p.state);
  }
  await until("both sales", () => named(owner, "Noodles").stock === 5 && named(clerk, "Noodles").stock === 5 && owner.state.sales.length === 2);
  assert.equal(owner.state.sales.find((x) => x.cashier === "Ben").lines[0].cost, 9);
  assert.equal(clerk.state.sales.length, 1);

  // A price change and a new item reach the clerk.
  S.saveProduct(owner.state, { id: named(owner, "Noodles").id, name: "Noodles", price: 14, cost: 10, stock: 20, category: "others" });
  S.saveProduct(owner.state, { name: "Soy sauce", price: 8, cost: 5, stock: 4, category: "others" });
  owner.cloud.push(owner.state);
  await until("the changes", () => named(clerk, "Noodles")?.price === 14 && named(clerk, "Noodles").stock === 20 && named(clerk, "Soy sauce"));
  assert.equal(named(clerk, "Soy sauce").cost, null);

  // A second owner sees cost prices.
  const second = phone("second");
  const ownerLink = await owner.cloud.invite(owner.state, "owner");
  await assert.rejects(second.cloud.join(second.state, ownerLink, "Jun"), /email and password/);
  await second.cloud.signUp(`jun${Date.now()}@example.com`, "secret123");
  await second.cloud.join(second.state, ownerLink, "Jun");
  second.watch();
  await until("Jun's request", () => owner.members.some((m) => m.name === "Jun"));
  await owner.cloud.allow(owner.state, second.state.cloud.uid);
  await until("Jun's list", () => named(second, "Noodles")?.cost === 10 && named(second, "Soy sauce")?.cost === 5 && second.state.sales.length === 2);

  // Removing the clerk cuts the phone off.
  await owner.cloud.remove(owner.state, clerk.state.cloud.uid);
  await until("removal", () => clerk.removed);
  assert.deepEqual([owner.errors, second.errors], [[], []]);
});
