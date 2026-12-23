// Saves the store in this browser.
import { createState, parseBackup, exportBackup } from "./store.js";

export const KEY = "sarisari_pos_v2";

export function load() {
  let raw = null;
  try {
    raw = localStorage.getItem(KEY);
    if (raw) return { state: parseBackup(raw) };
  } catch {
    try {
      // Keep the unreadable copy so it can still be recovered.
      if (raw) localStorage.setItem(KEY + "_damaged", raw);
    } catch { /* storage is unavailable */ }
    return { state: createState(), problem: "Saved data could not be read. Starting fresh." };
  }
  return { state: createState() };
}

export function save(state) {
  try {
    localStorage.setItem(KEY, exportBackup(state));
    return true;
  } catch {
    return false;
  }
}
