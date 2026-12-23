// Scanner sounds, made on the spot so there are no sound files.
let audio = null;

/** Call from a tap: phones only let a page make sound after one. */
export function unlockSound() {
  try {
    audio = audio || new AudioContext();
    audio.resume();
  } catch { /* no sound on this device */ }
}

function tone(frequency, seconds, type) {
  unlockSound();
  if (!audio) return;
  const oscillator = audio.createOscillator();
  const volume = audio.createGain();
  oscillator.type = type;
  oscillator.frequency.value = frequency;
  volume.gain.setValueAtTime(0.3, audio.currentTime);
  volume.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + seconds);
  oscillator.connect(volume).connect(audio.destination);
  oscillator.start();
  oscillator.stop(audio.currentTime + seconds);
}

export const beep = () => tone(1760, 0.15, "square"); // read and accepted
export const buzz = () => tone(220, 0.35, "sawtooth"); // needs attention
