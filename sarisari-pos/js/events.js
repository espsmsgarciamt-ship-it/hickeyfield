// Checks what a clerk phone reports, or what was saved. Anything malformed is dropped.

export const str = (v, max = 80) => String(v ?? "").slice(0, max);
const num = (v) => (Number.isFinite(v) && v >= 0 && v <= 1e7 ? v : null);

/** Rebuilds an event field by field; anything malformed is dropped. */
export function cleanEvent(e) {
  if (!e || typeof e !== "object" || !str(e.id) || Number.isNaN(Date.parse(e.at))) return null;
  const base = { id: str(e.id, 40), kind: e.kind, at: str(e.at, 40), ...(e.by && { by: str(e.by, 30) }) };
  if (e.kind === "cancel") {
    return num(e.total) === null || num(e.items) === null ? null : { ...base, items: e.items, total: e.total, approved: e.approved === true };
  }
  if (e.kind === "removed") return num(e.amount) === null ? null : { ...base, name: str(e.name), amount: e.amount };
  const sale = e.kind === "sale" && e.sale;
  if (!sale || !Array.isArray(sale.lines) || [sale.number, sale.items, sale.total, sale.cash, sale.change].some((v) => num(v) === null)) return null;
  const lines = sale.lines.map((l) => ({ id: Number.isSafeInteger(l?.id) && l.id >= 0 ? l.id : null, name: str(l?.name), price: num(l?.price), qty: num(l?.qty), total: num(l?.total) }));
  if (lines.some((l) => Object.values(l).includes(null))) return null;
  lines.forEach((line, i) => {
    const cost = num(sale.lines[i].cost);
    if (cost !== null) line.cost = cost;
  });
  return {
    ...base,
    sale: { number: sale.number, at: base.at, cashier: str(sale.cashier, 30), storeName: str(sale.storeName, 40), lines, items: sale.items, total: sale.total, cash: sale.cash, change: sale.change },
  };
}
