// Définition de la commande /kyara et de ses sous-commandes.
import { InteractionContextType, SlashCommandBuilder } from 'discord.js';

export const kyaraCommand = new SlashCommandBuilder()
  .setName('kyara')
  .setDescription('Alertes Kyara : être prévenu quand tes boosters gratuits sont pleins')
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((sub) => sub
    .setName('lier')
    .setDescription('Relier ton compte Kyara : tu seras prévenu en MP quand tes boosters sont pleins'))
  .addSubcommand((sub) => sub
    .setName('alertes')
    .setDescription('Choisir où recevoir tes alertes : en MP ou dans ce salon')
    .addStringOption((opt) => opt
      .setName('destination')
      .setDescription('Où recevoir les alertes')
      .setRequired(true)
      .addChoices(
        { name: 'En message privé', value: 'mp' },
        { name: 'Dans ce salon', value: 'salon' },
      )))
  .addSubcommand((sub) => sub
    .setName('nuit')
    .setDescription('Rappel de nuit (23 h – 9 h) : Kyara ne prévient pas la nuit, le bot peut le faire')
    .addStringOption((opt) => opt
      .setName('etat')
      .setDescription('Activer ou désactiver le rappel de nuit')
      .setRequired(true)
      .addChoices(
        { name: 'Activer', value: 'on' },
        { name: 'Désactiver', value: 'off' },
      )))
  .addSubcommand((sub) => sub
    .setName('ouverts')
    .setDescription('Dire au bot que tu viens d’ouvrir tes boosters (pour le rappel de nuit)'))
  .addSubcommand((sub) => sub
    .setName('delier')
    .setDescription('Arrêter les alertes Kyara'))
  .addSubcommand((sub) => sub
    .setName('statut')
    .setDescription('Voir si ton compte Kyara est bien relié et où arrivent tes alertes'));
