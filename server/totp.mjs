import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function totpSecret() {
  const bytes = randomBytes(20);
  let secret = '';
  for (let i = 0; i < 160; i += 5) {
    const byte = i >> 3;
    const bits = (bytes[byte] << 8) | (bytes[byte + 1] ?? 0);
    secret += alphabet[(bits >> (11 - (i % 8))) & 31];
  }
  return secret;
}

export function totpStep(secret, code, time, lastStep) {
  if (!/^[A-Z2-7]{32}$/.test(secret) || !/^\d{6}$/.test(code)) return null;
  const key = Buffer.alloc(20);
  for (let i = 0; i < secret.length; i++) {
    const value = alphabet.indexOf(secret[i]);
    const bit = i * 5;
    const byte = bit >> 3;
    const offset = bit % 8;
    key[byte] |= (value << 3) >> offset;
    if (offset > 3) key[byte + 1] |= value << (11 - offset);
  }
  const current = Math.floor(time / 30_000);
  const counter = Buffer.alloc(8);
  const supplied = Buffer.from(code);
  let accepted = null;
  for (const step of [current - 1, current, current + 1]) {
    if (step < 0) continue;
    counter.writeBigUInt64BE(BigInt(step));
    const hash = createHmac('sha1', key).update(counter).digest();
    const expected = (hash.readUInt32BE(hash.at(-1) & 15) & 0x7fffffff) % 1_000_000;
    if (timingSafeEqual(supplied, Buffer.from(String(expected).padStart(6, '0'))) && step > lastStep) accepted = step;
  }
  return accepted;
}

export function sealSecret(key, secret, context) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from(context));
  const sealed = Buffer.concat([nonce, cipher.update(secret), cipher.final(), cipher.getAuthTag()]);
  return sealed.toString('base64url');
}

export function openSecret(key, sealed, context) {
  const bytes = Buffer.from(sealed, 'base64url');
  const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  cipher.setAAD(Buffer.from(context));
  cipher.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]).toString();
}
