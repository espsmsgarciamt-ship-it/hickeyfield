// Dated deliveries. A product keeps one batch per delivery with what is left of it.

/** Sets the count. What leaves is taken from undated stock first, then the oldest delivery. */
export function setStock(product, stock) {
  const batches = product.batches ?? [];
  const dated = batches.reduce((a, b) => a + b.left, 0);
  let take = dated - Math.min(dated, stock);
  for (const batch of [...batches].sort((a, b) => a.received.localeCompare(b.received))) {
    const n = Math.min(take, batch.left);
    batch.left -= n;
    take -= n;
  }
  if (product.batches) product.batches = batches.filter((b) => b.left > 0);
  product.stock = stock;
}

export const isDay = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
