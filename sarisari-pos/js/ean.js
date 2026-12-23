// EAN-13 barcodes: check digit, in-store numbers and drawing.
const L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
const R = L.map((c) => c.replace(/./g, (b) => (b === "1" ? "0" : "1")));
const G = R.map((c) => [...c].reverse().join(""));
const PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];

export function checkDigit(twelve) {
  const sum = [...twelve].reduce((a, d, i) => a + Number(d) * (i % 2 ? 3 : 1), 0);
  return String((10 - (sum % 10)) % 10);
}

export const isEan13 = (code) => /^\d{13}$/.test(code) && checkDigit(code.slice(0, 12)) === code[12];

/** Next unused in-store code. Prefix 20 is reserved for use inside a shop. */
export function nextStoreCode(used) {
  const taken = new Set(used);
  for (let n = 1; ; n++) {
    const body = "20" + String(n).padStart(10, "0");
    const code = body + checkDigit(body);
    if (!taken.has(code)) return code;
  }
}

/** The 95 bars ("1") and spaces ("0") of a valid EAN-13. */
export function eanModules(code) {
  if (!isEan13(code)) throw new Error("Not a valid EAN-13 code");
  let out = "101";
  for (let i = 1; i < 7; i++) out += (PARITY[code[0]][i - 1] === "L" ? L : G)[code[i]];
  out += "01010";
  for (let i = 7; i < 13; i++) out += R[code[i]];
  return out + "101";
}

const QUIET = 11;

/** SVG markup for a code. Only digits reach the markup. */
export function eanSvg(code, height = 70) {
  const bars = [...eanModules(code)].map((b, i) => (b === "1" ? `M${i + QUIET} 0h1v${height}h-1z` : "")).join("");
  const width = 95 + QUIET * 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width * 2}" height="${height}" preserveAspectRatio="none" shape-rendering="crispEdges"><rect width="${width}" height="${height}" fill="#fff"/><path d="${bars}" fill="#000"/></svg>`;
}
