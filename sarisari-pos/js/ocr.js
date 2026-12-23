// The fallback when the bars will not read: read the number printed under them. Works offline.
import { barcodeFromText } from "./digits.js";

// Strips of the picture to look in, around where the digits sit when the barcode is centred.
const STRIPS = [[0.6, 0.18], [0.52, 0.18], [0.68, 0.18], [0.44, 0.18], [0, 1]];

let starting = null;

export function loadScript(src) {
  return new Promise((resolve, reject) => {
    const script = Object.assign(document.createElement("script"), { src, onload: resolve, onerror: reject });
    document.head.append(script);
  });
}

/** Loaded the first time it is needed: it is several megabytes. */
function worker() {
  starting = starting || (async () => {
    await loadScript("vendor/ocr/tesseract.min.js");
    const path = new URL("vendor/ocr/", document.baseURI).href;
    const w = await window.Tesseract.createWorker("eng", 1, {
      workerPath: `${path}worker.min.js`,
      corePath: `${path}tesseract-core-simd-lstm.wasm.js`,
      langPath: path.replace(/\/$/, ""),
      workerBlobURL: false,
      cacheMethod: "none",
    });
    await w.setParameters({ tessedit_char_whitelist: "0123456789 ", tessedit_pageseg_mode: "6" });
    return w;
  })();
  starting.catch(() => (starting = null));
  return starting;
}

export function createDigitReader() {
  const strip = document.createElement("canvas");
  let turn = 0;
  let last = null;
  return {
    /** Resolves to a number only after two separate pictures gave the same one. */
    async read(frame) {
      const [top, height] = STRIPS[turn++ % STRIPS.length];
      strip.width = frame.width;
      strip.height = Math.round(frame.height * height);
      strip.getContext("2d").drawImage(frame, 0, Math.round(frame.height * top), strip.width, strip.height, 0, 0, strip.width, strip.height);
      const { data } = await (await worker()).recognize(strip);
      const code = barcodeFromText(data.text);
      if (!code) return null;
      if (code === last) return code;
      last = code;
      return null;
    },
  };
}
