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
    .setName('delier')
    .setDescription('Arrêter les alertes Kyara'))
  .addSubcommand((sub) => sub
    .setName('statut')
    .setDescription('Voir si ton compte Kyara est bien relié et où arrivent tes alertes'));
