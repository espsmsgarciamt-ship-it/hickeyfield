import test from "node:test";
import assert from "node:assert/strict";
import { totalSentence } from "../js/speech.js";

test("says pesos and centavos in words a voice reads well", () => {
  assert.equal(totalSentence(145), "Your total is 145 pesos.");
  assert.equal(totalSentence(1), "Your total is 1 peso.");
  assert.equal(totalSentence(1250.5), "Your total is 1250 pesos and 50 centavos.");
  assert.equal(totalSentence(0.01), "Your total is 1 centavo.");
});
