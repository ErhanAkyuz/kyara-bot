// Rappel de nuit : Kyara n'envoie jamais l'alerte « boosters pleins » de 23 h à 9 h (heure de Paris).

/** Temps pour remplir un stock vide : 10 boosters, 1 toutes les 10 minutes. */
export const FULL_REFILL_MS = 100 * 60 * 1000;

// Le bot prend le relais dès 22 h 50 : une alerte Kyara prévue juste avant 23 h peut déjà tomber la nuit.
const NIGHT_START = 22 * 60 + 50;
const NIGHT_END = 9 * 60;

const parisClock = new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/** Minutes écoulées depuis minuit, heure de Paris (heure d'été comprise). */
function parisMinutes(ms) {
  const parts = Object.fromEntries(parisClock.formatToParts(ms).map((p) => [p.type, p.value]));
  return Number(parts.hour) * 60 + Number(parts.minute);
}

/** true si, à cet instant, c'est au bot de prévenir (Kyara ne le fera pas). */
export function inNightWindow(ms) {
  const minutes = parisMinutes(ms);
  return minutes >= NIGHT_START || minutes < NIGHT_END;
}
