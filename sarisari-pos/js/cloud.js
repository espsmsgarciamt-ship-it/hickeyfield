// The online store: signing in, joining, and keeping this phone and Firebase the same.
import * as M from "./cloud-model.js";

export const INVITE_MINUTES = 15;
const PREFIX = "sarisari-join:";

const randomId = () => [...crypto.getRandomValues(new Uint8Array(15))].map((b) => b.toString(36).padStart(2, "0")).join("");

export const makeLink = ({ store, code, role, storeName }) => `${PREFIX}?${new URLSearchParams({ s: store, c: code, r: role, n: storeName })}`;

/** Reads an invite from a QR code or a pasted message. */
export function readLink(text) {
  const at = String(text).indexOf(PREFIX);
  if (at < 0) throw new Error("That is not a store invite.");
  const q = new URLSearchParams(String(text).slice(at + PREFIX.length).trim().split(/\s/)[0]);
  const [store, code] = [q.get("s"), q.get("c")];
  if (![store, code].every((v) => /^[a-z0-9]{10,60}$/.test(v ?? ""))) throw new Error("That is not a store invite.");
  return { store, code, role: q.get("r") === "owner" ? "owner" : "clerk", storeName: (q.get("n") ?? "").slice(0, 40) };
}

/** Plain words for what Firebase reports. */
export function explain(error) {
  const known = {
    "auth/email-already-in-use": "That email already has an account. Tap Sign in.",
    "auth/invalid-email": "That email address is not right.",
    "auth/weak-password": "Use a password of at least 6 characters.",
    "auth/invalid-credential": "Wrong email or password.",
    "auth/wrong-password": "Wrong email or password.",
    "auth/user-not-found": "Wrong email or password.",
    "auth/network-request-failed": "No internet. Try again when you have signal.",
    "auth/operation-not-allowed": "This sign-in method is off. Turn it on in the Firebase console.",
    "permission-denied": "The store did not allow that.",
    unavailable: "No internet. Try again when you have signal.",
    "resource-exhausted": "Today's free limit is used up. Syncing returns tomorrow.",
  };
  return known[error?.code] ?? error?.message ?? String(error);
}

/**
 * @param F the bundled Firebase functions
 * @param {{config: object, name?: string, emulator?: string, persist?: boolean}} options
 */
