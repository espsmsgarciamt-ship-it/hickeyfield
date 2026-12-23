import test from "node:test";
import assert from "node:assert/strict";
import { checkDigit, nextStoreCode, eanModules } from "../js/ean.js";

test("check digit matches known EAN-13 codes", () => {
  assert.equal(checkDigit("400638133393"), "1");
  assert.equal(checkDigit("590123412345"), "7");
});

test("store codes start with 20, are valid and skip used ones", () => {
  const first = nextStoreCode([]);
  assert.match(first, /^20\d{11}$/);
  assert.equal(first[12], checkDigit(first.slice(0, 12)));
  const second = nextStoreCode([first]);
  assert.notEqual(second, first);
});

test("modules form a 95-bar EAN-13 with guards", () => {
  const m = eanModules("4006381333931");
  assert.equal(m.length, 95);
  assert.equal(m.slice(0, 3), "101");
  assert.equal(m.slice(45, 50), "01010");
  assert.equal(m.slice(-3), "101");
});

test("modules reject a bad code", () => {
  assert.throws(() => eanModules("4006381333930"));
  assert.throws(() => eanModules("abc"));
});
