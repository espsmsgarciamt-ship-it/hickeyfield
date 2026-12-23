// Picks the barcode number out of text read from a picture. The check digit must be right.

export function isGtin(code) {
  if (!/^(\d{8}|\d{12}|\d{13})$/.test(code)) return false;
  const sum = [...code].reverse().reduce((a, d, i) => a + Number(d) * (i % 2 ? 3 : 1), 0);
  return sum % 10 === 0;
}

// How the digits are laid out under the bars. The tall guard bars are often read as an extra "1".
const LAYOUTS = [
  /(?:^| )(\d)[1 ]*?(\d{6})[1 ]*? (\d{6})(?=[1 ]*$| )/, // EAN-13
  /(?:^| )(\d) (\d{5}) (\d{5}) (\d)(?= |$)/, // UPC-A
  /(?:^| )(\d{4}) (\d{4})(?= |$)/, // EAN-8
];

export function barcodeFromText(text) {
  for (const raw of String(text).split("\n")) {
    const line = raw.replace(/\s+/g, " ").trim();
    const joined = line.replace(/ /g, "");
    if (/^\d+$/.test(joined) && isGtin(joined)) return joined;
    for (const layout of LAYOUTS) {
      const found = line.match(layout);
      const code = found && found.slice(1).join("");
      if (code && isGtin(code)) return code;
    }
  }
  return null;
}
