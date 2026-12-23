// The voice for the total, kept per phone like the color theme.
const KEY = "sarisari_pos_voice";
export const LANGUAGES = [["en", "English"], ["fil", "Filipino"]];
export const NUMBERS = [["tagalog", "Tagalog"], ["english", "English (Taglish)"]];
export const CHANGE = [["auto", "Automatically"], ["tap", "Only when I tap"]];

export function currentVoice() {
  let saved = [];
  try {
    saved = (localStorage.getItem(KEY) ?? "").split(":");
  } catch { /* storage is unavailable */ }
  return {
    lang: LANGUAGES.some(([id]) => id === saved[0]) ? saved[0] : "en",
    numbers: NUMBERS.some(([id]) => id === saved[1]) ? saved[1] : "tagalog",
    change: CHANGE.some(([id]) => id === saved[2]) ? saved[2] : "auto",
  };
}

export function saveVoice({ lang, numbers, change }) {
  try {
    localStorage.setItem(KEY, `${lang}:${numbers}:${change}`);
  } catch { /* storage is unavailable */ }
}
