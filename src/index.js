// Point d'entrée : bot Discord + réception des notifications Kyara.
import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client, Events, GatewayIntentBits, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { AutopushClient, DEFAULT_PUSH_SERVER } from './autopush.js';
import { nightConfirmRow, parseButtonId } from './buttons.js';
import { kyaraCommand } from './commands.js';
import { createDeliver } from './deliver.js';
import { NIGHT_ENABLED, NIGHT_WARNING } from './messages.js';
import { Relay } from './relay.js';
import { Store } from './store.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const log = (...args) => console.log(new Date().toISOString(), ...args);
const NIGHT_CHECK_MS = 30_000; // fréquence de vérification des rappels de nuit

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
  setInterval(() => relay.checkNightReminders().catch((err) => log('Erreur sur les rappels de nuit :', err)), NIGHT_CHECK_MS);
});

client.on(Events.GuildCreate, (guild) => {
  log(`Ajouté au serveur « ${guild.name} »`);
  registerCommands(guild);
});

const ephemeral = { flags: MessageFlags.Ephemeral };

/** Boutons « J'ai ouvert mes boosters » (sous les alertes) et confirmation du rappel de nuit. */
async function handleButton(interaction) {
  const button = parseButtonId(interaction.customId);
  if (!button) return;
  try {
    if (button.userId !== interaction.user.id) {
      await interaction.reply({ content: 'Ce bouton est pour quelqu’un d’autre. Pour toi, tape `/kyara ouverts`.', ...ephemeral });
      return;
    }
    if (button.action === 'ouverts') {
      await interaction.reply({ content: await relay.markOpened(interaction.user.id), ...ephemeral });
    } else if (button.action === 'nuit') {
      const enabled = await relay.setNight(interaction.user.id, true);
      await interaction.update({ content: enabled ? NIGHT_ENABLED : 'Tu n’es plus relié : tape d’abord `/kyara lier`.', components: [] });
    }
  } catch (err) {
    log('Erreur sur un bouton :', err);
    await interaction.reply({ content: `❌ ${err.message}`, ...ephemeral }).catch(() => {});
  }
}

client.on(Events.InteractionCreate, async (interaction) => {
  if (interaction.isButton()) return handleButton(interaction);
  if (!interaction.isChatInputCommand() || interaction.commandName !== 'kyara') return;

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
      case 'nuit': {
        if (!relay.isLinked(interaction.user.id)) {
          await interaction.reply({ content: 'Tu n’es pas encore relié : tape d’abord `/kyara lier`.', ...ephemeral });
          return;
        }
        if (interaction.options.getString('etat', true) === 'on') {
          // L'avertissement d'abord : le rappel ne s'active qu'avec le bouton de confirmation.
          await interaction.reply({ content: NIGHT_WARNING, components: [nightConfirmRow(interaction.user.id)], ...ephemeral });
        } else {
          await relay.setNight(interaction.user.id, false);
          await interaction.reply({ content: '☀️ Rappel de nuit désactivé : la nuit, tu n’auras plus d’alerte (comme avec Kyara seul).', ...ephemeral });
        }
        return;
      }
      case 'ouverts':
        await interaction.reply({ content: await relay.markOpened(interaction.user.id), ...ephemeral });
        return;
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
