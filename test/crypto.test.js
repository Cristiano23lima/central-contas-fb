import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { encryptSecret, decryptSecret } from '../src/crypto.js';

const env = { ENCRYPTION_KEY: randomBytes(32).toString('base64') };

test('cifra e decifra de volta, com acentos e símbolos', async () => {
  const plain = 'Senh@ forte · ção 123 🙂';
  const stored = await encryptSecret(env, plain, 'fb_pass');
  assert.match(stored, /^v1:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/);
  assert.ok(!stored.includes(plain));
  assert.equal(await decryptSecret(env, stored, 'fb_pass'), plain);
});

test('a mesma senha cifrada duas vezes dá resultados diferentes (IV aleatório)', async () => {
  const a = await encryptSecret(env, 'igual', 'fb_pass');
  const b = await encryptSecret(env, 'igual', 'fb_pass');
  assert.notEqual(a, b);
});

test('senha de um campo não decifra em outro campo', async () => {
  const stored = await encryptSecret(env, 'x', 'fb_pass');
  await assert.rejects(decryptSecret(env, stored, 'mail_pass'));
});

test('outra chave não decifra', async () => {
  const stored = await encryptSecret(env, 'x', 'fb_pass');
  await assert.rejects(decryptSecret({ ENCRYPTION_KEY: randomBytes(32).toString('base64') }, stored, 'fb_pass'));
});

test('texto cifrado alterado é recusado', async () => {
  const stored = await encryptSecret(env, 'segredo', 'fb_pass');
  const [v, iv, ct] = stored.split(':');
  const bytes = Buffer.from(ct, 'base64');
  bytes[0] ^= 1;
  await assert.rejects(decryptSecret(env, `${v}:${iv}:${bytes.toString('base64')}`, 'fb_pass'));
});

test('erros claros quando a chave falta ou é inválida', async () => {
  await assert.rejects(encryptSecret({}, 'x', 'fb_pass'), /ENCRYPTION_KEY não configurada/);
  await assert.rejects(encryptSecret({ ENCRYPTION_KEY: randomBytes(16).toString('base64') }, 'x', 'fb_pass'), /32 bytes/);
  await assert.rejects(encryptSecret({ ENCRYPTION_KEY: '%%%' }, 'x', 'fb_pass'), /inválida/);
  await assert.rejects(decryptSecret(env, 'v0:abc', 'fb_pass'), /Formato/);
});
