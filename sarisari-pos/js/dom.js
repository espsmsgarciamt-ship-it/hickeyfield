// Tiny DOM helper. Text always goes in as text, so product names can never run as markup.
/** Drops the null and false left by `condition && element`, which would otherwise show as words. */
export const present = (children) => children.flat(Infinity).filter((c) => c != null && c !== false);

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (v !== false && v != null) el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...present(children));
  return el;
}

/** Only for markup built from digits, such as barcode drawings. */
export function svg(markup) {
  const el = document.createElement("div");
  el.innerHTML = markup;
  return el;
}

export const $ = (selector) => document.querySelector(selector);
export const peso = (n) => "₱" + plain(n);
export const plain = (n) => Number(n).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const when = (iso) => new Date(iso).toLocaleString("en-PH", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
