// Cœur du bot, indépendant de Discord : lier / délier des personnes et transformer
// les notifications Kyara reçues en messages à envoyer.
import { ACK } from './autopush.js';
import { createSubscriptionKeys, decryptPush } from './crypto.js';
import { alertFor, deliversByDm, linkInstructions } from './messages.js';

const subscriptionOf = (sub) => ({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.publicKey, auth: sub.keys.auth } });
const unix = (iso) => Math.floor(new Date(iso).getTime() / 1000);

export class Relay {
  /**
   * @param {object} deps
   * @param {import('./store.js').Store} deps.store
   * @param {{register: Function, unregister: Function, ack: Function}} deps.push
   * @param {(sub: object, text: string) => Promise<void>} deps.deliver  envoie un message pour cette liaison
   * @param {(...args: any[]) => void} [deps.log]
   */
  constructor({ store, push, deliver, log = console.log }) {
    this.store = store;
    this.push = push;
    this.deliver = deliver;
    this.log = log;
  }

  /** Connexion (re)établie au service de notifications. */
  async handleReady({ uaid, changed }) {
    this.store.uaid = uaid;
    if (changed) {
      // Le service a oublié nos abonnements : on les recrée (nouvelle adresse),
      // et chacun doit recoller sa ligne de console pour que Kyara connaisse la nouvelle adresse.
      this.log('Le service de notifications a réinitialisé l’identité du bot : recréation des abonnements');
      for (const [channelID, sub] of this.store.all()) {
        try {
          const { endpoint } = await this.push.register(channelID);
          sub.endpoint = endpoint;
          sub.needsRelink = true;
          const prefix = deliversByDm(sub) ? '' : `<@${sub.userId}> `;
          await this.deliver(sub, `${prefix}⚠️ Ma liaison avec Kyara a été réinitialisée. Tape \`/kyara lier\` et recolle la nouvelle ligne pour continuer à recevoir tes alertes.`);
        } catch (err) {
          this.log(`Impossible de recréer l’abonnement de ${sub.userId} : ${err.message}`);
        }
      }
    }
    await this.store.save();
  }

  /**
   * /kyara lier : crée (ou reprend) l'abonnement de la personne et renvoie les instructions.
   * Une nouvelle liaison reçoit ses alertes en MP ; le salon de la commande sert de secours.
   */
  async link({ userId, guildId, channelId }) {
    const found = this.store.findByUser(userId);
    if (found) {
      Object.assign(found.sub, { guildId, channelId });
      delete found.sub.needsRelink;
      await this.store.save();
      return linkInstructions(subscriptionOf(found.sub), { deliverTo: deliversByDm(found.sub) ? 'dm' : 'channel' });
    }

    const keys = createSubscriptionKeys();
    const { channelID, endpoint } = await this.push.register();
    const sub = { userId, guildId, channelId, deliverTo: 'dm', endpoint, keys, linkedAt: new Date().toISOString() };
    this.store.set(channelID, sub);
    await this.store.save();
    this.log(`Nouvelle liaison pour ${userId}`);
    return linkInstructions(subscriptionOf(sub), { deliverTo: 'dm' });
  }

  /**
   * /kyara alertes : choisit où arrivent les alertes ('dm' ou 'channel').
   * Le salon de la commande devient le salon des alertes (ou le secours en mode MP).
   * Renvoie false si la personne n'est pas reliée.
   */
  async setDestination(userId, { deliverTo, guildId, channelId }) {
    const found = this.store.findByUser(userId);
    if (!found) return false;
    Object.assign(found.sub, { deliverTo, guildId, channelId });
    await this.store.save();
    this.log(`Alertes de ${userId} : ${deliverTo === 'dm' ? 'en MP' : `dans le salon ${channelId}`}`);
    return true;
  }

  /** /kyara delier : supprime l'abonnement. Renvoie false si la personne n'était pas reliée. */
  async unlink(userId) {
    const found = this.store.findByUser(userId);
    if (!found) return false;
    try {
      await this.push.unregister(found.channelID);
    } catch (err) {
      this.log(`Désabonnement de ${userId} non confirmé : ${err.message}`);
    }
    this.store.delete(found.channelID);
    await this.store.save();
    this.log(`Liaison supprimée pour ${userId}`);
    return true;
  }

  /** /kyara statut */
  status(userId) {
    const found = this.store.findByUser(userId);
    if (!found) return 'Tu n’es pas relié. Tape `/kyara lier` dans le salon où tu veux être pingé.';
    const { sub } = found;
    if (sub.needsRelink) return '⚠️ Ta liaison doit être refaite : tape `/kyara lier` et recolle la nouvelle ligne.';
    const last = sub.lastAlertAt ? `Dernière alerte : <t:${unix(sub.lastAlertAt)}:R>.` : 'Pas encore d’alerte « boosters pleins ».';
    const where = deliversByDm(sub) ? 'en MP' : `dans <#${sub.channelId}>`;
    return `✅ Relié depuis <t:${unix(sub.linkedAt)}:R>. Je te préviens ${where} quand tes boosters sont pleins (sauf la nuit, 23 h – 9 h). ${last}\nPour changer : \`/kyara alertes\`.`;
  }

  /** Une notification arrive du service : on la déchiffre et on prévient la bonne personne. */
  async handleNotification({ channelID, version, data }) {
    const sub = this.store.get(channelID);
    if (!sub) {
      this.push.ack(channelID, version, ACK.OTHER_ERROR);
      this.log(`Notification pour un abonnement inconnu (${channelID}), ignorée`);
      return;
    }

    let payload;
    try {
      payload = JSON.parse(decryptPush(data, sub.keys).toString('utf8'));
    } catch (err) {
      this.push.ack(channelID, version, ACK.DECRYPT_FAILED);
      this.log(`Notification illisible pour ${sub.userId} : ${err.message}`);
      return;
    }
    this.push.ack(channelID, version, ACK.OK);

    const text = alertFor(payload, sub.userId, { mention: !deliversByDm(sub) });
    if (!text) return;
    this.log(`Notification « ${payload.kind} » pour ${sub.userId}`);
    await this.deliver(sub, text);
    if (payload.kind === 'boosters') {
      sub.lastAlertAt = new Date().toISOString();
      await this.store.save();
    }
  }
}
