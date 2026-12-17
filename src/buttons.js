// Boutons Discord du rappel de nuit. L'identifiant de la personne est dans le bouton :
// dans un salon, quelqu'un d'autre ne peut pas appuyer à sa place.
import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';

const ACTIONS = new Set(['ouverts', 'nuit']);

const row = (button) => new ActionRowBuilder().addComponents(button);

/** « J'ai ouvert mes boosters » : lance le compte à rebours de 100 min. */
export const openedButtonRow = (userId) => row(new ButtonBuilder()
  .setCustomId(`kyara:ouverts:${userId}`)
  .setLabel("J'ai ouvert mes boosters")
  .setEmoji('📦')
  .setStyle(ButtonStyle.Primary));

/** Confirmation, après l'avertissement, pour activer le rappel de nuit. */
export const nightConfirmRow = (userId) => row(new ButtonBuilder()
  .setCustomId(`kyara:nuit:${userId}`)
  .setLabel('Activer le rappel de nuit quand même')
  .setEmoji('🌙')
  .setStyle(ButtonStyle.Danger));

/** { action, userId } pour un bouton du bot, sinon null. */
export function parseButtonId(customId) {
  const [prefix, action, userId] = String(customId).split(':');
  if (prefix !== 'kyara' || !ACTIONS.has(action) || !userId) return null;
  return { action, userId };
}
