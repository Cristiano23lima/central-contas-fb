import { decryptSecret, proxyIndexKey } from './crypto.js';
import { buildProxy } from './dolphin.js';

export class ProxyError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Protocolo e credenciais podem mudar sem mudar o endereço do proxy.
function endpoint(raw) {
  const proxy = buildProxy(raw);
  if (!proxy || proxy.host.includes('\\')) return null;
  try {
    const host = new URL('http://' + proxy.host).hostname.toLowerCase().replace(/\.$/, '');
    return host ? host + ':' + proxy.port : null;
  } catch {
    return null;
  }
}

async function legacyKey(env, row) {
  let raw = row.proxy;
  if (row.proxy_enc) {
    try {
      raw = await decryptSecret(env, row.proxy_enc, 'proxy');
    } catch {
      throw new ProxyError(503, 'Não foi possível conferir o proxy da conta ' + (row.code || '#' + row.id) + '.');
    }
  }
  const address = endpoint(raw);
  return address && proxyIndexKey(env, address);
}

export async function checkProxy(env, raw, exceptId = 0) {
  const address = typeof raw === 'string' && raw.length <= 500 && endpoint(raw);
  if (!address) throw new ProxyError(400, 'Proxy inválido. Confira o endereço, a porta e as credenciais.');
  const key = await proxyIndexKey(env, address);
  await requireAvailableProxy(env, key, exceptId);
  return key;
}

export async function requireAvailableProxy(env, key, exceptId = 0) {
  // Inclui cadastros anteriores à migração, mesmo antes da primeira execução do cron.
  const { results } = await env.DB.prepare(
    "SELECT id,code,proxy_key,proxy_enc,proxy FROM accounts WHERE id<>? AND (proxy_key=? OR " +
    "(proxy_key IS NULL AND (proxy_enc IS NOT NULL OR NULLIF(proxy,'') IS NOT NULL))) ORDER BY id"
  ).bind(exceptId, key).all();
  for (const row of results) {
    if (row.proxy_key || await legacyKey(env, row) === key) {
      throw new ProxyError(409, 'Proxy já sendo utilizado pela conta ' + (row.code || '#' + row.id) + '.');
    }
  }
}

export async function indexLegacyProxies(env) {
  const { results } = await env.DB.prepare(
    'SELECT id,code,proxy_enc FROM accounts WHERE proxy_enc IS NOT NULL AND proxy_key IS NULL ORDER BY id LIMIT 20'
  ).all();
  const writes = [];
  for (const row of results) {
    const key = await legacyKey(env, row);
    if (!key) continue;
    // Duplicatas antigas continuam protegidas pela consulta acima, sem alterar os vínculos.
    writes.push(env.DB.prepare(
      'UPDATE OR IGNORE accounts SET proxy_key=? WHERE id=? AND proxy_key IS NULL AND proxy_enc=?'
    ).bind(key,row.id,row.proxy_enc));
  }
  if (writes.length) await env.DB.batch(writes);
}