export function createCloud(F, { config, name = "pos", emulator, persist = true }) {
  const app = F.initializeApp(config, name);
  const auth = F.getAuth(app);
  // Kept on the phone, so selling works without signal and sends later.
  const db = persist ? F.initializeFirestore(app, { localCache: F.persistentLocalCache() }) : F.getFirestore(app);
  if (emulator) {
    F.connectAuthEmulator(auth, `http://${emulator}:9099`, { disableWarnings: true });
    F.connectFirestoreEmulator(db, emulator, 8181);
  }

  let base = null; // what the online store is known to hold
  let stops = [];
  let onError = () => {};
  const pending = new Set(); // writes the server has not confirmed

  const ref = (store, ...path) => F.doc(db, "stores", store, ...path);
  const uid = () => auth.currentUser?.uid;

  function send(promise) {
    const p = promise.catch((error) => onError(error)).finally(() => pending.delete(p));
    pending.add(p);
  }

  /** Writes this phone's changes. Returns at once: without signal they are sent later. */
  function push(s) {
    if (!base || s.cloud?.status !== "allowed") return;
    const { ops, base: next } = M.changes(base, s, s.cloud.role, s.cloud.uid);
    base = next;
    s.nextProductId = M.freshId();
    // Reports go on their own: if one is refused, the sale and its stock must still arrive.
    const reports = ops.filter((op) => op.path[0] === "events");
    for (const group of [ops.filter((op) => !reports.includes(op)), ...reports.map((op) => [op])])
    for (let i = 0; i < group.length; i += 400) {
      const batch = F.writeBatch(db);
      for (const op of group.slice(i, i + 400)) {
        const target = ref(s.cloud.store, ...op.path);
        if (op.type === "set") batch.set(target, op.data);
        else if (op.type === "delete") batch.delete(target);
        else batch.update(target, { ...op.data, ...(op.stockBy && { stock: F.increment(op.stockBy) }) });
      }
      send(batch.commit());
    }
  }

  /** Waits until the server has everything. Only finishes with signal. */
  const flush = () => Promise.all([...pending]);

  async function createStore(s, ownerName) {
    const store = randomId();
    const batch = F.writeBatch(db);
    batch.set(ref(store), { ...M.storeDoc(s), ownerUid: uid() });
    batch.set(ref(store, "members", uid()), { name: ownerName, role: "owner", status: "allowed" });
    await batch.commit();
    await F.setDoc(F.doc(db, "users", uid()), { store });
    s.cloud = { store, role: "owner", uid: uid(), name: ownerName, status: "allowed" };
    base = { products: {}, private: {}, store: M.storeDoc(s) };
    push(s); // uploads everything on this phone
  }

  /** An owner signing in on another phone: finds their store again. */
  async function findStore(s) {
    const user = await F.getDoc(F.doc(db, "users", uid()));
    if (!user.exists()) return false;
    const { store } = user.data();
    const member = await F.getDoc(ref(store, "members", uid()));
    if (!member.exists() || member.data().role !== "owner" || member.data().status !== "allowed") return false;
    keepOut(s);
    s.cloud = { store, role: "owner", uid: uid(), name: member.data().name, status: "allowed" };
    return true;
  }

  // Sales made before joining belong to this phone, not to the store joined.
  const keepOut = (s) => {
    for (const sale of s.sales) sale.cid = sale.cid || `local-${sale.number}-${Date.parse(sale.at)}`;
    // The store's list replaces this phone's.
    s.products = [];
    s.cart = [];
    s.outbox = [];
    base = null;
  };

  async function invite(s, role) {
    const code = randomId();
    await F.setDoc(ref(s.cloud.store, "invites", code), { role, expires: F.Timestamp.fromMillis(Date.now() + (INVITE_MINUTES - 1) * 60e3) });
    return makeLink({ store: s.cloud.store, code, role, storeName: s.storeName });
  }

  async function join(s, link, who) {
    const { store, code, role, storeName } = readLink(link);
    if (role === "clerk") {
      if (!auth.currentUser) await F.signInAnonymously(auth);
    } else if (!auth.currentUser || auth.currentUser.isAnonymous) {
      throw new Error("Owners sign in with an email and password first.");
    }
    const batch = F.writeBatch(db);
    batch.set(ref(store, "members", uid()), { name: who, role, status: "waiting", invite: code });
    batch.delete(ref(store, "invites", code));
    try {
      await batch.commit();
    } catch (error) {
      if (error.code === "permission-denied") throw new Error("This invite was already used or has expired. Ask for a new one.");
      throw error;
    }
    await F.setDoc(F.doc(db, "users", uid()), { store });
    const before = !!s.clerkPhone;
    keepOut(s);
    if (role === "clerk") s.manager = null; // no Bluetooth reports once online
    s.storeName = storeName || s.storeName;
    s.cloud = { store, role, uid: uid(), name: who, status: "waiting", before };
  }

  /**
   * Keeps the phone up to date until stop().
   * @param {{state(): object, changed(): void, members?(list): void, removed?(): void, error?(e): void}} hooks
   */
  function watch(hooks) {
    stop();
    const s = hooks.state();
    onError = hooks.error ?? onError;
    const { store, role } = s.cloud;
    if (s.cloud.status === "allowed" && !base && s.products.length) base = M.snapshot(s);
    let data = [];

    const listen = (target, next) => stops.push(F.onSnapshot(target, next, (error) => onError(error)));
    // An empty answer from the phone's own cache only means nothing has arrived yet.
    const nothingYet = (snap) => snap.metadata.fromCache && (snap.empty ?? !snap.exists());
    const docs = (snap) => Object.fromEntries(snap.docs.map((d) => [d.id, d.data()]));
    const apply = (change) => {
      base = base || { products: {}, private: {}, store: M.storeDoc(hooks.state()) };
      change(hooks.state());
      hooks.state().nextProductId = M.freshId();
      hooks.changed();
    };

    const start = () => {
      if (data.length) return;
      const before = stops.length;
      listen(ref(store), (snap) => !nothingYet(snap) && snap.exists() && apply((now) => M.applyStore(base, now, snap.data())));
      listen(F.collection(db, "stores", store, "products"), (snap) => !nothingYet(snap) && apply((now) => M.applyProducts(base, now, docs(snap))));
      if (role === "owner") {
        listen(F.collection(db, "stores", store, "private"), (snap) => !nothingYet(snap) && apply((now) => M.applyPrivate(base, now, docs(snap))));
        const recent = F.query(F.collection(db, "stores", store, "sales"), F.orderBy("at", "desc"), F.limit(500));
        listen(recent, (snap) => !nothingYet(snap) && apply((now) => M.applySales(now, snap.docs.map((d) => ({ ...d.data(), cid: d.id })))));
        const reports = F.query(F.collection(db, "stores", store, "events"), F.orderBy("at", "desc"), F.limit(500));
        listen(reports, (snap) => !nothingYet(snap) && apply((now) => M.applyEvents(now, snap.docs.map((d) => ({ ...d.data(), id: d.id })))));
        listen(F.collection(db, "stores", store, "members"), (snap) => hooks.members?.(snap.docs.map((d) => ({ uid: d.id, ...d.data() }))));
      }
      data = stops.slice(before);
    };

    listen(ref(store, "members", uid() ?? s.cloud.uid), (snap) => {
      if (nothingYet(snap)) return;
      if (!snap.exists()) {
        stop();
        return hooks.removed?.();
      }
      if (snap.data().status !== "allowed") return;
      const now = hooks.state();
      if (now.cloud.status !== "allowed") {
        now.cloud.status = "allowed";
        hooks.changed();
      }
      start();
    });
    if (s.cloud.status === "allowed") start();
  }

  function stop() {
    for (const off of stops) off();
    stops = [];
  }

  return {
    /** Resolves once a saved sign-in has been restored. */
    ready: () => auth.authStateReady(),
    user: () => auth.currentUser,
    signUp: (email, password) => F.createUserWithEmailAndPassword(auth, email, password),
    signIn: (email, password) => F.signInWithEmailAndPassword(auth, email, password),
    createStore,
    findStore,
    invite,
    join,
    watch,
    stop,
    push,
    flush,
    allow: (s, who) => F.updateDoc(ref(s.cloud.store, "members", who), { status: "allowed" }),
    remove: (s, who) => F.deleteDoc(ref(s.cloud.store, "members", who)),
    async leave() {
      stop();
      base = null;
      await F.signOut(auth);
    },
    close: () => {
      stop();
      return F.terminate(db);
    },
  };
}
