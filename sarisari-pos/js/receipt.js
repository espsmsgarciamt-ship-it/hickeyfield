import { h, svg, peso, plain, when } from "./dom.js";
import { checkDigit, eanSvg } from "./ean.js";

const row = (a, b, cls = "") => h("div", { class: `rl ${cls}` }, h("span", {}, a), h("span", {}, b));

/** The receipt number as a barcode. Prefix 29 keeps it apart from product codes (20). */
export function receiptCode(number) {
  const body = "29" + String(number).padStart(10, "0");
  return body + checkDigit(body);
}

export function receipt(sale) {
  const no = String(sale.number).padStart(4, "0");
  return h("div", { class: "receipt" },
    h("b", {}, sale.storeName.toUpperCase()),
    h("div", {}, "Sari-Sari Store"),
    h("div", {}, "SALES RECEIPT"),
    h("hr"),
    row("Receipt No.", no), row("Date", when(sale.at)), row("Cashier", sale.cashier),
    h("hr"),
    sale.lines.map((l) => [h("div", { class: "item" }, l.name), row(`\u00a0 ${l.qty} × ${plain(l.price)}`, plain(l.total))]),
    h("hr"),
    row("TOTAL", peso(sale.total), "big"), row("Cash", plain(sale.cash)), row("CHANGE", plain(sale.change), "bold"), row("Items", String(sale.items)),
    h("hr"),
    h("b", {}, "Maraming Salamat Po!"),
    h("div", {}, "Please come again"),
    svg(eanSvg(receiptCode(sale.number), 34)),
    h("div", {}, no));
}
