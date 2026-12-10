// Client minimal du service de notifications de Mozilla (protocole « autopush »),
// celui que Firefox utilise pour recevoir les notifications Web Push des sites.
// Une connexion (identifiée par un « uaid ») porte plusieurs abonnements (« channelID »).
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import WebSocket from 'ws';

export const DEFAULT_PUSH_SERVER = 'wss://push.services.mozilla.com/';

const KEEPALIVE_EVERY_MS = 4 * 60 * 1000; // Firefox en envoie toutes les 30 min ; on reste prudent avec les box.
const KEEPALIVE_TIMEOUT_MS = 30 * 1000;
const REQUEST_TIMEOUT_MS = 20 * 1000;
const RECONNECT_MIN_MS = 2 * 1000;
const RECONNECT_MAX_MS = 5 * 60 * 1000;

/** Codes d'acquittement du protocole. */
export const ACK = { OK: 100, DECRYPT_FAILED: 101, OTHER_ERROR: 102 };

/**
 * Événements :
 *  - 'ready' ({ uaid, changed })  connexion prête ; changed = le serveur a créé une nouvelle identité
 *                                 (les anciens abonnements n'existent plus et doivent être recréés)
 *  - 'notification' ({ channelID, version, data, headers })  data est un Buffer (ou null)
 *  - 'disconnected' ({ code, reason })
 *  - 'log' (message)
 */
export class AutopushClient extends EventEmitter {
  #url;
  #uaid;
  #ws = null;
  #ready = false;
  #stopped = false;
  #pending = new Map(); // `${type}:${channelID}` -> { resolve, reject, timer }
  #keepaliveTimer = null;
  #keepaliveDeadline = null;
  #reconnectDelay = RECONNECT_MIN_MS;
  #reconnectTimer = null;

  constructor({ url = DEFAULT_PUSH_SERVER, uaid = null } = {}) {
    super();
    this.#url = url;
    this.#uaid = uaid;
  }

  get uaid() { return this.#uaid; }
  get ready() { return this.#ready; }

  start() {
    this.#stopped = false;
    this.#connect();
  }

  stop() {
    this.#stopped = true;
    clearTimeout(this.#reconnectTimer);
    this.#teardown();
    this.#ws?.close();
  }

  /** Crée un abonnement. Renvoie l'adresse (endpoint) à donner au site. */
  async register(channelID = crypto.randomUUID()) {
    const reply = await this.#request('register', channelID, { messageType: 'register', channelID });
    if (reply.status !== 200 || !reply.pushEndpoint) {
      throw new Error(`Le service de notifications a refusé l'abonnement (statut ${reply.status})`);
    }
    return { channelID, endpoint: reply.pushEndpoint };
  }

  /** Supprime un abonnement : le site recevra une erreur et arrêtera d'envoyer. */
  async unregister(channelID) {
    const reply = await this.#request('unregister', channelID, { messageType: 'unregister', channelID, code: 200 });
    if (reply.status !== 200) throw new Error(`Désabonnement refusé (statut ${reply.status})`);
  }

  ack(channelID, version, code = ACK.OK) {
    this.#send({ messageType: 'ack', updates: [{ channelID, version, code }] });
  }

  #connect() {
    if (this.#stopped) return;
    const ws = new WebSocket(this.#url);
    this.#ws = ws;

    ws.on('open', () => {
      const hello = { messageType: 'hello', use_webpush: true, broadcasts: {} };
      if (this.#uaid) hello.uaid = this.#uaid;
      ws.send(JSON.stringify(hello));
    });

    ws.on('message', (raw) => {
      this.#armKeepalive(); // tout message prouve que la connexion vit
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      this.#handle(msg);
    });

    ws.on('close', (code, reason) => {
      if (this.#ws !== ws) return;
      this.#teardown();
      this.emit('disconnected', { code, reason: reason?.toString() });
      this.#scheduleReconnect();
    });

    ws.on('error', (err) => {
      this.emit('log', `Erreur de connexion au service de notifications : ${err.message}`);
      // 'close' suit toujours 'error' : la reconnexion est gérée là-bas.
    });
  }

  #handle(msg) {
    switch (msg.messageType) {
      case 'hello': {
        if (msg.status !== 200) {
          this.emit('log', `Le service de notifications a refusé la connexion (statut ${msg.status})`);
          this.#ws?.close();
          return;
        }
        const changed = Boolean(this.#uaid) && msg.uaid !== this.#uaid;
        this.#uaid = msg.uaid;
        this.#ready = true;
        this.#reconnectDelay = RECONNECT_MIN_MS;
        this.#armKeepalive();
        this.emit('ready', { uaid: msg.uaid, changed });
        return;
      }
      case 'register':
      case 'unregister': {
        const key = `${msg.messageType}:${msg.channelID}`;
        const pending = this.#pending.get(key);
        if (!pending) return;
        clearTimeout(pending.timer);
        this.#pending.delete(key);
        pending.resolve(msg);
        return;
      }
      case 'notification': {
        const data = typeof msg.data === 'string' && msg.data.length ? Buffer.from(msg.data, 'base64url') : null;
        this.emit('notification', { channelID: msg.channelID, version: msg.version, data, headers: msg.headers ?? {} });
        return;
      }
      default:
        return; // « {} » (réponse au keepalive), « broadcast », etc.
    }
  }

  #request(type, channelID, message) {
    if (!this.#ready) return Promise.reject(new Error('Pas encore connecté au service de notifications, réessaie dans quelques secondes'));
    return new Promise((resolve, reject) => {
      const key = `${type}:${channelID}`;
      const timer = setTimeout(() => {
        this.#pending.delete(key);
        reject(new Error('Le service de notifications ne répond pas'));
      }, REQUEST_TIMEOUT_MS);
      this.#pending.set(key, { resolve, reject, timer });
      this.#send(message);
    });
  }

  #send(message) {
    if (this.#ws?.readyState === WebSocket.OPEN) this.#ws.send(JSON.stringify(message));
  }

  // Envoie « {} » régulièrement ; sans réponse, on considère la connexion morte et on reconnecte.
  #armKeepalive() {
    clearTimeout(this.#keepaliveTimer);
    clearTimeout(this.#keepaliveDeadline);
    this.#keepaliveTimer = setTimeout(() => {
      this.#ws?.send('{}');
      this.#keepaliveDeadline = setTimeout(() => {
        this.emit('log', 'Pas de réponse du service de notifications, reconnexion…');
        this.#ws?.terminate();
      }, KEEPALIVE_TIMEOUT_MS);
    }, KEEPALIVE_EVERY_MS);
  }

  #teardown() {
    this.#ready = false;
    clearTimeout(this.#keepaliveTimer);
    clearTimeout(this.#keepaliveDeadline);
    for (const { reject, timer } of this.#pending.values()) {
      clearTimeout(timer);
      reject(new Error('Connexion au service de notifications perdue'));
    }
    this.#pending.clear();
  }

  #scheduleReconnect() {
    if (this.#stopped) return;
    const delay = this.#reconnectDelay;
    this.#reconnectDelay = Math.min(this.#reconnectDelay * 2, RECONNECT_MAX_MS);
    this.emit('log', `Reconnexion au service de notifications dans ${Math.round(delay / 1000)} s`);
    this.#reconnectTimer = setTimeout(() => this.#connect(), delay);
  }
}
