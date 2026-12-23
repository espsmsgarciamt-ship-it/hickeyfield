// Monthly, fast moving and old stock. Reads the state; changes nothing.

const pad = (n) => String(n).padStart(2, "0");
/** The date on this phone's calendar, as YYYY-MM-DD. */
export const dayOf = (when) => {
  const d = new Date(when);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
const cents = (n) => Math.round(n * 100);

/** This phone's sales and every clerk's. */
export const allSales = (s) => [...s.sales, ...Object.values(s.staff).flatMap((c) => c.events.filter((e) => e.kind === "sale").map((e) => e.sale))];

export function monthly(s, month) {
  const sales = allSales(s).filter((x) => dayOf(x.at).startsWith(month));
  let total = 0, profit = 0, items = 0, withoutCost = 0;
  for (const sale of sales) {
    total += cents(sale.total);
    items += sale.items;
    for (const l of sale.lines) {
      if (l.cost == null) withoutCost += l.qty;
      else profit += cents(l.total) - cents(l.cost) * l.qty;
    }
  }
  return { total: total / 100, profit: profit / 100, count: sales.length, items, withoutCost };
}

/** A month's sales for each seller, best first. */
export function byClerk(s, month) {
  const people = new Map();
  for (const sale of allSales(s)) {
    if (!dayOf(sale.at).startsWith(month)) continue;
    const row = people.get(sale.cashier) ?? { name: sale.cashier, count: 0, items: 0, cents: 0 };
    row.count += 1;
    row.items += sale.items;
    row.cents += cents(sale.total);
    people.set(sale.cashier, row);
  }
  return [...people.values()].sort((a, b) => b.cents - a.cents).map(({ cents: c, ...row }) => ({ ...row, total: c / 100 }));
}

/** Sales totals for the last `count` months, oldest first. */
export function byMonth(s, count = 6, now = new Date()) {
  return Array.from({ length: count }, (_, i) => {
    const month = dayOf(new Date(now.getFullYear(), now.getMonth() - (count - 1 - i), 1)).slice(0, 7);
    return { month, total: monthly(s, month).total };
  });
}

export function fastMoving(s, from, to) {
  const sold = new Map();
  for (const sale of allSales(s)) {
    const day = dayOf(sale.at);
    if (day < from || day > to) continue;
    for (const l of sale.lines) {
      const row = sold.get(l.id) ?? { id: l.id, name: l.name, qty: 0 };
      row.qty += l.qty;
      sold.set(l.id, row);
    }
  }
  const days = Math.max(1, daysBetween(from, to) + 1);
  const fast = [...sold.values()].sort((a, b) => b.qty - a.qty).map((row) => {
    const stock = s.products.find((p) => p.id === row.id)?.stock ?? null;
    // At this pace, gone within a week.
    return { ...row, stock, soon: stock !== null && stock <= (row.qty / days) * 7 };
  });
  return { fast, still: s.products.filter((p) => p.stock > 0 && !sold.has(p.id)) };
}

export function oldStock(s, before, now = new Date()) {
  const today = dayOf(now);
  const batches = s.products.flatMap((p) => (p.batches ?? []).map((b) => ({ ...b, name: p.name })));
  return {
    old: batches.filter((b) => b.received < before)
      .map((b) => ({ ...b, days: daysBetween(b.received, today) }))
      .sort((a, b) => a.received.localeCompare(b.received)),
    expiring: batches.filter((b) => b.expiry && daysBetween(today, b.expiry) <= 30)
      .map((b) => ({ ...b, in: daysBetween(today, b.expiry) }))
      .sort((a, b) => a.expiry.localeCompare(b.expiry)),
    undated: s.products.filter((p) => p.stock > (p.batches ?? []).reduce((a, b) => a + b.left, 0)).length,
  };
}
