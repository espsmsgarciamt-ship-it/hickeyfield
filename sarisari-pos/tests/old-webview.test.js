// Phones with an old Android System WebView (Android 11 ships version 83) must still load the app.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const root = new URL("../", import.meta.url);

test("no script uses ??=, ||= or &&= (WebView 85 and later only)", () => {
  const bad = readdirSync(new URL("js/", root))
    .filter((f) => /(\?\?|\|\||&&)=/.test(readFileSync(new URL("js/" + f, root), "utf8")));
  assert.deepEqual(bad, []);
});

test("the camera view and the sheet have a size without aspect-ratio and dvh", () => {
  const css = readFileSync(new URL("style.css", root), "utf8");
  assert.match(css, /@supports not \(aspect-ratio/);
  assert.match(css, /max-height:92vh;max-height:92dvh/);
});

test("replaceChildren (WebView 86 and later only) is filled in before the app starts", async () => {
  const html = readFileSync(new URL("index.html", root), "utf8");
  assert.ok(html.indexOf("js/compat.js") > -1 && html.indexOf("js/compat.js") < html.indexOf("js/main.js"));

  // Run compat.js against a stand-in for an old engine that lacks the method.
  class Element {
    constructor() { this.kids = ["old"]; }
    get firstChild() { return this.kids[0] ?? null; }
    removeChild(k) { this.kids.splice(this.kids.indexOf(k), 1); }
    append(...k) { this.kids.push(...k); }
  }
  class Document {}
  class DocumentFragment {}
  new Function("Element", "Document", "DocumentFragment", readFileSync(new URL("js/compat.js", root), "utf8"))(
    Element, Document, DocumentFragment);
  const el = new Element();
  el.replaceChildren("a", "b");
  assert.deepEqual(el.kids, ["a", "b"]);
});
