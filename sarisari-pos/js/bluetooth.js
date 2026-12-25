// Bluetooth sync screens and timing. Android does the radio work (BluetoothSync.java); sync.js decides what is said.
import { h, peso } from "./dom.js";
import * as Y from "./sync.js";

const EVERY = 15000;
const time = (iso) => new Date(iso).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" });
const ago = (iso) => {
  const minutes = Math.floor((Date.now() - new Date(iso)) / 60000);
  return minutes < 1 ? "just now" : minutes < 60 ? `${minutes} min ago` : time(iso);
};

/** @param {object} app what this needs from main.js */
export function createBluetooth(app) {
  const native = () => window.AndroidBridge;
  const available = !!native()?.bluetoothSync && !native().safeMode?.();
  let connected = false; // clerk: did the last try reach the manager?
  let sentAt = 0; // clerk: when the try still in progress started
  let serverOn = false;
  let screen = null; // redraws the open Bluetooth screen

  const show = (draw) => {
    screen = draw;
    draw();
  };
  const leave = () => {
    screen = null;
    app.close();
  };
  const redraw = () => {
    if (screen && app.sheetOpen()) screen();
  };

  /* ---------- clerk ---------- */

  function sync() {
    const state = app.state();
    if (!available || !state.manager || (sentAt && Date.now() - sentAt < 30000)) return;
    sentAt = Date.now();
    native().bluetoothSync(state.manager.address, JSON.stringify(Y.buildRequest(state)));
  }

  function onReply(message) {
    sentAt = 0;
    const state = app.state();
    const before = connected;
    connected = message.ok;
    if (!message.ok) {
      if (screen && message.error) app.toast(message.error);
      if (before) app.render();
      return redraw();
    }
    let reply, result;
    try {
      reply = JSON.parse(message.data);
      result = Y.applyReply(state, reply);
    } catch (error) {
      return app.toast(error.message);
    }
    if (reply.status === "waiting") return app.toast("Waiting for the manager to allow this phone.");
    if (reply.status !== "ok") return;
    const first = !state.clerkPhone;
    // Never swap the products under someone who is typing: take only the receipts for now.
    if (result.changed && (first || !app.typing())) app.replace(result.state);
    else state.outbox = state.outbox.filter((e) => !reply.ack.includes(e.id));
    app.persist();
    if (first) {
      leave();
      app.enter("clerk", app.state().cashier);
      app.toast("Connected to the manager.");
    } else if (!app.typing()) app.render();
  }

  function connectScreen() {
    let devices = null;
    const name = app.field("Your name", { id: "clerk-name", value: app.state().clerkPhone ? app.state().cashier : "", maxlength: 30 });
    // Only the list is redrawn, so the name box keeps the cursor and the keyboard stays up.
    const list = h("div", {});
    const draw = () => {
      const chosen = app.state().manager?.address;
      list.replaceChildren(
        ...(devices?.length
          ? devices.map((d) =>
              h("div", { class: "row" },
                h("span", { class: "ico" }, "📱"),
                h("span", { class: "grow" }, h("b", {}, d.name), h("small", {}, chosen === d.address ? (connected ? "● Connected" : "○ Trying…") : "")),
                app.button("Connect", () => connect(d), "icon-btn", { "aria-label": `Connect ${d.name}` })))
          : [h("p", { class: "empty" }, devices ? "No paired phones yet." : "Looking…")]));
    };
    const connect = (device) => {
      const typed = name.querySelector("input").value.trim();
      if (!typed) return app.toast("Type your name first.");
      const state = app.state();
      state.cashier = typed;
      state.manager = { address: device.address, name: device.name };
      app.persist();
      sentAt = 0;
      sync();
      draw();
    };
    app.open(
      h("h2", {}, "Connect to manager"),
      name,
      h("h3", {}, "Paired phones"),
      list,
      h("p", { class: "note" }, "First pair the two phones in your phone's Bluetooth settings. You only do this once."),
      app.button("Refresh list", () => native().bluetoothDevices(), "btn alt"),
      app.button("Close", leave, "ghost"));
    connectScreen.found = (found) => {
      devices = found;
      draw();
    };
    screen = draw;
    draw();
    native().bluetoothDevices();
  }

  /* ---------- manager ---------- */

  function onRequest(message) {
    const state = app.state();
    const known = !!state.staff[message.address];
    let reply;
    try {
      reply = Y.handleRequest(state, message.address, JSON.parse(message.data));
    } catch {
      reply = { status: "error" };
    }
    app.persist();
    native().bluetoothReply(message.requestId, JSON.stringify(reply));
    if (!known && state.staff[message.address]) app.toast(`${state.staff[message.address].name} wants to connect. Open Bluetooth sync to allow.`);
    if (!app.typing() && !app.sheetOpen()) app.render();
    redraw();
  }

  const setReceiving = (on) => {
    app.state().receiving = on;
    app.persist();
    if (on) native().bluetoothStart();
    else native().bluetoothStop();
    redraw();
  };

  function managerScreen() {
    show(() => {
      const state = app.state();
      const clerks = Object.entries(state.staff).filter(([key]) => !key.startsWith("online:"));
      app.open(
        h("h2", {}, "Bluetooth sync"),
        h("div", { class: "change" }, h("span", {}, "Receiving from clerks"), h("b", {}, serverOn ? "● ON" : "○ OFF")),
        app.button(state.receiving ? "Turn receiving off" : "Turn receiving on", () => setReceiving(!state.receiving), state.receiving ? "btn alt" : "btn"),
        h("h3", {}, "Clerk phones"),
        !clerks.length && h("p", { class: "empty" }, "No clerk has connected yet."),
        clerks.map(([address, c]) =>
          h("div", { class: "row" },
            h("span", { class: "ico" }, "🧑"),
            h("span", { class: "grow" }, h("b", {}, c.name), h("small", {}, c.allowed ? `Last seen ${ago(c.lastSeen)}` : "Wants to connect")),
            !c.allowed && app.button("Allow", () => { Y.allowClerk(state, address); app.persist(); redraw(); }, "icon-btn", { "aria-label": `Allow ${c.name}` }),
            app.button("✕", () => {
              if (!confirm(`Remove ${c.name}? Their records on this phone are erased.`)) return;
              Y.removeClerk(state, address);
              app.persist();
              redraw();
            }, "drop", { "aria-label": `Remove ${c.name}` }))),
        h("p", { class: "note" }, "Keep the app open on this phone to receive."),
        app.button("Close", leave, "ghost"));
    });
  }

  /** For the manager's Reports screen. */
  function staffSection() {
    const staff = Y.staffToday(app.state());
    if (!staff.length) return [];
    const row = (icon, title, detail, value) =>
      h("div", { class: "row" }, h("span", { class: "ico" }, icon), h("span", { class: "grow" }, h("b", {}, title), h("small", {}, detail)), h("b", { class: "price" }, value));
    const line = (e) =>
      e.kind === "sale" ? row("✅", `Sale #${e.sale.number} · ${e.sale.items} items`, time(e.at), peso(e.sale.total))
      : e.kind === "cancel" ? row("✕", `Cancelled sale · ${e.items} items`, `${time(e.at)} · ${e.approved ? "PIN approved" : "no PIN"}`, peso(e.total))
      : row("➖", "Item taken off", `${time(e.at)} · ${e.name}`, peso(e.amount));
    return [
      h("h3", {}, `Staff today · ${staff.reduce((a, c) => a + c.cancelled, 0)} cancelled`),
      staff.map((c) => [
        // Online, sales are listed under Transactions; only what was taken off or cancelled is here.
        h("h3", {}, c.sales ? `${c.name} · ${peso(c.total)} · ${c.sales} sales` : `${c.name} · ${c.cancelled} cancelled · ${c.events.length - c.cancelled} taken off`),
        c.events.slice(0, 30).map(line),
      ]),
    ];
  }

  /* ---------- messages from Android ---------- */

  window.onBluetooth = (message) => {
    if (message.type === "reply") onReply(message);
    else if (message.type === "request") onRequest(message);
    else if (message.type === "devices") connectScreen.found?.(message.list);
    else if (message.type === "state") {
      serverOn = message.on;
      if (message.error) app.toast(message.error);
      redraw();
    }
  };

  if (available) setInterval(sync, EVERY);

  return {
    available,
    sync,
    connectScreen,
    managerScreen,
    staffSection,
    start: () => available && app.state().receiving && native().bluetoothStart(),
    /** Text for the clerk's header and the "waiting" banner. */
    status: () => (app.state().manager ? (connected ? " · ● Connected" : " · ○ Out of range") : ""),
    waiting: () => (app.state().manager && !connected ? Y.waitingSales(app.state()) : 0),
  };
}
