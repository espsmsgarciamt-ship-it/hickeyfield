import test from "node:test";
import assert from "node:assert/strict";
import { totalSentence, changeSentence } from "../js/speech.js";

test("says pesos and centavos in words a voice reads well", () => {
  assert.equal(totalSentence(145), "Your total is 145 pesos.");
  assert.equal(totalSentence(1), "Your total is 1 peso.");
  assert.equal(totalSentence(1250.5), "Your total is 1250 pesos and 50 centavos.");
  assert.equal(totalSentence(0.01), "Your total is 1 centavo.");
});

test("Filipino with Tagalog numbers and the right linkers", () => {
  const say = (n) => totalSentence(n, "fil", "tagalog").replace(/^Ang total po ay |\.$/g, "");
  assert.equal(totalSentence(205, "fil", "tagalog"), "Ang total po ay dalawang daan at limang piso.");
  for (const [n, words] of [
    [1, "isang piso"], [4, "apat na piso"], [9, "siyam na piso"], [10, "sampung piso"], [11, "labing-isang piso"],
    [16, "labing-anim na piso"], [20, "dalawampung piso"], [45, "apatnapu't limang piso"], [100, "isang daang piso"],
    [145, "isang daan at apatnapu't limang piso"], [400, "apat na raang piso"], [1000, "isang libong piso"],
    [1250, "isang libo dalawang daan at limampung piso"], [4005, "apat na libo at limang piso"],
    [21000, "dalawampu't isang libong piso"], [1000000, "isang milyong piso"],
  ]) assert.equal(say(n), words, String(n));
  assert.equal(say(12.5), "labindalawang piso at limampung sentimo");
  assert.equal(say(0.25), "dalawampu't limang sentimo");
});

test("Filipino with English numbers", () => {
  assert.equal(totalSentence(205, "fil", "english"), "Ang total po ay two hundred five pesos.");
  assert.equal(totalSentence(1, "fil", "english"), "Ang total po ay one peso.");
  assert.equal(totalSentence(21045.75, "fil", "english"), "Ang total po ay twenty-one thousand forty-five pesos and seventy-five centavos.");
});

test("says the change after a sale, or that the payment was exact", () => {
  assert.equal(changeSentence(95, "en"), "Your change is 95 pesos. Thank you!");
  assert.equal(changeSentence(95, "fil", "tagalog"), "Ang sukli po ninyo ay siyamnapu't limang piso. Salamat po!");
  assert.equal(changeSentence(95, "fil", "english"), "Ang sukli po ninyo ay ninety-five pesos. Salamat po!");
  assert.equal(changeSentence(0, "en"), "Exact payment. Thank you!");
  assert.equal(changeSentence(0, "fil", "tagalog"), "Eksakto po ang bayad. Salamat po!");
});
