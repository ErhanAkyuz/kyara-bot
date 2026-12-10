// Clés d'abonnement et déchiffrement des notifications Web Push
// (RFC 8291 « Message Encryption for Web Push » + RFC 8188, codage aes128gcm).
import crypto from 'node:crypto';

const CURVE = 'prime256v1';
const TAG_LENGTH = 16;
const HEADER_MIN = 21; // sel (16) + taille d'enregistrement (4) + longueur de keyid (1)

/**
 * Crée les clés d'un nouvel abonnement, comme le fait un navigateur.
 * publicKey correspond à « p256dh » et auth à « auth » dans l'abonnement.
 * Tout est encodé en base64url.
 */
export function createSubscriptionKeys() {
  const ecdh = crypto.createECDH(CURVE);
  ecdh.generateKeys();
  return {
    publicKey: ecdh.getPublicKey().toString('base64url'),
    privateKey: ecdh.getPrivateKey().toString('base64url'),
    auth: crypto.randomBytes(16).toString('base64url'),
  };
}

const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();

/**
 * Déchiffre le corps d'une notification Web Push (aes128gcm).
 * @param {Buffer} body  le message chiffré, en-tête compris
 * @param {{publicKey: string, privateKey: string, auth: string}} keys  clés de l'abonnement
 * @returns {Buffer} le contenu en clair
 */
export function decryptPush(body, keys) {
  if (!Buffer.isBuffer(body) || body.length < HEADER_MIN) {
    throw new Error('Message chiffré trop court');
  }

  const salt = body.subarray(0, 16);
  const recordSize = body.readUInt32BE(16);
  const keyIdLength = body[20];
  if (body.length < HEADER_MIN + keyIdLength + TAG_LENGTH) {
    throw new Error('Message chiffré trop court');
  }
  const senderPublicKey = body.subarray(21, 21 + keyIdLength);
  const ciphertext = body.subarray(21 + keyIdLength);

  if (recordSize <= TAG_LENGTH + 1) throw new Error(`Taille d'enregistrement invalide : ${recordSize}`);
  if (senderPublicKey.length !== 65) throw new Error('Clé publique de l’expéditeur absente ou invalide');

  const uaPublic = Buffer.from(keys.publicKey, 'base64url');
  const authSecret = Buffer.from(keys.auth, 'base64url');
  const ecdh = crypto.createECDH(CURVE);
  ecdh.setPrivateKey(Buffer.from(keys.privateKey, 'base64url'));
  const sharedSecret = ecdh.computeSecret(senderPublicKey);

  // RFC 8291 §3.4 : IKM dérivé du secret ECDH et du secret d'authentification.
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0', 'latin1'), uaPublic, senderPublicKey]);
  const ikm = hmac(hmac(authSecret, sharedSecret), Buffer.concat([keyInfo, Buffer.from([1])]));

  // RFC 8188 §2.2 : clé de contenu et nonce.
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01', 'latin1')).subarray(0, 16);
  const baseNonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01', 'latin1')).subarray(0, 12);

  const parts = [];
  const recordCount = Math.ceil(ciphertext.length / recordSize);
  for (let i = 0; i < recordCount; i++) {
    const record = ciphertext.subarray(i * recordSize, (i + 1) * recordSize);
    if (record.length <= TAG_LENGTH) throw new Error('Enregistrement chiffré tronqué');

    // Nonce = nonce de base XOR numéro d'enregistrement (sur les derniers octets, gros-boutiste).
    const nonce = Buffer.from(baseNonce);
    nonce.writeUInt32BE((nonce.readUInt32BE(8) ^ i) >>> 0, 8);

    const decipher = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
    decipher.setAuthTag(record.subarray(record.length - TAG_LENGTH));
    const plain = Buffer.concat([decipher.update(record.subarray(0, record.length - TAG_LENGTH)), decipher.final()]);

    // Retire le remplissage : zéros, puis un délimiteur (2 = dernier enregistrement, 1 = les autres).
    let end = plain.length - 1;
    while (end >= 0 && plain[end] === 0) end--;
    const isLast = i === recordCount - 1;
    if (end < 0 || plain[end] !== (isLast ? 2 : 1)) throw new Error('Remplissage invalide');
    parts.push(plain.subarray(0, end));
  }
  return Buffer.concat(parts);
}
