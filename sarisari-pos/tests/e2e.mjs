// Drives the real app in Chromium. The "camera" plays a video of a barcode.
// Needs Playwright: npm i -D playwright, or use a global install.
import { createServer } from "node:http";
import { readFile, writeFile, mkdtemp } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, extname, normalize } from "node:path";
import assert from "node:assert/strict";
import { eanModules } from "../js/ean.js";

const { chromium } = createRequire(import.meta.url)("playwright");
const root = new URL("..", import.meta.url).pathname;
const shots = process.env.SHOTS;
const CODE = "4800016644931";

async function barcodeVideo(dir) {
  const W = 640, H = 480, k = 4, bars = eanModules(CODE), left = (W - bars.length * k) / 2;
  const luma = Buffer.alloc(W * H, 255);
  for (let y = 150; y < 330; y++) for (let x = 0; x < bars.length * k; x++) if (bars[Math.floor(x / k)] === "1") luma[y * W + left + x] = 0;
  const frame = Buffer.concat([Buffer.from("FRAME\n"), luma, Buffer.alloc((W * H) / 2, 128)]);
  const path = join(dir, "barcode.y4m");
  await writeFile(path, Buffer.concat([Buffer.from(`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\n`), ...Array(10).fill(frame)]));
  return path;
}

/** A label whose bars are scratched through from top to bottom, with the number still printed. */
async function damagedVideo(browser, dir) {
  const page = await browser.newPage();
  const gray = await page.evaluate((bars) => {
    const c = Object.assign(document.createElement("canvas"), { width: 640, height: 480 });
    const g = c.getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, 640, 480);
    g.fillStyle = "#000";
    [...bars].forEach((b, i) => b === "1" && g.fillRect(130 + i * 4, 120, 4, i < 3 || i > 91 || (i > 44 && i < 50) ? 200 : 180));
    g.font = "36px Arial";
    g.textBaseline = "top";
    g.textAlign = "center";
    g.fillText("4", 108, 304);
    g.fillText("800016", 224, 304);
    g.fillText("644931", 412, 304);
    g.fillStyle = "#fff";
    g.fillRect(190, 110, 70, 185);
    const { data } = g.getImageData(0, 0, 640, 480);
    return Array.from({ length: 640 * 480 }, (_, i) => data[i * 4]);
  }, eanModules(CODE));
  await page.close();
  const frame = Buffer.concat([Buffer.from("FRAME\n"), Buffer.from(gray), Buffer.alloc((640 * 480) / 2, 128)]);
  const path = join(dir, "damaged.y4m");
  await writeFile(path, Buffer.concat([Buffer.from("YUV4MPEG2 W640 H480 F10:1 Ip A1:1 C420jpeg\n"), ...Array(10).fill(frame)]));
  return path;
}

const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const server = createServer(async (req, res) => {
  const path = normalize(new URL(req.url, "http://x").pathname).replace(/\/$/, "/index.html");
  try {
    const body = await readFile(join(root, path));
    res.writeHead(200, { "content-type": types[extname(path)] ?? "text/plain" }).end(body);
  } catch {
    res.writeHead(404).end();
  }
}).listen(0);
await new Promise((r) => server.once("listening", r));
const url = `http://localhost:${server.address().port}/`;

