// The real screens in Chromium, two phones, against a local copy of Firebase. npm run test:online
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { extname, join, normalize } from "node:path";
import assert from "node:assert/strict";

const { chromium } = createRequire(import.meta.url)("playwright");
const root = new URL("../..", import.meta.url).pathname;
const shots = process.env.SHOTS;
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

const browser = await chromium.launch();
const errors = [];
async function phone(label) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addInitScript(() => {
    window.POS_FIREBASE_EMULATOR = { host: "127.0.0.1", config: { apiKey: "test", authDomain: "demo-rules.firebaseapp.com", projectId: "demo-rules", appId: "1:1:web:1" } };
  });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(`${label}: ${e.message}`));
  page.on("dialog", (d) => d.accept());
  await page.goto(url);
  return page;
}
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("sarisari_pos_v2") || "null"));
const shot = (page, name) => shots && page.screenshot({ path: join(shots, `${name}.png`) });

try {
  const owner = await phone("owner");
  await owner.click("text=Everything, including cost prices");
  await owner.fill("#pin", "1234");
  await owner.fill("#pin-again", "1234");
  await owner.click("#gate button.btn");
  await owner.click("#settings-btn");
  await owner.click("#online-store");
  await owner.fill("#owner-name", "Neneng");
  await owner.fill("#owner-email", `boss${Date.now()}@example.com`);
  await owner.fill("#owner-password", "secret123");
  await owner.click("text=Create my online store");
  await owner.waitForSelector("#invite-clerk");
  await owner.click("#invite-clerk");
  const link = await owner.textContent("#invite-link");
  assert.match(link, /^sarisari-join:\?s=/);
  await shot(owner, "online-1-invite");

  // The phone's own scanner reads the QR the app draws.
  const read = await owner.evaluate(async () => {
    const image = document.querySelector("img.qr-box");
    await image.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: 640, height: 480 });
    const g = canvas.getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, 640, 480);
    g.imageSmoothingEnabled = false;
    g.drawImage(image, 120, 40, 400, 400);
    const { createDecoder } = await import("./js/decoder.js");
    return createDecoder({ qr: true }).read(canvas);
  });
  assert.equal(read, link);

  const clerk = await phone("clerk");
  // Settings has the QR buttons themselves: joining for a phone not in a store yet...
  await clerk.click("text=Everything, including cost prices");
  await clerk.fill("#pin", "4321");
  await clerk.fill("#pin-again", "4321");
  await clerk.click("#gate button.btn");
  await clerk.click("#settings-btn");
  await clerk.click("#settings-join");
  await clerk.fill("#scan-code", link);
  await clerk.click("#scan-manual button");
  await clerk.fill("#join-name", "Ben");
  await shot(clerk, "online-2-join");
  await clerk.click("text=Ask to join");
  await clerk.waitForSelector("text=Waiting for the owner");
  await shot(clerk, "online-3-waiting");

  await owner.click("#sheet >> text=Back");
  await owner.click('[aria-label="Allow Ben"]');
  await shot(owner, "online-4-team");
  await clerk.waitForSelector("#gate", { state: "hidden" });
  await clerk.waitForFunction(() => document.querySelector("#eyebrow").textContent.includes("online"));
  await owner.click("#sheet >> text=Close");
  // ...and the invite QR for the owner.
  await owner.click("#settings-btn");
  await owner.click("#settings-invite-clerk");
  await owner.waitForSelector("img.qr-box");
  await shot(owner, "online-5-settings-qr");
  await owner.click("#sheet >> text=Back");
  await owner.click("#sheet >> text=Close");

  // A clerk cannot make themselves manager on their own phone.
  await clerk.click("#settings-btn");
  await clerk.click("#sheet >> text=Switch user");
  await clerk.click("text=Everything, including cost prices");
  await clerk.waitForSelector("text=This is a clerk's phone");
  assert.equal(await clerk.locator("#pin").count(), 0);
  await clerk.click("text=Selling only");
  await clerk.click("text=Start selling");

  // A price list file would cut the phone off from the store, so it is refused.
  const list = await clerk.evaluate(async () => {
    const S = await import("./js/store.js");
    return S.exportPriceList(S.createState());
  });
  await clerk.setInputFiles("#import-file", { name: "p.json", mimeType: "application/json", buffer: Buffer.from(list) });
  await clerk.waitForSelector("#toast >> text=online store");
  assert.equal((await stored(clerk)).cloud.role, "clerk");

  // An item taken off is reported to the owner once the sale is done.
  await clerk.click('[aria-label="Add Dried Mangoes (200g) to sale"]');
  await clerk.click('[aria-label="Add Peanut Brittle (200g) to sale"]');
  await clerk.click("[data-tab=sale]");
  await clerk.click('[aria-label="Take off Dried Mangoes (200g)"]');
  await clerk.click("text=Exact");
  await clerk.click("#complete");
  await owner.waitForFunction(() => Object.entries(JSON.parse(localStorage.getItem("sarisari_pos_v2")).staff).some(([k, v]) => k.startsWith("online:") && v.events.some((x) => x.kind === "removed")));
  await owner.click("[data-tab=reports]");
  await owner.waitForSelector("text=Item taken off");
  await shot(owner, "online-6-removed");
  await owner.click("[data-tab=products]");
  await clerk.click("#sheet >> text=New sale");

  // A sale on the clerk's phone reaches the owner.
  await clerk.click('[aria-label="Add Banana Chips (200g) to sale"]');
  await clerk.click("[data-tab=sale]");
  await clerk.click("text=Exact");
  await clerk.click("#complete");
  await owner.waitForFunction(() => JSON.parse(localStorage.getItem("sarisari_pos_v2")).sales.length === 2);
  assert.equal((await stored(owner)).sales[0].cashier, "Ben");
  const clerkData = await stored(clerk);
  assert.equal(clerkData.cloud.role, "clerk");
  assert.ok(clerkData.products.every((p) => p.cost === null));

  // Both survive closing and opening the app.
  await clerk.reload();
  // A clerk's phone asks only who is selling, not to join again.
  await clerk.waitForSelector("text=Who is selling?");
  await clerk.click("text=Start selling");
  await owner.reload();
  await owner.click("text=Everything, including cost prices");
  await owner.fill("#pin", "1234");
  await owner.click("#gate button.btn");
  await owner.click('[aria-label="Add Banana Chips (200g) to sale"]');
  await owner.click("[data-tab=sale]");
  await owner.click("text=Exact");
  await owner.click("#complete");
  const stock = async (page) => (await stored(page)).products.find((p) => p.name.startsWith("Banana")).stock;
  await clerk.waitForFunction(() => JSON.parse(localStorage.getItem("sarisari_pos_v2")).products.find((p) => p.name.startsWith("Banana")).stock === 28);
  assert.equal(await stock(owner), 28);
  // Settings can show a QR code that opens the web copy of the app, on clerk phones too.
  await clerk.click("#settings-btn");
  await clerk.click("#share-app");
  await clerk.waitForSelector("img.qr-box");
  assert.equal(await clerk.textContent("#app-link"), "https://demo-rules.web.app");
  await shot(clerk, "online-7-share-app");
  assert.deepEqual(errors, []);
  console.log("Online browser checks passed.");
} finally {
  await browser.close();
  server.close();
}
