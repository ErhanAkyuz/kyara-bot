// Point d'entrée : bot Discord + réception des notifications Kyara.
import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client, Events, GatewayIntentBits, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { AutopushClient, DEFAULT_PUSH_SERVER } from './autopush.js';
import { kyaraCommand } from './commands.js';
import { createDeliver } from './deliver.js';
import { Relay } from './relay.js';
import { Store } from './store.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const log = (...args) => console.log(new Date().toISOString(), ...args);

const token = process.env.DISCORD_TOKEN?.trim();
if (!token) {
  console.error('❌ DISCORD_TOKEN manquant. Copie .env.example en .env et colles-y le jeton de ton bot Discord.');
  process.exit(1);
}

const store = await Store.load(path.resolve(ROOT, process.env.DATA_FILE || 'data/state.json'));
const push = new AutopushClient({ url: process.env.PUSH_SERVER || DEFAULT_PUSH_SERVER, uaid: store.uaid });
const client = new Client({ intents: [GatewayIntentBits.Guilds] });

const deliver = createDeliver({
  getUser: (id) => client.users.fetch(id),
  getChannel: (id) => client.channels.fetch(id),
  log,
});

const relay = new Relay({ store, push, deliver, log });

push.on('log', (m) => log(m));
push.on('ready', ({ uaid, changed }) => {
  log('Connecté au service de notifications');
  relay.handleReady({ uaid, changed }).catch((err) => log('Erreur à la connexion :', err));
});
push.on('disconnected', ({ code }) => log(`Déconnecté du service de notifications (code ${code})`));
push.on('notification', (n) => relay.handleNotification(n).catch((err) => log('Erreur sur une notification :', err)));

async function registerCommands(guild) {
  try {
    await guild.commands.set([kyaraCommand.toJSON()]);
  } catch (err) {
    log(`Impossible d'installer /kyara sur « ${guild.name} » : ${err.message}`);
  }
}

client.once(Events.ClientReady, async (c) => {
  log(`Connecté à Discord en tant que ${c.user.tag} (${c.guilds.cache.size} serveur(s))`);
  await Promise.all(c.guilds.cache.map(registerCommands));
  push.start(); // seulement maintenant : on peut envoyer les alertes qui attendaient
});

client.on(Events.GuildCreate, (guild) => {
  log(`Ajouté au serveur « ${guild.name} »`);
  registerCommands(guild);
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand() || interaction.commandName !== 'kyara') return;
  const ephemeral = { flags: MessageFlags.Ephemeral };

  try {
    switch (interaction.options.getSubcommand()) {
      case 'lier': {
        if (!interaction.inGuild() || !interaction.channelId) {
          await interaction.reply({ content: 'Tape cette commande dans un salon du serveur.', ...ephemeral });
          return;
        }
        await interaction.deferReply(ephemeral);
        const text = await relay.link({ userId: interaction.user.id, guildId: interaction.guildId, channelId: interaction.channelId });
        await interaction.editReply(text);
        return;
      }
      case 'alertes': {
        const toChannel = interaction.options.getString('destination', true) === 'salon';
        if (toChannel && !interaction.appPermissions?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])) {
          await interaction.reply({ content: 'Je n’ai pas le droit d’écrire dans ce salon. Choisis un autre salon, ou donne-moi les permissions « Voir le salon » et « Envoyer des messages ».', ...ephemeral });
          return;
        }
        const changed = await relay.setDestination(interaction.user.id, {
          deliverTo: toChannel ? 'channel' : 'dm',
          guildId: interaction.guildId,
          channelId: interaction.channelId,
        });
        let content;
        if (!changed) content = 'Tu n’es pas encore relié : tape d’abord `/kyara lier`.';
        else if (toChannel) content = `📍 C’est noté : tes alertes arriveront dans <#${interaction.channelId}>, avec une mention.`;
        else {
          // On vérifie tout de suite que les MP passent.
          const dmOk = await interaction.user.send('📬 C’est ici que je t’enverrai tes alertes Kyara.').then(() => true, () => false);
          content = dmOk
            ? '📬 C’est noté : tes alertes arriveront en message privé (je viens de t’en envoyer un pour vérifier).'
            : '⚠️ C’est noté, mais je n’arrive pas à t’écrire en MP. Ouvre-les : clic droit sur le serveur → **Paramètres de confidentialité** → active **Messages privés**. En attendant, je te préviendrai dans ce salon.';
        }
        await interaction.reply({ content, ...ephemeral });
        return;
      }
      case 'delier': {
        const removed = await relay.unlink(interaction.user.id);
        await interaction.reply({
          content: removed ? '🔕 C’est fait, tu ne recevras plus d’alertes Kyara.' : 'Tu n’étais pas relié.',
          ...ephemeral,
        });
        return;
      }
      case 'statut':
        await interaction.reply({ content: relay.status(interaction.user.id), ...ephemeral });
        return;
      default:
        return;
    }
  } catch (err) {
    log('Erreur sur /kyara :', err);
    const content = `❌ ${err.message}`;
    if (interaction.deferred || interaction.replied) await interaction.editReply(content).catch(() => {});
    else await interaction.reply({ content, ...ephemeral }).catch(() => {});
  }
});

function shutdown(signal) {
  log(`${signal} reçu, arrêt du bot`);
  push.stop();
  client.destroy().finally(() => process.exit(0));
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (err) => log('Erreur non gérée :', err));

try {
  await client.login(token);
} catch (err) {
  console.error(err.code === 'TokenInvalid'
    ? '❌ Discord refuse le jeton : vérifie DISCORD_TOKEN dans le fichier .env (onglet « Bot » du portail développeur, bouton « Reset Token »).'
    : `❌ Connexion à Discord impossible : ${err.message}`);
  process.exitCode = 1;
  await client.destroy(); // le programme s'arrête de lui-même une fois tout fermé
}
