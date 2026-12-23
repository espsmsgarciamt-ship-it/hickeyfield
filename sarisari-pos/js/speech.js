// Says the total out loud so the customer can hear it.
import { tagalog, english, linked } from "./numbers.js";

const unit = (n, name) => `${n} ${name}${n === 1 ? "" : "s"}`;

/** @param lang "en" or "fil"; numbers ("tagalog" or "english") only matters for "fil". */
export function totalSentence(total, lang = "en", numbers = "tagalog") {
  const cents = Math.round(total * 100);
  const [pesos, centavos] = [Math.floor(cents / 100), cents % 100];
  const join = (parts, empty) => parts.filter(Boolean).join(lang === "fil" && numbers === "tagalog" ? " at " : " and ") || empty;
  if (lang !== "fil") return `Your total is ${join([pesos && unit(pesos, "peso"), centavos && unit(centavos, "centavo")], "0 pesos")}.`;
  const words =
    numbers === "english"
      ? join([pesos && `${english(pesos)} ${pesos === 1 ? "peso" : "pesos"}`, centavos && `${english(centavos)} ${centavos === 1 ? "centavo" : "centavos"}`], "zero pesos")
      : join([pesos && `${linked(tagalog(pesos))} piso`, centavos && `${linked(tagalog(centavos))} sentimo`], "zero piso");
  return `Ang total po ay ${words}.`;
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
