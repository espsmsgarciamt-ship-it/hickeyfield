// A QR code that opens the web copy of the app (Firebase Hosting), to get it onto another device.
import { loadScript } from "./ocr.js";
import { h } from "./dom.js";

/** The web copy's address: the page itself when opened from it, otherwise the Firebase project's. */
async function appLink() {
  if (location.hostname.endsWith(".web.app")) return location.origin;
  const test = window.POS_FIREBASE_EMULATOR?.config;
  const config = test ?? (await import("./firebase-config.js").then((m) => m.default, () => null));
  if (!config) throw new Error("This copy of the app has no web address.");
  return `https://${config.projectId}.web.app`;
}

/** @param app toast(), open(), button(), back() */
export async function shareApp(app) {
  try {
    const link = await appLink();
    await loadScript("vendor/qrcode.js");
    const qr = window.qrcode(0, "M");
    qr.addData(link);
    qr.make();
    app.open(
      h("h2", {}, "Share the app"),
      h("img", { class: "qr-box", alt: "QR code that opens the app", src: qr.createDataURL(8, 32) }),
      h("p", { class: "note" }, "Scan with the other phone's camera. This only opens the app; to join your store, use the clerk invite."),
      h("p", { class: "note", id: "app-link", style: "word-break:break-all;user-select:all" }, link),
      app.button("🔗 Copy link", async () => {
        try {
          await navigator.clipboard.writeText(link);
          app.toast("Link copied.");
        } catch {
          app.toast("Could not copy. Let them scan the code.");
        }
      }),
      app.button("Back", app.back, "ghost"));
  } catch (error) {
    app.toast(error.message);
  }
}
