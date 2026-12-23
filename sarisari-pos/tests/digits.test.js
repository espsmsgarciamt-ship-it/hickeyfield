import test from "node:test";
import assert from "node:assert/strict";
import { barcodeFromText } from "../js/digits.js";

test("reads EAN-13 digits as printed, including guard bars seen as 1", () => {
  assert.equal(barcodeFromText("4 800016 644931"), "4800016644931");
  assert.equal(barcodeFromText("41800016 644931"), "4800016644931");
  assert.equal(barcodeFromText("411 800016 1 644931"), "4800016644931");
  assert.equal(barcodeFromText("junk 12\n4800016644931\n7"), "4800016644931");
});

test("reads UPC-A and EAN-8", () => {
  assert.equal(barcodeFromText("0 36000 29145 2"), "036000291452");
  assert.equal(barcodeFromText("9638 5074"), "96385074");
});

test("returns nothing rather than guess", () => {
  assert.equal(barcodeFromText("800016 644931"), null, "leading digit missing");
  assert.equal(barcodeFromText("4 800016 644932"), null, "check digit wrong");
  assert.equal(barcodeFromText("47800016 644931"), null);
  assert.equal(barcodeFromText("PRICE 25.00 LOT 123456"), null);
  assert.equal(barcodeFromText(""), null);
});
