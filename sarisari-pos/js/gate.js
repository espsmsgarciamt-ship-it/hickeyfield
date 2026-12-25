// "Who is using the app?" The manager unlocks with a PIN; a clerk can only sell.
import { h, $ } from "./dom.js";
import { setPin, checkPin } from "./store.js";

const field = (label, props) => h("label", { class: "f" }, label, h("input", { type: "password", inputmode: "numeric", maxlength: 8, autocomplete: "off", ...props }));

/**
 * @param {object} o state(), persist(), enter(role), importFile(), join()
 */
export function showGate(o) {
  const gate = $("#gate");
  const state = o.state();
  const done = (role) => {
    gate.close();
    o.enter(role);
  };
  const who = (icon, name, about, onclick) =>
    h("button", { type: "button", class: "row who", onclick }, h("span", { class: "ico" }, icon), h("span", { class: "grow" }, h("b", {}, name), h("small", {}, about)));
  const below = h("div");

  // A clerk's own phone never becomes a manager phone, or its holder could change prices.
  const clerkPhone = state.clerkPhone || state.cloud?.role === "clerk";

  const manager = () => {
    if (clerkPhone) return below.replaceChildren(h("p", { class: "empty" }, "This is a clerk's phone. Manager access is on the owner's phone."));
    const first = !state.pin;
    const pin = field(first ? "Choose a manager PIN (4 to 8 digits)" : "Manager PIN", { id: "pin" });
    const again = first && field("Type the PIN again", { id: "pin-again" });
    const error = h("p", { class: "error", role: "alert" });
    below.replaceChildren(
      h("form", { onsubmit: async (e) => {
        e.preventDefault();
        const typed = pin.querySelector("input").value;
        try {
          if (!first) {
            if (!(await checkPin(state, typed))) throw new Error("Wrong PIN.");
          } else {
            if (typed !== again.querySelector("input").value) throw new Error("The two PINs are not the same.");
            await setPin(state, typed);
            o.persist();
          }
          done("manager");
        } catch (problem) {
          error.textContent = problem.message;
        }
      } }, pin, again, error, h("button", { class: "btn" }, "Open")));
    pin.querySelector("input").focus();
  };

  const clerk = () => {
    // On the manager's own phone the clerk uses the data already here.
    if (state.pin || clerkPhone) return done("clerk");
    below.replaceChildren(
      h("p", { class: "empty" }, "Ask the manager to send you the price list, then open it here."),
      o.connect ? h("button", { type: "button", class: "btn", onclick: o.connect }, "📶 Connect by Bluetooth") : "",
      h("button", { type: "button", class: "btn alt", onclick: o.importFile }, "⬆ Import price list"));
  };

  gate.replaceChildren(h("div", {},
    h("small", {}, state.storeName),
    h("h2", {}, "Who is using the app?"),
    who("👩‍💼", "Manager", "Everything, including cost prices", manager),
    who("🧑", "Store clerk", "Selling only", clerk),
    o.join ? who("📷", "Join a store", "Scan the owner's QR code", o.join) : "",
    below));
  if (!gate.open) gate.showModal();
}
