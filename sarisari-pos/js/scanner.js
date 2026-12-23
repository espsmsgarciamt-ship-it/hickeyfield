// Camera scanning (ZXing) and support for USB / Bluetooth scanners, which type like a keyboard.
import { $ } from "./dom.js";

let reader = null;
let session = 0;
let onCode = () => {};

export function openScanner(callback) {
  onCode = callback;
  const mine = ++session;
  const dialog = $("#scanner");
  const status = $("#scan-status");
  $("#scan-code").value = "";
  status.textContent = "Starting camera…";
  dialog.showModal();

  if (!navigator.mediaDevices?.getUserMedia) {
    status.textContent = "The camera needs an https link. Type the barcode below.";
    return;
  }
  const Z = window.ZXing;
  const formats = ["EAN_13", "EAN_8", "UPC_A", "UPC_E", "CODE_128", "CODE_39", "ITF"].map((f) => Z.BarcodeFormat[f]);
  const hints = new Map([[Z.DecodeHintType.POSSIBLE_FORMATS, formats], [Z.DecodeHintType.TRY_HARDER, true]]);
  const current = new Z.BrowserMultiFormatReader(hints, 150);
  reader = current;
  current
    .decodeFromConstraints({ video: { facingMode: "environment", width: { ideal: 1280 } } }, "video", (result) => {
      if (mine === session && result) finish(result.getText());
    })
    .then(() => {
      // Closed while the camera was still starting: switch it off again.
      if (mine !== session) current.reset();
      else status.textContent = "Hold the barcode inside the box";
    })
    .catch(() => {
      if (mine === session) status.textContent = "Camera not available. Allow camera access, or type the barcode below.";
    });
}

export function closeScanner() {
  session++;
  reader?.reset();
  reader = null;
  if ($("#scanner").open) $("#scanner").close();
}

function finish(code) {
  closeScanner();
  navigator.vibrate?.(60);
  onCode(code.trim());
}

export function setupScanner(onKeyboardScan) {
  $("#scan-close").addEventListener("click", closeScanner);
  $("#scanner").addEventListener("cancel", closeScanner);
  $("#scan-manual").addEventListener("submit", (e) => {
    e.preventDefault();
    const code = $("#scan-code").value.trim();
    if (code) finish(code);
  });

  // A scanner gun sends its digits much faster than a person types, then Enter.
  let typed = "";
  let last = 0;
  document.addEventListener("keydown", (e) => {
    if (e.target.matches("input, select") && e.target.id !== "search") return;
    if (e.timeStamp - last > 60) typed = "";
    last = e.timeStamp;
    if (e.key === "Enter" && typed.length >= 6) {
      e.preventDefault();
      const code = typed;
      typed = "";
      if ($("#scanner").open) finish(code);
      else onKeyboardScan(code);
    } else if (e.key.length === 1) typed += e.key;
  });
}
