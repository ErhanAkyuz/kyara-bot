// État du bot, gardé dans un fichier JSON :
//  - uaid : identité du bot auprès du service de notifications
//  - subs : une liaison par personne, indexée par channelID (abonnement de notifications)
//           { userId, guildId, channelId, endpoint, keys: { publicKey, privateKey, auth }, linkedAt }
// Le fichier contient des clés privées : il est écrit lisible par son propriétaire seulement.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

export class Store {
  #file;
  #state;
  #saving = Promise.resolve();

  constructor(file, state) {
    this.#file = file;
    this.#state = state;
  }

  static async load(file) {
    let state = { uaid: null, subs: {} };
    try {
      state = { ...state, ...JSON.parse(await readFile(file, 'utf8')) };
    } catch (err) {
      if (err.code !== 'ENOENT') throw new Error(`Impossible de lire ${file} : ${err.message}`);
    }
    return new Store(file, state);
  }

  get uaid() { return this.#state.uaid; }
  set uaid(value) { this.#state.uaid = value; }

  get(channelID) { return this.#state.subs[channelID] ?? null; }
  set(channelID, sub) { this.#state.subs[channelID] = sub; }
  delete(channelID) { delete this.#state.subs[channelID]; }

  /** @returns {Array<[string, object]>} */
  all() { return Object.entries(this.#state.subs); }

  findByUser(userId) {
    const found = this.all().find(([, sub]) => sub.userId === userId);
    return found ? { channelID: found[0], sub: found[1] } : null;
  }

  /** Écrit le fichier (écriture atomique, une à la fois). */
  save() {
    this.#saving = this.#saving.catch(() => {}).then(async () => {
      await mkdir(path.dirname(this.#file), { recursive: true });
      const tmp = `${this.#file}.tmp`;
      await writeFile(tmp, JSON.stringify(this.#state, null, 2), { mode: 0o600 });
      await rename(tmp, this.#file);
    });
    return this.#saving;
  }
}
