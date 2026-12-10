// Envoi d'un message pour une liaison : en MP ou dans son salon, selon son choix,
// avec repli sur l'autre moyen si le premier est impossible.
import { deliversByDm, DM_BLOCKED_HINT } from './messages.js';

// Erreurs Discord qui ne passeront pas en réessayant : MP fermés, salon ou utilisateur inconnu, pas les droits.
const PERMANENT_CODES = new Set([50007, 10003, 10013, 50001, 50013]);
const isPermanent = (err) => PERMANENT_CODES.has(err?.code);

/**
 * @param {object} deps
 * @param {(id: string) => Promise<object>} deps.getUser     utilisateur Discord (avec .send)
 * @param {(id: string) => Promise<object>} deps.getChannel  salon Discord (avec .isSendable et .send)
 * @param {(...args: any[]) => void} [deps.log]
 * @returns {(sub: object, content: string) => Promise<boolean>}  true si le message est parti
 */
export function createDeliver({ getUser, getChannel, log = console.log, attempts = 3, retryDelayMs = 15_000 }) {
  // Chaque fonction renvoie false si c'est définitivement impossible, et lève une erreur si ça peut passer plus tard.
  async function toDm(userId, content) {
    try {
      const user = await getUser(userId);
      await user.send({ content });
      return true;
    } catch (err) {
      if (isPermanent(err)) return false;
      throw err;
    }
  }

  async function toChannel(sub, content) {
    try {
      const channel = await getChannel(sub.channelId);
      if (!channel?.isSendable?.()) return false;
      await channel.send({ content, allowedMentions: { users: [sub.userId] } });
      return true;
    } catch (err) {
      if (isPermanent(err)) return false;
      throw err;
    }
  }

  async function route(sub, content) {
    if (deliversByDm(sub)) {
      if (await toDm(sub.userId, content)) return true;
      log(`MP impossible pour ${sub.userId}, message posté dans son salon`);
      return toChannel(sub, `<@${sub.userId}> ${DM_BLOCKED_HINT}\n${content}`);
    }
    if (await toChannel(sub, content)) return true;
    log(`Salon ${sub.channelId} inaccessible, message envoyé en MP à ${sub.userId}`);
    return toDm(sub.userId, content);
  }

  return async function deliver(sub, content) {
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        const sent = await route(sub, content);
        if (!sent) log(`Impossible de prévenir ${sub.userId} : ni MP ni salon disponibles`);
        return sent;
      } catch (err) {
        log(`Envoi à ${sub.userId} échoué (essai ${attempt}/${attempts}) : ${err.message}`);
        if (attempt < attempts) await new Promise((r) => setTimeout(r, retryDelayMs));
      }
    }
    return false;
  };
}
