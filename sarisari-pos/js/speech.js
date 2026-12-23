// Says the total out loud so the customer can hear it.
import { tagalog, english, linked } from "./numbers.js";

const unit = (n, name) => `${n} ${name}${n === 1 ? "" : "s"}`;

/** An amount in words. numbers ("tagalog" or "english") only matters when lang is "fil". */
function amountWords(amount, lang, numbers) {
  const cents = Math.round(amount * 100);
  const [pesos, centavos] = [Math.floor(cents / 100), cents % 100];
  const join = (parts, empty) => parts.filter(Boolean).join(lang === "fil" && numbers === "tagalog" ? " at " : " and ") || empty;
  if (lang !== "fil") return join([pesos && unit(pesos, "peso"), centavos && unit(centavos, "centavo")], "0 pesos");
  if (numbers === "english") {
    return join([pesos && `${english(pesos)} ${pesos === 1 ? "peso" : "pesos"}`, centavos && `${english(centavos)} ${centavos === 1 ? "centavo" : "centavos"}`], "zero pesos");
  }
  return join([pesos && `${linked(tagalog(pesos))} piso`, centavos && `${linked(tagalog(centavos))} sentimo`], "zero piso");
}

export const totalSentence = (total, lang = "en", numbers = "tagalog") =>
  `${lang === "fil" ? "Ang total po ay" : "Your total is"} ${amountWords(total, lang, numbers)}.`;

export function changeSentence(change, lang = "en", numbers = "tagalog") {
  const fil = lang === "fil";
  if (Math.round(change * 100) === 0) return fil ? "Eksakto po ang bayad. Salamat po!" : "Exact payment. Thank you!";
  return `${fil ? "Ang sukli po ninyo ay" : "Your change is"} ${amountWords(change, lang, numbers)}. ${fil ? "Salamat po!" : "Thank you!"}`;
}

/** Returns false if this device has no way to speak. */
export function speak(sentence, lang = "en") {
  // Android's WebView cannot speak, so the app does it.
  if (window.AndroidBridge?.speak) {
    window.AndroidBridge.speak(sentence, lang);
    return true;
  }
  if (!window.speechSynthesis) return false;
  speechSynthesis.cancel();
  const words = new SpeechSynthesisUtterance(sentence);
  words.lang = lang === "fil" ? "fil-PH" : "en-PH";
  speechSynthesis.speak(words);
  return true;
}
