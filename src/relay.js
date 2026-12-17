// Cœur du bot, indépendant de Discord : lier / délier des personnes et transformer
// les notifications Kyara reçues en messages à envoyer.
import { ACK } from './autopush.js';
import { createSubscriptionKeys, decryptPush } from './crypto.js';
import { alertFor, deliversByDm, linkInstructions, nightAlertFor } from './messages.js';
import { FULL_REFILL_MS, inNightWindow } from './night.js';

/**
 * Chaque matin vers 9 h, Kyara envoie plusieurs fois « boosters pleins » à la même personne
 * en moins d'une minute. Un nouveau stock plein demande au moins 10 min (1 booster toutes les
 * 10 min) : une alerte arrivée moins de 5 min après la précédente est un doublon.
 */
export const DUPLICATE_WINDOW_MS = 5 * 60 * 1000;

const subscriptionOf = (sub) => ({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.publicKey, auth: sub.keys.auth } });
const unix = (iso) => Math.floor(new Date(iso).getTime() / 1000);

export class Relay {
  /**
   * @param {object} deps
   * @param {import('./store.js').Store} deps.store
   * @param {{register: Function, unregister: Function, ack: Function}} deps.push
   * @param {(sub: object, text: string) => Promise<void>} deps.deliver  envoie un message pour cette liaison
   * @param {(...args: any[]) => void} [deps.log]
   * @param {() => number} [deps.now]  horloge (remplacée dans les tests)
   */
  constructor({ store, push, deliver, log = console.log, now = Date.now }) {
    this.store = store;
    this.push = push;
    this.deliver = deliver;
    this.log = log;
    this.now = now;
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

  isLinked(userId) {
    return Boolean(this.store.findByUser(userId));
  }

  /** /kyara nuit : active ou coupe le rappel de nuit. Renvoie false si la personne n'est pas reliée. */
  async setNight(userId, enabled) {
    const found = this.store.findByUser(userId);
    if (!found) return false;
    if (enabled) found.sub.night = { ...found.sub.night, enabled: true };
    else delete found.sub.night;
    await this.store.save();
    this.log(`Rappel de nuit ${enabled ? 'activé' : 'désactivé'} pour ${userId}`);
    return true;
  }

  /**
   * Bouton « J'ai ouvert mes boosters » ou /kyara ouverts : le stock sera plein dans 100 min.
   * Si ça tombe la nuit, le bot préviendra lui-même. Renvoie la réponse à afficher.
   */
  async markOpened(userId) {
    const found = this.store.findByUser(userId);
    if (!found) return 'Tu n’es pas relié. Tape d’abord `/kyara lier`.';
    const { sub } = found;
    if (!sub.night?.enabled) return 'Le rappel de nuit n’est pas activé. Tape `/kyara nuit etat:Activer` si tu le veux.';

    const fullAt = this.now() + FULL_REFILL_MS;
    const when = `<t:${Math.floor(fullAt / 1000)}:t>`;
    if (inNightWindow(fullAt)) {
      sub.night.fullAt = new Date(fullAt).toISOString();
      await this.store.save();
      this.log(`Rappel de nuit prévu pour ${userId} à ${sub.night.fullAt}`);
      return `🌙 Noté ! Ton stock sera plein vers ${when}. Kyara ne prévient pas la nuit, donc je te préviendrai.`;
    }
    delete sub.night.fullAt;
    await this.store.save();
    return `✅ Noté ! Ton stock sera plein vers ${when} : Kyara te préviendra lui-même.`;
  }

  /** Appelé toutes les 30 s : envoie les rappels de nuit arrivés à échéance. */
  async checkNightReminders() {
    const now = this.now();
    const due = this.store.all().filter(([, sub]) => sub.night?.fullAt && Date.parse(sub.night.fullAt) <= now);
    if (!due.length) return;
    // Retirés avant l'envoi : un seul rappel, même si la vérification suivante tombe pendant l'envoi.
    for (const [, sub] of due) delete sub.night.fullAt;
    await this.store.save();

    for (const [, sub] of due) {
      if (!inNightWindow(now)) {
        this.log(`Rappel de nuit de ${sub.userId} abandonné : il fait jour, Kyara reprend la main`);
        continue;
      }
      if (!this.#claimBoostersAlert(sub, now)) {
        this.log(`Rappel de nuit de ${sub.userId} ignoré : Kyara vient de le prévenir`);
        continue;
      }
      this.log(`Rappel de nuit pour ${sub.userId}`);
      await this.deliver(sub, nightAlertFor(sub.userId, { mention: !deliversByDm(sub) }), { openedButton: true });
    }
    await this.store.save();
  }

  /**
   * Note l'alerte « boosters pleins » de cette personne, sauf si elle en a déjà eu une
   * il y a moins de DUPLICATE_WINDOW_MS (renvoie alors false : c'est un doublon).
   */
  #claimBoostersAlert(sub, now) {
    if (sub.lastAlertAt && now - Date.parse(sub.lastAlertAt) < DUPLICATE_WINDOW_MS) return false;
    sub.lastAlertAt = new Date(now).toISOString();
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
    let night;
    if (!sub.night?.enabled) night = 'La nuit (23 h – 9 h), Kyara ne prévient pas : `/kyara nuit` pour un rappel du bot.';
    else if (sub.night.fullAt) night = `🌙 Rappel de nuit activé : prochain rappel vers <t:${unix(sub.night.fullAt)}:t>.`;
    else night = '🌙 Rappel de nuit activé : appuie sur « J’ai ouvert mes boosters » après les avoir ouverts.';
    return `✅ Relié depuis <t:${unix(sub.linkedAt)}:R>. Je te préviens ${where} quand tes boosters sont pleins. ${last}\n${night}\nPour changer : \`/kyara alertes\`.`;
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

    const boosters = payload.kind === 'boosters';
    // Marqué avant l'envoi : les doublons arrivent pendant que le premier message part.
    if (boosters && !this.#claimBoostersAlert(sub, this.now())) {
      this.log(`Alerte « boosters » en double pour ${sub.userId} (${payload.count ?? '?'} boosters), ignorée`);
      return;
    }

    this.log(`Notification « ${payload.kind} » pour ${sub.userId}`);
    await this.deliver(sub, text, { openedButton: boosters && Boolean(sub.night?.enabled) });
    if (payload.kind === 'boosters') await this.store.save();
  }
}