const video = await barcodeVideo(await mkdtemp(join(tmpdir(), "pos-")));
const browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-video-capture=${video}`] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, permissions: ["camera"] });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("dialog", (d) => d.accept());
await page.route("**/*openfoodfacts*/**", (r) => r.fulfill({ json: { product: { product_name: "Sample Crackers", quantity: "250g" } } }));
await page.route("**/fonts.googleapis.com/**", (r) => r.fulfill({ contentType: "text/css", body: "" }));
const shot = async (name) => shots && page.screenshot({ path: join(shots, `${name}.png`) });
const sheet = page.locator("#sheet");
const step = (name) => console.log("ok -", name);

const signIn = async (target) => {
  await target.locator("#gate").getByRole("button", { name: /Manager/ }).click();
  await target.locator("#pin").fill("4821");
  if (await target.locator("#pin-again").count()) await target.locator("#pin-again").fill("4821");
  await target.locator("#gate").getByRole("button", { name: "Open" }).click();
  await target.locator("#gate").waitFor({ state: "hidden" });
};
const startAs = async (target, name) => {
  await target.locator("#seller-name").or(target.getByRole("button", { name: "＋ New name" })).first().waitFor();
  if (!(await target.locator("#seller-name").isVisible())) await target.getByRole("button", { name: "＋ New name" }).click();
  await target.locator("#seller-name").fill(name);
  await target.getByRole("button", { name: "Start selling" }).click();
  await target.locator("#gate").waitFor({ state: "hidden" });
};
// Note the pitch of every sound the app makes.
await page.addInitScript(() => {
  window.tones = [];
  const start = OscillatorNode.prototype.start;
  OscillatorNode.prototype.start = function (...a) {
    window.tones.push(this.frequency.value);
    return start.apply(this, a);
  };
});
const tones = () => page.evaluate(() => window.tones.splice(0));
await page.goto(url);
await signIn(page);
assert.equal(await page.locator("[data-product]").count(), 50);
const addBox = await page.locator("#add-product").boundingBox();
assert.ok(addBox && addBox.y + addBox.height < 500, "Add product is visible without scrolling");
await page.click("[aria-label='Remove Banana Chips (200g)']");
assert.equal(await page.locator("[data-product]").count(), 49);
await page.evaluate(() => localStorage.removeItem("sarisari_pos_v2"));
await page.reload();
await signIn(page);
await shot("1-products");

// Unknown barcode from the camera opens the add form with the name filled in.
await page.click("#scan-btn");
await sheet.getByRole("heading", { name: "Add product" }).waitFor({ timeout: 15000 });
assert.equal(await sheet.locator("[name=barcode]").inputValue(), CODE);
await page.waitForFunction(() => document.querySelector("[name=name]").value === "Sample Crackers 250g");
await sheet.locator("[name=cost]").fill("40");
await sheet.locator("[name=price]").fill("55");
assert.equal(await page.textContent("#profit"), "₱15.00");
await sheet.locator("[name=stock]").fill("20");
await shot("2-add");
await sheet.getByRole("button", { name: "Save & add to sale" }).click();
assert.equal(await page.textContent("#total"), "₱55.00");
assert.deepEqual(await tones(), [220], "a low buzz for a new barcode");
step("camera reads a new barcode and the product is added");

// The same barcode again goes straight into the sale.
await page.getByRole("button", { name: "📷 Scan next item" }).click();
await page.waitForFunction(() => document.querySelector("#total")?.textContent === "₱110.00", null, { timeout: 15000 });
// The scanner stays open, and the item still in view is not added again.
await page.waitForTimeout(5000);
assert.equal(await page.textContent("#total"), "₱110.00", "one item held in view counts once");
assert.equal(await page.isVisible("#scanner"), true);
assert.match(await page.textContent("#scan-added"), /✓ Sample Crackers 250g ₱55\.00 · Total ₱110\.00/);
await shot("2b-keep-scanning");
await page.click("#scan-done");
assert.equal(await page.evaluate(() => document.querySelector("video").srcObject), null, "camera is released");
assert.deepEqual(await tones(), [1760], "a high beep for an added item, once");
// Switched off, it closes after one item, and the choice is remembered.
await page.click("#scan-btn");
await page.click("#scan-keep");
await page.locator("#scanner").waitFor({ state: "hidden", timeout: 15000 });
assert.equal(await page.textContent("#total"), "₱165.00");
await page.click("#scan-btn");
assert.match(await page.textContent("#scan-keep"), /Off/);
await page.locator("#scanner").waitFor({ state: "hidden", timeout: 15000 });
assert.equal(await page.textContent("#total"), "₱220.00");
await page.click("[aria-label='Less Sample Crackers 250g']");
await page.click("[aria-label='Less Sample Crackers 250g']");
await tones();
step("camera reads a known barcode into the sale");

// A USB scanner types the digits and presses Enter.
await page.locator("body").click({ position: { x: 5, y: 200 } });
await page.keyboard.type(CODE);
await page.keyboard.press("Enter");
await page.waitForFunction(() => document.querySelector("#total").textContent === "₱165.00");
assert.deepEqual(await tones(), [1760]);
step("keyboard scanner adds an item");

await page.getByRole("button", { name: "₱200" }).click();
assert.equal(await page.textContent("#change"), "₱35.00");
await shot("3-sale");
await page.click("#complete");
assert.match(await sheet.locator(".receipt").innerText(), /SALES RECEIPT[\s\S]*Sample Crackers 250g[\s\S]*3 × 55\.00[\s\S]*35\.00/);
await shot("4-receipt");
await sheet.getByRole("button", { name: "New sale" }).click();
step("sale completes with change and a receipt");

// New category, then a product with a created barcode and stickers.
await page.click("[aria-label='New category']");
await sheet.getByLabel("Name").fill("Toiletries");
await sheet.getByRole("button", { name: "Save category" }).click();
await page.click("#add-product");
await sheet.locator("[name=name]").fill("<img src=x onerror=alert(1)> Sugar");
await sheet.locator("[name=price]").fill("25");
await sheet.locator("[name=stock]").fill("40");
await sheet.locator("[name=category]").selectOption({ label: "📦 Others" });
await sheet.locator("[name=category]").selectOption("__new");
await sheet.getByLabel("Name").fill("Repacked");
await sheet.getByRole("button", { name: "Save category" }).click();
assert.equal(await sheet.locator("[name=name]").inputValue(), "<img src=x onerror=alert(1)> Sugar", "form is kept");
await sheet.getByRole("button", { name: "▮▯▮ Create a barcode" }).click();
const made = await sheet.locator("[name=barcode]").inputValue();
assert.match(made, /^20\d{11}$/);
await sheet.getByRole("button", { name: "Save product" }).click();
await sheet.getByRole("button", { name: "🖨 Print stickers" }).waitFor();
await shot("5-barcode");
const [download] = await Promise.all([page.waitForEvent("download"), sheet.getByRole("button", { name: "⬇ Save as picture" }).click()]);
assert.equal(download.suggestedFilename(), `barcode-${made}.png`);
await sheet.getByRole("button", { name: "🖨 Print stickers" }).click();
assert.equal(await sheet.locator(".sticker").count(), 12);
await page.evaluate(() => (window.print = () => {}));
await sheet.getByRole("button", { name: "🖨 Print 12 stickers" }).click();
assert.equal(await page.locator("#print .sticker").count(), 12);
await shot("6-stickers");
await sheet.getByRole("button", { name: "Back" }).click();
await sheet.getByRole("button", { name: "Done" }).click();
assert.equal(await page.locator("main img").count(), 0, "names are never run as markup");
step("categories, created barcode, stickers and picture");

await page.getByRole("button", { name: "Manage" }).click();
await sheet.getByRole("button", { name: "Delete Repacked" }).click();
await sheet.getByRole("button", { name: "Close" }).click();

await page.click("#settings-btn");
await sheet.getByLabel("Store name").fill("Tindahan ni Maria");
await sheet.getByRole("button", { name: "Save" }).click();
await page.reload();
await signIn(page);
assert.equal(await page.textContent("#store-name"), "Tindahan ni Maria");
assert.equal(await page.locator("[data-product]").count(), 52);
step("store name and products survive a reload");

await page.click("#settings-btn");
const [backup] = await Promise.all([page.waitForEvent("download"), sheet.getByRole("button", { name: "⬇ Export backup" }).click()]);
const saved = await backup.path();
await sheet.getByRole("button", { name: "Restock all items" }).click();
await page.click("#settings-btn");
await page.setInputFiles("#import-file", saved);
await signIn(page);
await page.click("nav [data-tab=reports]");
await page.locator("#view-reports").getByText("Sale #1").waitFor();
await shot("7-reports");
step("backup restores sales");

await page.click("nav [data-tab=products]");
assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390, "no sideways scroll on a phone");
await page.setViewportSize({ width: 1280, height: 800 });
assert.ok(await page.locator("#view-sale").isVisible());
assert.ok(await page.locator("#view-products").isVisible());
await shot("8-desktop");
step("layouts fit phone and computer");

// Inside the Android app, printing and saving files go through the native bridge.
const phone = await browser.newPage({ viewport: { width: 390, height: 844 } });
phone.on("pageerror", (e) => errors.push(e.message));
await phone.addInitScript(() => {
  window.calls = [];
  window.AndroidBridge = { speak: (...a) => window.calls.push(["speak", ...a]), print: (n) => window.calls.push(["print", n]), saveFile: (...a) => window.calls.push(["save", ...a]) };
});
await phone.goto(url);
await signIn(phone);
await phone.click("[aria-label='Add Dried Mangoes (200g) to sale']");
await phone.click("nav [data-tab=sale]");
await phone.click("#say-total");
assert.deepEqual(await phone.evaluate(() => window.calls.splice(0)), [["speak", "Your total is 180 pesos.", "en"]]);
await phone.click("#settings-btn");
await phone.locator("#sheet [data-voice=fil]").click();
await phone.click("#try-voice");
await phone.locator("#sheet [data-voice=english]").click();
await phone.click("#try-voice");
assert.deepEqual(await phone.evaluate(() => window.calls.splice(0).filter((c) => c[0] === "speak")), [
  ["speak", "Ang total po ay dalawang daan at limang piso.", "fil"],
  ["speak", "Ang total po ay two hundred five pesos.", "fil"],
]);
await phone.locator("#sheet [data-voice=tagalog]").click();
await phone.keyboard.press("Escape");
await phone.getByRole("button", { name: "🔊 Sabihin ang total" }).click();
assert.deepEqual(await phone.evaluate(() => window.calls.splice(0)), [["speak", "Ang total po ay isang daan at walumpung piso.", "fil"]]);
// (The manager is selling here, so the cashier name is the store's.)
// The change is spoken after a sale, again on tap, and not at all automatically when switched off.
const spoken = () => phone.evaluate(() => window.calls.splice(0).filter((c) => c[0] === "speak").map((c) => c[1]));
const complete = async (cash) => {
  await phone.locator("#cash").fill(cash);
  await phone.click("#complete");
};
await complete("200");
const change = "Ang sukli po ninyo ay dalawampung piso. Salamat po!";
assert.deepEqual(await spoken(), [change]);
await phone.click("#say-change");
assert.deepEqual(await spoken(), [change]);
await phone.getByRole("button", { name: "New sale" }).click();
await phone.click("#settings-btn");
await phone.locator("#sheet [data-voice=tap]").click();
await phone.keyboard.press("Escape");
await phone.click("[aria-label='Add Dried Mangoes (200g) to sale']");
await phone.click("nav [data-tab=sale]");
await complete("180");
assert.deepEqual(await spoken(), []);
await phone.click("#say-change");
assert.deepEqual(await spoken(), ["Eksakto po ang bayad. Salamat po!"]);
await phone.getByRole("button", { name: "New sale" }).click();
await phone.click("[aria-label='Add Dried Mangoes (200g) to sale']");
await phone.click("nav [data-tab=sale]");
await phone.getByRole("button", { name: "Exact" }).click();
await phone.click("#complete");
await phone.getByRole("button", { name: "🖨 Print" }).click();
assert.equal((await phone.evaluate(() => window.calls[0]))?.[0], "print");
assert.equal(await phone.evaluate(() => window.androidBack()), true, "back closes the receipt");
assert.equal(await phone.evaluate(() => document.querySelector("#sheet").open), false);
assert.equal(await phone.evaluate(() => window.androidBack()), true, "back returns to products");
assert.equal(await phone.evaluate(() => window.androidBack()), false, "back then leaves the app");
await phone.click("#settings-btn");
await phone.getByRole("button", { name: "⬇ Export backup" }).click();
await phone.waitForFunction(() => window.calls.some((c) => c[0] === "save"));
const [, fileName, mime, base64] = await phone.evaluate(() => window.calls.find((c) => c[0] === "save"));
assert.match(fileName, /^store-backup-.*\.json$/);
assert.equal(mime, "application/json");
assert.equal(JSON.parse(Buffer.from(base64, "base64").toString("utf8")).sales.length, 3);
step("Android bridge handles print, save and back");

// A clerk on the shared phone can sell, and cannot see or change anything private.
await page.setViewportSize({ width: 390, height: 844 });
await page.click("#settings-btn");
await sheet.getByRole("button", { name: "Switch user" }).click();
await page.locator("#gate").getByRole("button", { name: /Manager/ }).click();
await page.locator("#pin").fill("0000");
await page.locator("#gate").getByRole("button", { name: "Open" }).click();
await page.locator("#gate").getByText("Wrong PIN.").waitFor();
await page.keyboard.press("Escape");
await page.keyboard.press("Escape");
assert.ok(await page.locator("#gate").isVisible(), "sign-in cannot be dismissed");
await shot("9-gate");
await page.locator("#gate").getByRole("button", { name: /Store clerk/ }).click();
await startAs(page, "Ben");
for (const hidden of ["#add-product", "[aria-label^='Remove '] >> nth=0", "nav [data-tab=reports]", "[aria-label='New category']"]) assert.equal(await page.isVisible(hidden), false, hidden);
await page.locator("[data-product] .main").first().click();
assert.equal(await sheet.isVisible(), false, "no editing");
await page.locator("body").click({ position: { x: 5, y: 200 } });
await page.keyboard.type("9999999999");
await page.keyboard.press("Enter");
await page.getByText("Ask the manager").waitFor();
assert.equal(await sheet.isVisible(), false);
await page.click("#settings-btn");
assert.equal(await sheet.getByRole("button", { name: /backup|Send to another|Restock|price list/i }).count(), 0);
await sheet.getByRole("button", { name: "Close" }).click();
await shot("10-clerk");
step("clerk mode is selling only");

// Manager shares a price list; a new phone loads it and becomes a clerk phone.
await page.reload();
await signIn(page);
await page.click("#settings-btn");
await sheet.getByRole("button", { name: "📤 Send to another phone" }).click();
await shot("11-send");
const [list] = await Promise.all([page.waitForEvent("download"), sheet.getByRole("button", { name: "⬇ Save price list" }).click()]);
const listPath = await list.path();
assert.ok(!(await readFile(listPath, "utf8")).includes('"cost"'));
const other = await browser.newContext({ viewport: { width: 390, height: 844 } });
const clerk = await other.newPage();
clerk.on("pageerror", (e) => errors.push(e.message));
clerk.on("dialog", (d) => d.accept());
await clerk.goto(url);
await clerk.locator("#gate").getByRole("button", { name: /Store clerk/ }).click();
await clerk.setInputFiles("#import-file", listPath);
await clerk.getByText("Price list loaded.").waitFor();
await startAs(clerk, "Cora");
assert.equal(await clerk.textContent("#store-name"), "Tindahan ni Maria");
await clerk.reload();
await startAs(clerk, "Cora");
assert.equal(await clerk.isVisible("#add-product"), false);
await clerk.click("#settings-btn");
await clerk.locator("#sheet").getByRole("button", { name: "Switch user" }).isVisible();
assert.equal(await clerk.locator("#sheet").getByRole("button", { name: "⬆ Import price list" }).count(), 1);
await clerk.setInputFiles("#import-file", saved);
await clerk.getByText("Only the manager").waitFor();
assert.ok(!(await clerk.evaluate(() => localStorage.getItem("sarisari_pos_v2"))).includes('"cost": 40'), "no cost prices on the clerk phone");
step("price list moves to a clerk phone without cost prices");

// Themes are remembered.
await sheet.getByRole("button", { name: "Back", exact: true }).click();
await sheet.getByRole("button", { name: "Dark" }).click();
await page.reload();
assert.equal(await page.getAttribute("html", "data-theme"), "dark");
await signIn(page);
await shot("12-dark");
await page.click("#settings-btn");
await sheet.getByRole("button", { name: "Gradient" }).click();
await shot("13-gradient");
step("color themes are saved");

// Cancelling a sale: single items are free, the whole sale needs approval.
await page.reload();
await signIn(page);
await page.click("#settings-btn");
await sheet.locator("#approval-pin").fill("1357");
await sheet.getByRole("button", { name: "Save" }).click();
await sheet.waitFor({ state: "hidden" });
await page.click("#settings-btn");
await sheet.getByRole("button", { name: "Switch user" }).click();
await page.locator("#gate").getByRole("button", { name: /Store clerk/ }).click();
await startAs(page, "Ben");
await page.click("[aria-label='Add Dried Mangoes (200g) to sale']");
await page.click("[aria-label='Add Banana Chips (200g) to sale']");
await page.click("nav [data-tab=sale]");
assert.match(await page.textContent("#eyebrow"), /Store clerk · Ben/);
await page.click("[aria-label='Take off Dried Mangoes (200g)']");
assert.equal(await sheet.isVisible(), false, "one item needs no PIN");
await page.getByRole("button", { name: "Undo" }).click();
assert.equal(await page.textContent("#total"), "₱300.00");
const stray = /^(null|false|undefined)$/m;
assert.doesNotMatch(await page.locator("#view-sale").innerText(), stray);
await page.click("#settings-btn");
assert.doesNotMatch(await sheet.innerText(), stray);
await sheet.getByRole("button", { name: "Close" }).click();
await shot("14-sale");
await page.click("[aria-label='Take off Dried Mangoes (200g)']");
await page.click("[aria-label='Less Banana Chips (200g)']");
await sheet.getByRole("heading", { name: "Cancel this whole sale?" }).waitFor();
await sheet.locator("#approval").fill("0000");
await sheet.getByRole("button", { name: "Cancel sale" }).click();
await sheet.getByText("Wrong PIN.").waitFor();
await sheet.getByRole("button", { name: "Keep sale" }).click();
assert.equal(await page.textContent("#total"), "₱120.00");
await page.click("#cancel-sale");
await sheet.locator("#approval").fill("1357");
await shot("15-approve");
await sheet.getByRole("button", { name: "Cancel sale" }).click();
await page.getByText("Sale cancelled.").waitFor();
assert.equal(await page.locator("#total").count(), 0);
step("whole sale needs the approval PIN, single items do not");

await page.click("#settings-btn");
await sheet.getByRole("button", { name: "Switch user" }).click();
await signIn(page);
await page.click("#settings-btn");
await sheet.locator("#needs-approval").uncheck();
await shot("16-switch");
await sheet.getByRole("button", { name: "Save" }).click();
await sheet.waitFor({ state: "hidden" });
await page.click("#settings-btn");
await sheet.getByRole("button", { name: "Switch user" }).click();
await page.locator("#gate").getByRole("button", { name: /Store clerk/ }).click();
await startAs(page, "Ben");
await page.click("[aria-label='Add Dried Mangoes (200g) to sale']");
await page.click("nav [data-tab=sale]");
await page.click("#cancel-sale");
await sheet.getByRole("heading", { name: "Are you sure?" }).waitFor();
assert.equal(await sheet.locator("#approval").count(), 0);
await sheet.getByRole("button", { name: "Cancel sale" }).click();
await page.getByText("Sale cancelled.").waitFor();
step("with the rule off, a confirm is enough");

// Two Android phones talking: the bridge here carries the messages in place of Bluetooth.
const phonesBox = {};
let near = true;
const replies = new Map();
const android = async (who) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const target = await context.newPage();
  phonesBox[who] = target;
  target.on("pageerror", (e) => errors.push(e.message));
  target.on("dialog", (d) => d.accept());
  const tell = (to, message) => phonesBox[to].evaluate((m) => window.onBluetooth(m), message);
  await target.exposeFunction("bt", async (action, a, b) => {
    if (action === "start") setTimeout(() => tell(who, { type: "state", on: true }), 0);
    if (action === "devices") setTimeout(() => tell(who, { type: "devices", list: [{ name: "Neneng's phone", address: "11:22" }] }), 0);
    if (action === "reply") replies.get(a)(b);
    if (action === "sync") setTimeout(async () => {
      if (!near) return tell(who, { type: "reply", ok: false });
      const id = replies.size + 1;
      const answer = new Promise((done) => replies.set(id, done));
      await tell("manager", { type: "request", requestId: id, address: "AA:BB", data: b });
      await tell(who, { type: "reply", ok: true, data: await answer });
    }, 0);
  });
  await target.addInitScript(() => {
    const send = (...a) => void window.bt(...a);
    window.AndroidBridge = {
      bluetoothStart: () => send("start"), bluetoothStop: () => {}, bluetoothDevices: () => send("devices"),
      bluetoothSync: (address, request) => send("sync", address, request), bluetoothReply: (id, reply) => send("reply", id, reply),
      setColor: () => {}, speak: () => {}, print: () => {},
    };
  });
  await target.goto(url);
  return target;
};
const boss = await android("manager");
await signIn(boss);
await boss.click("#settings-btn");
await boss.getByRole("button", { name: "📶 Bluetooth sync" }).click();
await boss.getByRole("button", { name: "Turn receiving on" }).click();
await boss.locator("#sheet").getByText("● ON").waitFor();

const ben = await android("clerk");
await ben.locator("#gate").getByRole("button", { name: /Store clerk/ }).click();
await ben.getByRole("button", { name: "📶 Connect by Bluetooth" }).click();
await ben.locator("#clerk-name").fill("Ben");
await ben.getByRole("button", { name: "Connect Neneng's phone" }).click();
await ben.getByText("Waiting for the manager").waitFor();
await boss.getByRole("button", { name: "Allow Ben" }).click();
await ben.getByRole("button", { name: "Connect Neneng's phone" }).click();
await ben.getByText("Connected to the manager.").waitFor();
assert.match(await ben.textContent("#eyebrow"), /Ben · ● Connected/);
step("a clerk connects and the manager allows them");

const sell = async () => {
  await ben.click("nav [data-tab=products]");
  await ben.click("[aria-label='Add Dried Mangoes (200g) to sale']");
  await ben.click("nav [data-tab=sale]");
  await ben.getByRole("button", { name: "Exact" }).click();
  await ben.click("#complete");
  await ben.getByRole("button", { name: "New sale" }).click();
};
await sell();
await boss.getByRole("button", { name: "Close" }).click();
await boss.click("nav [data-tab=reports]");
await boss.getByText("Ben · ₱180.00 · 1 sales").waitFor();
await boss.click("nav [data-tab=products]");
await boss.locator("[data-product='Dried Mangoes (200g)']").getByText("23 in stock").waitFor();
step("a clerk's sale reaches the manager");

near = false;
await sell();
await ben.click("nav [data-tab=sale]");
await ben.getByText("1 sales waiting").waitFor();
if (shots) await ben.screenshot({ path: join(shots, "17-away.png") });
near = true;
await sell();
await boss.click("nav [data-tab=reports]");
await boss.getByText("Ben · ₱540.00 · 3 sales").waitFor();
if (shots) await boss.screenshot({ path: join(shots, "18-staff.png") });
step("sales made out of range arrive later");

// Monthly, fast moving and old stock.
await boss.click("nav [data-tab=products]");
await boss.click("[data-product='Dried Mangoes (200g)'] .main");
await boss.getByRole("button", { name: "📦 Add stock that arrived" }).click();
await boss.locator("#stock-qty").fill("10");
await boss.locator("#stock-received").fill("2020-06-03");
await boss.locator("#stock-expiry").fill("2020-07-01");
await boss.getByRole("button", { name: "Add to stock" }).click();
await boss.click("nav [data-tab=reports]");
const view = boss.locator("#view-reports");
await boss.click("[data-report=monthly]");
await view.locator(".stat", { hasText: "Sales" }).getByText("₱540.00").waitFor();
await view.getByText("no cost price").waitFor();
if (shots) await boss.screenshot({ path: join(shots, "19-monthly.png") });
await boss.click("[data-report=fast]");
await view.getByText("3 sold").waitFor();
await view.getByText("Not selling in these dates").waitFor();
if (shots) await boss.screenshot({ path: join(shots, "20-fast.png") });
await boss.click("[data-report=old]");
await view.getByText("Received Jun 3, 2020").waitFor();
await view.getByText("Expired Jul 1, 2020").waitFor();
if (shots) await boss.screenshot({ path: join(shots, "21-old.png") });
// Every report tab fits on narrow phones, and the button does not crowd the date below it.
for (const width of [390, 360, 320]) {
  await boss.setViewportSize({ width, height: 844 });
  const cut = await view.locator("[data-report]").evaluateAll((tabs) =>
    tabs.filter((t) => t.getBoundingClientRect().right > t.parentElement.getBoundingClientRect().right + 0.5).map((t) => t.textContent));
  assert.deepEqual(cut, [], `tabs cut off at ${width}px`);
}
await boss.setViewportSize({ width: 390, height: 844 });
const gap = await view.evaluate((v) => v.querySelector("label.f").getBoundingClientRect().top - v.querySelector(".btn").getBoundingClientRect().bottom);
assert.ok(gap >= 8, `gap under the add button: ${gap}px`);
await boss.click("[data-report=sales]");
step("monthly, fast moving and old stock reports");

// Each sale says who sold it, and the month is split by clerk.
await boss.click("[data-report=sales]");
await boss.locator("#view-reports [data-by=Ben]").count();
await boss.locator("#view-reports .row.sale", { hasText: "Ben" }).first().waitFor();
await boss.click("[data-report=monthly]");
await boss.locator("#view-reports .row", { hasText: "Ben" }).getByText("3 sales · 3 items").waitFor();
if (shots) await boss.screenshot({ path: join(shots, "22-by-clerk.png") });
await boss.click("[data-report=sales]");
step("receipts and reports name the clerk");

// Tablets: nothing spills sideways, and sideways the sale column is wide enough to read.
await boss.click("nav [data-tab=products]");
await boss.click("[aria-label='Add Banana Chips (200g) to sale']");
for (const [width, height] of [[600, 960], [800, 1280], [960, 600], [1280, 800]]) {
  await boss.setViewportSize({ width, height });
  assert.ok((await boss.evaluate(() => document.documentElement.scrollWidth)) <= width, `spills at ${width}px`);
  if (width >= 900) {
    const column = (await boss.locator("#view-sale").boundingBox()).width;
    assert.ok(column >= 360, `sale column is ${column}px at ${width}px`);
  }
}
await boss.setViewportSize({ width: 390, height: 844 });
step("tablet layouts");

// An error shows on screen instead of a silent blank page.
await boss.evaluate(() => setTimeout(() => { throw new Error("test failure"); }));
await boss.getByText("App error. Take a screenshot").waitFor();
errors.splice(errors.indexOf("test failure"), 1);
await boss.click("#app-error");
step("errors are shown");

// Bars too damaged to decode: the camera reads the printed number instead.
const damaged = await damagedVideo(browser, await mkdtemp(join(tmpdir(), "pos-ocr-")));
const second = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-video-capture=${damaged}`] });
const ocr = await second.newPage({ viewport: { width: 390, height: 844 }, permissions: ["camera"] });
ocr.on("pageerror", (e) => errors.push(e.message));
await ocr.route("**/*openfoodfacts*/**", (r) => r.fulfill({ json: {} }));
await ocr.goto(url);
await signIn(ocr);
await ocr.click("#scan-btn");
await ocr.locator("#sheet").getByRole("heading", { name: "Add product" }).waitFor({ timeout: 40000 });
assert.equal(await ocr.locator("#sheet [name=barcode]").inputValue(), CODE);
await second.close();
step("damaged bars: the printed digits are read");

// The decoder copes with a barcode held at an angle.
const bench = await browser.newPage();
bench.on("pageerror", (e) => errors.push(e.message));
await bench.goto(url);
await bench.addScriptTag({ url: "/vendor/zxing.min.js" });
for (const angle of [0, 30, -30, 45, -45, 60, 90, 180]) {
  const read = await bench.evaluate(async ({ bars, angle }) => {
    const { createDecoder } = await import("/js/decoder.js");
    const canvas = Object.assign(document.createElement("canvas"), { width: 960, height: 720 });
    const g = canvas.getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, 960, 720);
    g.translate(480, 360);
    g.rotate((angle * Math.PI) / 180);
    g.fillStyle = "#000";
    [...bars].forEach((b, i) => b === "1" && g.fillRect((i - bars.length / 2) * 4, -80, 4, 160));
    const decoder = createDecoder();
    for (let frame = 0; frame < 4; frame++) {
      const code = decoder.read(canvas);
      if (code) return code;
    }
    return null;
  }, { bars: eanModules(CODE), angle });
  assert.equal(read, CODE, `barcode at ${angle} degrees`);
}
step("barcodes are read at any angle");

assert.deepEqual(errors, []);
await browser.close();
server.close();
console.log("All browser checks passed.");
