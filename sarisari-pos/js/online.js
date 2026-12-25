// The online store screens: put the store online, invite with a QR code, join, and manage the team.
import { h, $ } from "./dom.js";
import { openScanner } from "./scanner.js";
import { loadScript } from "./ocr.js";
import { createCloud, explain, readLink, INVITE_MINUTES } from "./cloud.js";
import { KEY } from "./storage.js";

/** @param app state(), persist(), render(), enter(), signIn(), typing(), toast(), open(), close(), button(), field() */
export function createOnline(app) {
  let cloud = null;
  let loading = null;
  let members = [];
  let redraw = null; // repaints the team list while it is on screen
  const known = new Set();

  async function connect() {
    loading = loading || (async () => {
      // Tests point the app at a local copy of Firebase.
      const local = window.POS_FIREBASE_EMULATOR;
      let config = local?.config;
      if (!config) {
        try {
          config = (await import("./firebase-config.js")).default;
        } catch {
          throw new Error("This copy of the app has no online store set up.");
        }
      }
      await loadScript("vendor/firebase.js");
      const made = createCloud(window.Firebase, { config, emulator: local?.host });
      await made.ready();
      return made;
    })().catch((error) => {
      loading = null; // try again next time
      throw error;
    });
    cloud = await loading;
    return cloud;
  }

  /** Runs one online action, showing why if it fails. */
  async function run(action) {
    try {
      await connect();
      await action();
    } catch (error) {
      app.toast(explain(error));
    }
  }

  const hooks = {
    state: app.state,
    changed: () => {
      const state = app.state();
      if (!state.cloud) return;
      if (state.cloud.status === "allowed" && $("#gate").open && $("#gate .waiting")) welcome();
      app.persist();
      if (!app.typing()) app.render();
    },
    members: (list) => {
      members = list;
      for (const m of list) {
        if (m.status === "waiting" && !known.has(m.uid)) app.toast(`${m.name} wants to join. Open Online store to allow.`);
        known.add(m.uid);
      }
      redraw?.();
    },
    removed: () => {
      // A removed clerk phone stays a clerk phone.
      app.state().cloud = null;
      app.persist();
      cloud.leave();
      app.close();
      app.toast("An owner removed this phone from the online store.");
      app.signIn();
    },
    error: (error) => app.toast(explain(error)),
  };

  function welcome() {
    const { role, name } = app.state().cloud;
    if (role === "clerk") app.enter("clerk", name);
    else {
      $("#gate").close();
      app.signIn(); // a new owner phone chooses its own manager PIN
    }
    app.toast("You are in the store.");
  }

  /* ---------- joining ---------- */

  function keepCopy() {
    try {
      localStorage.setItem(`${KEY}_before_online`, localStorage.getItem(KEY) ?? "");
    } catch { /* storage is full or unavailable */ }
  }

  function joinScreen(link) {
    let invite;
    try {
      invite = readLink(link);
    } catch (error) {
      return app.toast(error.message);
    }
    const owner = invite.role === "owner";
    const name = app.field("Your name", { id: "join-name", maxlength: 30 });
    const email = owner && app.field("Your email", { id: "join-email", type: "email" });
    const password = owner && app.field("Password (6 characters or more)", { id: "join-password", type: "password" });
    const value = (f) => f.querySelector("input").value.trim();
    const submit = (e) => {
      e.preventDefault();
      if (!value(name)) return app.toast("Type your name first.");
      run(async () => {
        if (owner) {
          try {
            await cloud.signUp(value(email), value(password));
          } catch (error) {
            if (error.code !== "auth/email-already-in-use") throw error;
            await cloud.signIn(value(email), value(password));
          }
        }
        keepCopy();
        const state = app.state();
        await cloud.join(state, link, value(name));
        state.clerkPhone = !owner;
        state.cashier = value(name);
        if (owner) state.pin = null;
        app.persist();
        app.close();
        waiting();
        cloud.watch(hooks);
      });
    };
    $("#gate").close();
    app.open(
      h("h2", {}, "Join the store"),
      h("div", { class: "change" }, h("span", {}, "Store"), h("b", {}, invite.storeName || "—")),
      h("p", { class: "note" }, "This phone's product list will be replaced by the store's list."),
      h("form", { onsubmit: submit }, name, email || "", password || "", h("button", { class: "btn" }, "Ask to join")),
      app.button("Cancel", () => { app.close(); app.signIn(); }, "ghost"));
  }

  const join = () => openScanner((code) => joinScreen(code), { qr: true });

  function waiting() {
    const gate = $("#gate");
    gate.replaceChildren(h("div", { class: "waiting" },
      h("small", {}, app.state().storeName),
      h("h2", {}, "Waiting for the owner"),
      h("p", { class: "empty" }, "Ask the owner to open Settings → Online store and tap Allow."),
      app.button("Stop waiting", async () => {
        app.state().clerkPhone = !!app.state().cloud?.before;
        app.state().cloud = null;
        app.persist();
        await cloud?.leave();
        location.reload();
      }, "ghost")));
    if (!gate.open) gate.showModal();
  }

  /* ---------- owner ---------- */

  function signedOut() {
    const name = app.field("Your name", { id: "owner-name", maxlength: 30, value: app.state().cashier });
    const email = app.field("Email", { id: "owner-email", type: "email" });
    const password = app.field("Password (6 characters or more)", { id: "owner-password", type: "password" });
    const value = (f) => f.querySelector("input").value.trim();
    const create = (e) => {
      e.preventDefault();
      if (!value(name)) return app.toast("Type your name first.");
      run(async () => {
        try {
          await cloud.signUp(value(email), value(password));
        } catch (error) {
          if (error.code !== "auth/email-already-in-use") throw error;
          await cloud.signIn(value(email), value(password));
        }
        keepCopy();
        const state = app.state();
        if (await cloud.findStore(state)) throw await already(state);
        await cloud.createStore(state, value(name));
        app.persist();
        cloud.watch(hooks);
        app.render();
        manage();
      });
    };
    const signIn = () => run(async () => {
      await cloud.signIn(value(email), value(password));
      keepCopy();
      const state = app.state();
      if (!(await cloud.findStore(state))) throw new Error("No store found for that email. Tap Create.");
      await already(state);
    });
    app.open(
      h("h2", {}, "Online store"),
      h("p", { class: "note" }, "Share one product list and see sales from anywhere. Cost prices are shown to owners only."),
      h("form", { onsubmit: create }, name, email, password, h("button", { class: "btn" }, "Create my online store")),
      app.button("I already have one: Sign in", signIn, "btn alt"),
      app.button("Close", app.close, "ghost"));
  }

  /** This account has a store already: connect to it instead of making a second one. */
  async function already(state) {
    app.persist();
    cloud.watch(hooks);
    app.render();
    manage();
    return new Error("Signed in to your store.");
  }

  async function showInvite(role) {
    await run(async () => {
      await loadScript("vendor/qrcode.js");
      const link = await cloud.invite(app.state(), role);
      const qr = window.qrcode(0, "M");
      qr.addData(link);
      qr.make();
      const message = `Join my store in the Sari-Sari app: ${link}`;
      redraw = null;
      app.open(
        h("h2", {}, role === "owner" ? "Invite an owner" : "Invite a clerk"),
        h("img", { class: "qr-box", alt: "Invite QR code", src: qr.createDataURL(6, 24) }),
        h("p", { class: "note" }, `Scan with "Join a store" on the other phone. Works once, for ${INVITE_MINUTES} minutes.`),
        app.button("🔗 Copy invite to send", async () => {
          try {
            await navigator.clipboard.writeText(message);
            app.toast("Copied. Paste it in a message.");
          } catch {
            app.toast("Could not copy. Let them scan the code.");
          }
        }),
        h("p", { class: "note", id: "invite-link", style: "margin-top:10px;word-break:break-all;user-select:all" }, link),
        app.button("Back", manage, "ghost"));
    });
  }

  const person = (m) => {
    const state = app.state();
    const mine = m.uid === state.cloud.uid;
    const what = `${m.role === "owner" ? "Owner" : "Clerk"}${m.status === "waiting" ? " · wants to join" : ""}${mine ? " · you" : ""}`;
    return h("div", { class: "row" },
      h("span", { class: "ico" }, m.role === "owner" ? "👩‍💼" : "🧑"),
      h("span", { class: "grow" }, h("b", {}, m.name), h("small", {}, what)),
      m.status === "waiting" ? app.button("Allow", () => run(() => cloud.allow(state, m.uid)), "icon-btn", { "aria-label": `Allow ${m.name}` }) : "",
      !mine ? app.button("🗑", () => {
        if (confirm(`Are you sure you want to remove ${m.name}?`)) run(() => cloud.remove(state, m.uid));
      }, "icon-btn", { "aria-label": `Remove ${m.name}` }) : "");
  };

  async function manage() {
    redraw = null;
    await run(async () => {
      if (!app.state().cloud) {
        await loadScript("vendor/qrcode.js");
        return signedOut();
      }
      await loadScript("vendor/qrcode.js");
      const list = h("div", {});
      redraw = () => list.replaceChildren(...[...members].sort((a, b) => a.status.localeCompare(b.status) * -1).map(person));
      redraw();
      app.open(
        h("h2", {}, "Online store"),
        h("div", { class: "change" }, h("span", {}, app.state().storeName), h("b", {}, navigator.onLine ? "● Online" : "○ No signal")),
        app.button("📷 Invite a clerk", () => showInvite("clerk"), "btn", { id: "invite-clerk" }),
        app.button("👩‍💼 Invite another owner", () => showInvite("owner"), "btn alt", { id: "invite-owner" }),
        h("h3", {}, "Team"),
        list,
        app.button("Close", () => { redraw = null; app.close(); }, "ghost"));
    });
  }

  return {
    manage,
    invite: showInvite,
    join,
    waiting,
    push: () => cloud && app.state().cloud && cloud.push(app.state()),
    /** Reconnects a phone that is already in an online store. */
    start: () => app.state().cloud && run(async () => cloud.watch(hooks)),
  };
}
