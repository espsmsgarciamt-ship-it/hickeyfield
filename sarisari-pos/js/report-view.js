// The manager's report tabs.
import { h, peso, present } from "./dom.js";
import * as R from "./reports.js";

const TABS = [["sales", "Sales"], ["monthly", "Monthly"], ["fast", "Fast moving"], ["old", "Old stock"]];
const monthName = (month, style = "long") => new Date(`${month}-01T00:00:00`).toLocaleDateString("en-PH", { month: style, year: style === "long" ? "numeric" : undefined });
const date = (day) => new Date(`${day}T00:00:00`).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" });

/** @param {object} app what this needs from main.js */
export function createReportView(app) {
  let tab = "sales";
  const today = R.dayOf(new Date());
  const choice = { month: today.slice(0, 7), from: `${today.slice(0, 7)}-01`, to: today, before: R.dayOf(Date.now() - 90 * 86400000) };

  const stat = (label, value) => h("div", { class: "stat" }, h("small", {}, label), h("b", {}, value));
  const row = (icon, title, detail, value) =>
    h("div", { class: "row" }, h("span", { class: "ico" }, icon), h("span", { class: "grow" }, h("b", {}, title), h("small", {}, detail)), h("b", { class: "price" }, value));
  const picker = (label, key, props = {}) =>
    h("label", { class: "f" }, label, h("input", {
      type: "date", id: `report-${key}`, value: choice[key], ...props,
      onchange: (e) => { if (e.target.value) { choice[key] = e.target.value; app.render(); } },
    }));
  const empty = (words) => h("p", { class: "empty" }, words);

  function monthly(state) {
    const months = R.byMonth(state, 6);
    const highest = Math.max(1, ...months.map((m) => m.total));
    const all = [...new Set([today.slice(0, 7), ...R.allSales(state).map((x) => R.dayOf(x.at).slice(0, 7))])].sort().reverse();
    const select = h("select", { id: "report-month", onchange: (e) => { choice.month = e.target.value; app.render(); } },
      all.map((m) => h("option", { value: m }, monthName(m))));
    select.value = choice.month;
    const m = R.monthly(state, choice.month);
    const profitText = m.items && m.withoutCost === m.items ? "—" : peso(m.profit);
    const stats = () => h("div", { class: "stats" }, stat("Sales", peso(m.total)), stat("Profit", profitText), stat("Transactions", String(m.count)), stat("Items sold", String(m.items)));
    const missing = () => m.withoutCost > 0 && h("p", { class: "note" }, `Profit leaves out ${m.withoutCost} items that have no cost price.`);
    const clerks = R.byClerk(state, choice.month);
    const paper = () => h("div", { class: "receipt" }, ...present([
      h("b", { class: "big" }, state.storeName),
      h("p", {}, `Monthly report · ${monthName(choice.month)}`),
      [["Sales", peso(m.total)], ["Profit", profitText], ["Transactions", m.count], ["Items sold", m.items]].map(([k, v]) => h("p", {}, `${k}: ${v}`)),
      missing(),
      clerks.length > 0 && h("p", {}, "Sales by clerk"),
      clerks.map((c) => h("p", {}, `${c.name}: ${peso(c.total)} (${c.count} sales)`)),
    ]));
    return [
      h("label", { class: "f" }, "Month", select),
      stats(),
      missing(),
      clerks.length > 0 && [
        h("h3", {}, "Sales by clerk"),
        clerks.map((c) => row("🧑", c.name, `${c.count} sales · ${c.items} items`, peso(c.total))),
      ],
      h("h3", {}, "Sales by month"),
      months.map((x) =>
        h("div", { class: "bar" },
          h("span", {}, monthName(x.month, "short")),
          h("span", { class: "track" }, h("i", { style: `width:${(x.total / highest) * 100}%` })),
          h("b", {}, peso(x.total)))),
      app.button("🖨 Print / save report", () => app.print(paper())),
    ];
  }

  function fastMoving(state) {
    const f = R.fastMoving(state, choice.from, choice.to);
    return [
      h("div", { class: "two" }, picker("From", "from", { max: choice.to }), picker("To", "to", { min: choice.from })),
      f.fast.length
        ? f.fast.slice(0, 20).map((x, i) =>
            row(String(i + 1), x.name, x.stock === null ? "No longer in your list" : `Stock left: ${x.stock}${x.soon ? " · restock soon" : ""}`, `${x.qty} sold`))
        : empty("Nothing was sold in these dates."),
      f.still.length > 0 && [
        h("h3", {}, `Not selling in these dates (${f.still.length})`),
        f.still.slice(0, 20).map((p) => row("🐌", p.name, `Stock left: ${p.stock}`, "0 sold")),
      ],
    ];
  }

  function oldStock(state) {
    const o = R.oldStock(state, choice.before);
    return [
      app.button("＋ Add stock that arrived", () => app.addStock()),
      picker("Stock received before", "before"),
      o.old.length ? o.old.map((b) => row("📦", b.name, `Received ${date(b.received)} · ${b.days} days`, `${b.left} left`)) : empty("No stock received before this date."),
      o.expiring.length > 0 && [
        h("h3", {}, "Expiring within 30 days"),
        o.expiring.map((b) => row("⏰", b.name, `${b.in < 0 ? "Expired" : "Expires"} ${date(b.expiry)}${b.in < 0 ? "" : ` · in ${b.in} days`}`, `${b.left} left`)),
      ],
      o.undated > 0 && h("p", { class: "note" }, `${o.undated} products have stock with no date. Only stock added with the button above is dated.`),
    ];
  }

  return {
    /** The content for the Reports screen; `sales` builds the first tab. */
    render(sales) {
      const state = app.state();
      const body = { sales, monthly: () => monthly(state), fast: () => fastMoving(state), old: () => oldStock(state) }[tab]();
      return present([
        h("h2", {}, "Reports"),
        h("div", { class: "tabs" }, TABS.map(([id, label]) => app.button(label, () => { tab = id; app.render(); }, `chip${tab === id ? " on" : ""}`, { "data-report": id }))),
        body,
      ]);
    },
  };
}
