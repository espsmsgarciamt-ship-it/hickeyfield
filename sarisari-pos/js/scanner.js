// Camera scanning (ZXing) and support for USB / Bluetooth scanners, which type like a keyboard.
import { $ } from "./dom.js";
import { createDecoder } from "./decoder.js";
import { createDigitReader } from "./ocr.js";
import { createRepeatGuard } from "./repeat.js";

let camera = null; // { stream, timer } while scanning
let session = 0;
let onCode = () => {};
let selling = false; // true when what is read goes into a sale, so scanning can go on
let guard = createRepeatGuard();

const KEEP_KEY = "sarisari_pos_keepscan";
const keeps = () => {
  try {
    return localStorage.getItem(KEEP_KEY) !== "off";
  } catch {
    return true;
  }
};
function showMode() {
  const button = $("#scan-keep");
  button.hidden = $("#scan-done").hidden = !selling;
  button.textContent = `🔁 Keep scanning: ${keeps() ? "On" : "Off"}`;
  button.setAttribute("aria-pressed", String(keeps()));
  if (!keeps()) $("#scan-done").hidden = true;
}

const SHAPE = 4 / 3; // the same shape as the box on screen
const DIGITS_AFTER = 1500; // give the bars a moment first
const HINT_AFTER = 8000;

/**
 * @param callback called with each code. For a sale it may return a line to show, and scanning goes on.
 * @param {{sale?: boolean}} [options]
 */
export async function openScanner(callback, { sale = false, qr = false } = {}) {
  $("#scanner").classList.toggle("qr", qr);
  $("#scan-title").textContent = qr ? "Scan the invite QR" : "Scan barcode";
  $("#scan-code").placeholder = qr ? "⌨ Or paste the invite here" : "⌨ Type barcode instead";
  $("#scan-code").inputMode = qr ? "text" : "numeric";
  onCode = callback;
  selling = sale;
  guard = createRepeatGuard();
  $("#scan-added").textContent = "";
  showMode();
  const mine = ++session;
  const status = $("#scan-status");
  const video = $("#video");
  $("#scan-code").value = "";
  $("#scan-torch").hidden = true;
  status.textContent = "Starting camera…";
  $("#scanner").showModal();

  if (!navigator.mediaDevices?.getUserMedia) {
    status.textContent = "The camera needs an https link. Type the barcode below.";
    return;
  }
  let stream;
  try {
    // A sharper picture than the default: small barcodes need the pixels.
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 } },
    });
    if (mine !== session) return stop(stream); // closed while the camera was starting
    video.srcObject = stream;
    await video.play();
  } catch {
    if (stream) stop(stream);
    if (mine === session) status.textContent = "Camera not available. Allow camera access, or type the barcode below.";
    return;
  }
  if (mine !== session) return stop(stream);

  camera = { stream, timer: 0 };
  tune(stream.getVideoTracks()[0]);
  status.textContent = qr ? "Point the camera at the owner's QR code" : "Hold the barcode inside the box";

  const decoder = createDecoder({ qr });
  const canvas = document.createElement("canvas");
  let lastRead = Date.now(); // when something was last in view
  const digits = createDigitReader();
  let reading = false;
  let noDigits = qr; // set if the text reader cannot start on this phone
  const readDigits = async () => {
    reading = true;
    try {
      const code = await digits.read(canvas);
      if (code && mine === session) read(code, "digits");
    } catch (error) {
      noDigits = true;
      console.warn("Could not read the digits", error);
    }
    reading = false;
  };
  const tick = () => {
    if (mine !== session) return;
    // Whatever goes wrong with one frame, keep scanning.
    try {
      if (grab(video, canvas)) {
        const code = decoder.read(canvas);
        if (code) {
          lastRead = Date.now();
          read(code, "bars");
          if (mine !== session) return; // that read closed the scanner
          status.textContent = "Move on to the next item";
        } else if (!reading && !noDigits && Date.now() - lastRead > DIGITS_AFTER) {
          status.textContent = "Reading the numbers… keep the digits inside the box";
          readDigits();
        }
      }
    } catch (error) {
      console.warn("Could not read a frame", error);
    }
    if (Date.now() - lastRead > HINT_AFTER) status.textContent = "Still trying. Hold level, move a little farther so it is sharp, avoid glare, or use the light.";
    camera.timer = setTimeout(tick, 120);
  };
  tick();
}

/** Copies the part of the picture shown in the box. Sized each time, since a turned phone changes it. */
function grab(video, canvas) {
  const { videoWidth: w, videoHeight: h } = video;
  if (!w || !h) return false;
  const cw = Math.round(Math.min(w, h * SHAPE));
  const ch = Math.round(Math.min(h, w / SHAPE));
  if (canvas.width !== cw || canvas.height !== ch) Object.assign(canvas, { width: cw, height: ch });
  canvas.getContext("2d", { willReadFrequently: true }).drawImage(video, (w - cw) / 2, (h - ch) / 2, cw, ch, 0, 0, cw, ch);
  return true;
}

/** Keeps the camera focusing and offers the light, on phones that support it. */
function tune(track) {
  const can = track.getCapabilities?.() ?? {};
  if (can.focusMode?.includes("continuous")) track.applyConstraints({ advanced: [{ focusMode: "continuous" }] }).catch(() => {});
  if (!can.torch) return;
  const button = $("#scan-torch");
  let on = false;
  button.hidden = false;
  button.onclick = () => {
    on = !on;
    track.applyConstraints({ advanced: [{ torch: on }] }).catch(() => {});
  };
}

const stop = (stream) => stream.getTracks().forEach((track) => track.stop());

export function closeScanner() {
  session++;
  if (camera) {
    clearTimeout(camera.timer);
    stop(camera.stream);
    camera = null;
  }
  $("#video").srcObject = null;
  if ($("#scanner").open) $("#scanner").close();
}

/** A code from the camera. */
function read(code, source) {
  if (selling && keeps() && !guard(code, Date.now(), source)) return;
  finish(code);
}

function finish(code) {
  navigator.vibrate?.(60);
  if (!selling || !keeps()) {
    closeScanner();
    return void onCode(code.trim(), false);
  }
  const line = onCode(code.trim(), true);
  if (line) $("#scan-added").textContent = line;
}

export function setupScanner(onKeyboardScan) {
  $("#scan-close").addEventListener("click", closeScanner);
  $("#scanner").addEventListener("cancel", closeScanner);
  $("#scan-done").addEventListener("click", closeScanner);
  $("#scan-keep").addEventListener("click", () => {
    try {
      localStorage.setItem(KEEP_KEY, keeps() ? "off" : "on");
    } catch { /* storage is unavailable */ }
    showMode();
  });
  $("#scan-manual").addEventListener("submit", (e) => {
    e.preventDefault();
    const code = $("#scan-code").value.trim();
    if (code) finish(code);
    $("#scan-code").value = "";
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
