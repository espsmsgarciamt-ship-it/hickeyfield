// Color theme, kept per phone rather than in the store data.
const KEY = "sarisari_pos_theme";
export const THEMES = [["green", "Green", "#0f6b45"], ["blue", "Blue", "#1d5fc4"], ["pink", "Pink", "#c2306b"], ["gradient", "Gradient", "#6a3de8"], ["dark", "Dark", "#0f1512"]];

export function currentTheme() {
  try {
    const saved = localStorage.getItem(KEY);
    if (THEMES.some(([id]) => id === saved)) return saved;
  } catch { /* storage is unavailable */ }
  return "green";
}

export function applyTheme(id = currentTheme()) {
  const color = THEMES.find(([name]) => name === id)[2];
  document.documentElement.dataset.theme = id;
  document.querySelector("meta[name=theme-color]").content = color;
  window.AndroidBridge?.setColor?.(color);
  try {
    localStorage.setItem(KEY, id);
  } catch { /* storage is unavailable */ }
}
