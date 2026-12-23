// Says the total out loud so the customer can hear it.

const unit = (n, name) => `${n} ${name}${n === 1 ? "" : "s"}`;

export function totalSentence(total) {
  const cents = Math.round(total * 100);
  const [pesos, centavos] = [Math.floor(cents / 100), cents % 100];
  const parts = [pesos && unit(pesos, "peso"), centavos && unit(centavos, "centavo")].filter(Boolean);
  return `Your total is ${parts.join(" and ") || "0 pesos"}.`;
}

/** Returns false if this device has no way to speak. */
export function speak(sentence) {
  // Android's WebView cannot speak, so the app does it.
  if (window.AndroidBridge?.speak) {
    window.AndroidBridge.speak(sentence);
    return true;
  }
  if (!window.speechSynthesis) return false;
  speechSynthesis.cancel();
  const words = new SpeechSynthesisUtterance(sentence);
  words.lang = "en-PH";
  speechSynthesis.speak(words);
  return true;
}
