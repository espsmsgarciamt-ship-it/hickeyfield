// The voice for the total, kept per phone like the color theme.
const KEY = "sarisari_pos_voice";
export const LANGUAGES = [["en", "English"], ["fil", "Filipino"]];
export const NUMBERS = [["tagalog", "Tagalog"], ["english", "English (Taglish)"]];

export function currentVoice() {
  let saved = [];
  try {
    saved = (localStorage.getItem(KEY) ?? "").split(":");
  } catch { /* storage is unavailable */ }
  return {
    lang: LANGUAGES.some(([id]) => id === saved[0]) ? saved[0] : "en",
    numbers: NUMBERS.some(([id]) => id === saved[1]) ? saved[1] : "tagalog",
  };
}

export function saveVoice({ lang, numbers }) {
  try {
    localStorage.setItem(KEY, `${lang}:${numbers}`);
  } catch { /* storage is unavailable */ }
}
