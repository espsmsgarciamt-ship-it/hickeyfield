// "Who is selling?" Asked each time a clerk opens the app, so sales carry the right name.
import { h, $ } from "./dom.js";

/** @param {string[]} names used before, latest first; done(name) is called with the choice */
export function askSeller(names, done) {
  const gate = $("#gate");
  let chosen = names[0] ?? "";
  const input = h("input", { id: "seller-name", maxlength: 30, autocomplete: "off" });
  const typing = h("label", { class: "f" }, "Your name", input);
  const chips = h("div", { class: "tabs" });
  const error = h("p", { class: "error", role: "alert" });
  const draw = () => {
    typing.hidden = chosen !== "";
    chips.replaceChildren(
      ...names.map((n) => h("button", { type: "button", class: `chip${n === chosen ? " on" : ""}`, onclick: () => { chosen = n; draw(); } }, n)),
      h("button", { type: "button", class: `chip${chosen ? "" : " on"}`, onclick: () => { chosen = ""; draw(); input.focus(); } }, "＋ New name"));
    chips.hidden = names.length === 0;
  };
  const submit = (e) => {
    e.preventDefault();
    const name = (chosen || input.value).trim();
    if (!name) return void (error.textContent = "Type your name.");
    gate.close();
    done(name);
  };
  gate.replaceChildren(h("div", {},
    h("h2", {}, "Who is selling?"),
    h("form", { onsubmit: submit }, chips, typing, error, h("button", { class: "btn" }, "Start selling"))));
  draw();
  if (!gate.open) gate.showModal();
}
