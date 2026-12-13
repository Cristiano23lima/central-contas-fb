import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { getUserEmail, ConfigError, _resetCertsCache } from '../src/auth.js';

const TEAM = 'meutime.cloudflareaccess.com';
const AUD = 'aud-tag-123';
const env = { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD };

const b64url = (bytes) =>
  Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const enc = (obj) => b64url(new TextEncoder().encode(JSON.stringify(obj)));

let keyPair;
let otherPair;
let realFetch;
let certFetches;
let publishedKid;

async function newPair() {
  return crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify']
  );
}

async function sign(payload, { kid = 'k1', alg = 'RS256', key = keyPair.privateKey } = {}) {
  const head = enc({ alg, kid, typ: 'JWT' });
  const body = enc(payload);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${b64url(new Uint8Array(sig))}`;
}

function claims(over = {}) {
  const now = Math.floor(Date.now() / 1000);
  return { aud: [AUD], email: 'Admin@SuaEmpresa.com.br', iss: `https://${TEAM}`, iat: now, nbf: now, exp: now + 600, ...over };
}

const req = (token, { host = 'contas.suaempresa.com.br', cookie = false } = {}) =>
  new Request(`https://${host}/api/me`, {
    headers: token ? (cookie ? { Cookie: `outro=1; CF_Authorization=${token}` } : { 'Cf-Access-Jwt-Assertion': token }) : {}
  });

beforeEach(async () => {
  keyPair ??= await newPair();
  otherPair ??= await newPair();
  _resetCertsCache();
  certFetches = 0;
  publishedKid = 'k1';
  realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    assert.equal(String(url), `https://${TEAM}/cdn-cgi/access/certs`);
    certFetches++;
    const jwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
    return new Response(JSON.stringify({ keys: [{ ...jwk, kid: publishedKid }] }), { headers: { 'Content-Type': 'application/json' } });
  };
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

test('aceita um token válido e devolve o e-mail em minúsculas', async () => {
  assert.equal(await getUserEmail(req(await sign(claims())), env), 'admin@suaempresa.com.br');
});

test('aceita o token vindo do cookie CF_Authorization', async () => {
  assert.equal(await getUserEmail(req(await sign(claims()), { cookie: true }), env), 'admin@suaempresa.com.br');
});

test('aceita aud como texto simples e domínio do time com https:// e barra no fim', async () => {
  const e = { ...env, ACCESS_TEAM_DOMAIN: `https://${TEAM}/` };
  assert.equal(await getUserEmail(req(await sign(claims({ aud: AUD }))), e), 'admin@suaempresa.com.br');
});

test('recusa pedido sem token', async () => {
  assert.equal(await getUserEmail(req(''), env), null);
});

test('recusa aud de outra aplicação', async () => {
  assert.equal(await getUserEmail(req(await sign(claims({ aud: ['outra-app'] }))), env), null);
});

test('recusa emissor diferente', async () => {
  assert.equal(await getUserEmail(req(await sign(claims({ iss: 'https://outrotime.cloudflareaccess.com' }))), env), null);
});

test('recusa token vencido ou sem exp', async () => {
  const now = Math.floor(Date.now() / 1000);
  assert.equal(await getUserEmail(req(await sign(claims({ exp: now - 5 }))), env), null);
  assert.equal(await getUserEmail(req(await sign(claims({ exp: undefined }))), env), null);
});

test('recusa token que só vale no futuro', async () => {
  const now = Math.floor(Date.now() / 1000);
  assert.equal(await getUserEmail(req(await sign(claims({ nbf: now + 3600 }))), env), null);
});

test('recusa token com o conteúdo alterado depois de assinado', async () => {
  const [h, , s] = (await sign(claims())).split('.');
  const forged = `${h}.${enc(claims({ email: 'intruso@fora.com' }))}.${s}`;
  assert.equal(await getUserEmail(req(forged), env), null);
});

test('recusa token assinado por outra chave', async () => {
  assert.equal(await getUserEmail(req(await sign(claims(), { key: otherPair.privateKey })), env), null);
});

test('recusa alg diferente de RS256 (ex.: none)', async () => {
  const token = `${enc({ alg: 'none', kid: 'k1' })}.${enc(claims())}.`;
  assert.equal(await getUserEmail(req(token), env), null);
  assert.equal(await getUserEmail(req(await sign(claims(), { alg: 'HS256' })), env), null);
});

test('recusa token sem e-mail (token de serviço)', async () => {
  assert.equal(await getUserEmail(req(await sign(claims({ email: undefined }))), env), null);
});

test('recusa lixo no lugar do token', async () => {
  assert.equal(await getUserEmail(req('abc'), env), null);
  assert.equal(await getUserEmail(req('a.b.c'), env), null);
});

test('ADMIN_EMAILS limita quem entra', async () => {
  const token = await sign(claims());
  assert.equal(await getUserEmail(req(token), { ...env, ADMIN_EMAILS: 'outra@suaempresa.com.br' }), null);
  assert.equal(
    await getUserEmail(req(token), { ...env, ADMIN_EMAILS: ' outra@suaempresa.com.br , ADMIN@suaempresa.com.br ' }),
    'admin@suaempresa.com.br'
  );
});

test('guarda as chaves em cache e busca de novo quando aparece um kid novo', async () => {
  await getUserEmail(req(await sign(claims())), env);
  await getUserEmail(req(await sign(claims())), env);
  assert.equal(certFetches, 1);
  publishedKid = 'k2';
  assert.equal(await getUserEmail(req(await sign(claims(), { kid: 'k2' })), env), 'admin@suaempresa.com.br');
  assert.equal(certFetches, 2);
});

test('sem ACCESS_TEAM_DOMAIN ou ACCESS_AUD dá erro de configuração', async () => {
  await assert.rejects(getUserEmail(req(''), { ACCESS_AUD: AUD }), ConfigError);
  await assert.rejects(getUserEmail(req(''), { ACCESS_TEAM_DOMAIN: TEAM }), ConfigError);
});

test('login simulado só funciona em localhost', async () => {
  const dev = { DEV_BYPASS_EMAIL: 'Dev@SuaEmpresa.com.br' };
  assert.equal(await getUserEmail(req('', { host: 'localhost:8787' }), dev), 'dev@suaempresa.com.br');
  assert.equal(await getUserEmail(req('', { host: '127.0.0.1:8787' }), dev), 'dev@suaempresa.com.br');
  // Fora de localhost o bypass é ignorado: sem Access configurado vira erro de configuração...
  await assert.rejects(getUserEmail(req('', { host: 'contas.suaempresa.com.br' }), dev), ConfigError);
  // ...e com Access configurado exige um token de verdade.
  assert.equal(await getUserEmail(req('', { host: 'contas.suaempresa.com.br' }), { ...env, ...dev }), null);
  assert.equal(await getUserEmail(req('', { host: 'localhost.evil.com' }), { ...env, ...dev }), null);
});
