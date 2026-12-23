// Who may read and write what. Run with: npm run test:cloud
import { test, before, after, beforeEach } from "node:test";
import { readFileSync } from "node:fs";
import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, updateDoc, deleteDoc, writeBatch, Timestamp, collection, getDocs } from "firebase/firestore";

let env;
const email = { firebase: { sign_in_provider: "password" } };
const anon = { firebase: { sign_in_provider: "anonymous" } };
const as = (uid, token = email) => env.authenticatedContext(uid, token).firestore();
const at = (db, ...p) => doc(db, "stores", "s1", ...p);
const later = () => Timestamp.fromMillis(Date.now() + 10 * 60e3);

before(async () => {
  env = await initializeTestEnvironment({ projectId: "demo-rules", firestore: { rules: readFileSync("firestore.rules", "utf8"), host: "127.0.0.1", port: 8181 } });
});
after(() => env.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore();
    await setDoc(at(db), { name: "Tindahan", ownerUid: "boss", categories: [] });
    await setDoc(at(db, "members", "boss"), { name: "Neneng", role: "owner", status: "allowed" });
    await setDoc(at(db, "members", "jun"), { name: "Jun", role: "owner", status: "allowed" });
    await setDoc(at(db, "members", "ben"), { name: "Ben", role: "clerk", status: "allowed" });
    await setDoc(at(db, "members", "new"), { name: "New", role: "clerk", status: "waiting", invite: "x" });
    await setDoc(at(db, "products", "1"), { name: "Noodles", price: 12, stock: 10, restock: 10, category: "others", barcode: "" });
    await setDoc(at(db, "private", "1"), { cost: 9, batches: [] });
    await setDoc(at(db, "invites", "good"), { role: "clerk", expires: later() });
    await setDoc(at(db, "invites", "boss-role"), { role: "owner", expires: later() });
    await setDoc(at(db, "invites", "old"), { role: "clerk", expires: Timestamp.fromMillis(Date.now() - 1000) });
  });
});

test("a clerk reads the price list but never a cost price", async () => {
  const db = as("ben", anon);
  await assertSucceeds(getDoc(at(db, "products", "1")));
  await assertSucceeds(getDoc(at(db)));
  await assertFails(getDoc(at(db, "private", "1")));
  await assertFails(getDocs(collection(db, "stores", "s1", "private")));
  await assertFails(getDocs(collection(db, "stores", "s1", "members")));
  await assertSucceeds(getDoc(at(as("jun"), "private", "1")));
});

test("strangers and people still waiting read nothing", async () => {
  for (const db of [as("stranger"), as("new", anon), env.unauthenticatedContext().firestore()]) {
    await assertFails(getDoc(at(db)));
    await assertFails(getDoc(at(db, "products", "1")));
  }
  await assertSucceeds(getDoc(at(as("new", anon), "members", "new"))); // to see when they are allowed
});

test("a clerk can only lower stock", async () => {
  const db = as("ben", anon);
  await assertSucceeds(updateDoc(at(db, "products", "1"), { stock: 8 }));
  await assertFails(updateDoc(at(db, "products", "1"), { stock: 50 }));
  await assertFails(updateDoc(at(db, "products", "1"), { price: 1 }));
  await assertFails(updateDoc(at(db, "products", "1"), { stock: 7, price: 1 }));
  await assertFails(deleteDoc(at(db, "products", "1")));
  await assertFails(updateDoc(at(db), { name: "Mine" }));
  await assertSucceeds(updateDoc(at(as("jun"), "products", "1"), { price: 13, stock: 40 }));
});

test("a clerk records own sales, cannot change them, and cannot read others'", async () => {
  const db = as("ben", anon);
  await assertSucceeds(setDoc(at(db, "sales", "a"), { uid: "ben", total: 12 }));
  await assertFails(setDoc(at(db, "sales", "b"), { uid: "boss", total: 12 }));
  await assertFails(updateDoc(at(db, "sales", "a"), { total: 1 }));
  await assertFails(deleteDoc(at(db, "sales", "a")));
  await assertSucceeds(getDoc(at(as("jun"), "sales", "a")));
  await assertFails(getDoc(at(as("other", anon), "sales", "a")));
});

const join = (db, uid, code, role = "clerk", keep = false) => {
  const batch = writeBatch(db);
  batch.set(at(db, "members", uid), { name: "Ana", role, status: "waiting", invite: code });
  if (!keep) batch.delete(at(db, "invites", code));
  return batch.commit();
};

test("an invite lets one person ask to join, once, before it expires", async () => {
  await assertFails(join(as("a", anon), "a", "old"));
  await assertFails(join(as("a", anon), "a", "nope"));
  await assertFails(join(as("a", anon), "a", "good", "owner"));
  await assertFails(join(as("a", anon), "a", "good", "clerk", true)); // must use it up
  await assertFails(join(as("a", anon), "a", "boss-role", "owner")); // owners need an email account
  await assertSucceeds(join(as("a", anon), "a", "good"));
  await assertFails(join(as("b", anon), "b", "good"));
  await assertFails(updateDoc(at(as("a", anon), "members", "a"), { status: "allowed" }));
});

test("nobody can read the list of invites or delete one without joining", async () => {
  await assertFails(getDocs(collection(as("x", anon), "stores", "s1", "invites")));
  await assertFails(deleteDoc(at(as("x", anon), "invites", "good")));
  await assertFails(setDoc(at(as("ben", anon), "invites", "mine"), { role: "clerk", expires: later() }));
});

test("owners allow clerks; only the main owner manages owners", async () => {
  await assertSucceeds(updateDoc(at(as("jun"), "members", "new"), { status: "allowed" }));
  await assertSucceeds(deleteDoc(at(as("jun"), "members", "ben")));
  await assertFails(deleteDoc(at(as("jun"), "members", "boss")));
  await assertFails(updateDoc(at(as("jun"), "members", "new"), { role: "owner" }));
  await assertFails(setDoc(at(as("jun"), "invites", "i2"), { role: "owner", expires: later() }));
  await assertSucceeds(setDoc(at(as("jun"), "invites", "i3"), { role: "clerk", expires: later() }));
  await assertSucceeds(setDoc(at(as("boss"), "invites", "i4"), { role: "owner", expires: later() }));
  await assertSucceeds(deleteDoc(at(as("boss"), "members", "jun")));
});

test("a new store belongs to whoever creates it, with an email account", async () => {
  const make = (db, uid, owner = uid) => {
    const batch = writeBatch(db);
    batch.set(doc(db, "stores", "s2"), { name: "Bago", ownerUid: owner, categories: [] });
    batch.set(doc(db, "stores", "s2", "members", uid), { name: "Liza", role: "owner", status: "allowed" });
    return batch.commit();
  };
  await assertFails(make(as("z", anon), "z"));
  await assertFails(make(as("z"), "z", "boss"));
  await assertSucceeds(make(as("z"), "z"));
  await assertFails(setDoc(at(as("z"), "members", "z"), { name: "Z", role: "owner", status: "allowed" }));
});
