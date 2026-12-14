import { encryptSecret, decryptSecret } from './crypto.js';

const DOLPHIN_API = 'https://dolphin-anty-api.com';

export class DolphinError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function dolphinCall(token, method, path, body) {
  const url = `${DOLPHIN_API}${path}`;
  const init = {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json'
    }
  };
  if (body !== undefined) init.body = JSON.stringify(body);

  let res;
  try {
    res = await fetch(url, init);
  } catch (e) {
    throw new DolphinError(`Não consegui conectar ao Dolphin Anty: ${e.message}`);
  }

  let data;
  try {
    data = await res.json();
  } catch {
    throw new DolphinError(`Resposta inesperada do Dolphin (HTTP ${res.status})`);
  }

  if (!res.ok) {
    const raw = data && (data.message || data.error);
    const msg = typeof raw === 'string' ? raw : JSON.stringify(raw) || `HTTP ${res.status}`;
    throw new DolphinError(`Dolphin Anty: ${msg}`, res.status);
  }
  return data;
}

export function buildTags(account) {
  const tags = [];
  if (account.code) tags.push(account.code);
  if (account.name) tags.push(account.name);
  if (account.status) tags.push(account.status);
  if (account.bm) tags.push(account.bm);
  if (account.owner) tags.push(account.owner);
  if (account.supplier) tags.push(account.supplier);
  return tags;
}

export function buildProxy(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;

  // type://user:pass@host:port
  const urlMatch = s.match(/^(https?|socks[45]?):\/\/(?:([^:]+):([^@]+)@)?([^:/?#]+):(\d+)/i);
  if (urlMatch) {
    return {
      type: urlMatch[1].toLowerCase().replace('socks4', 'socks4').replace('socks5', 'socks5'),
      host: urlMatch[4],
      port: urlMatch[5],
      ...(urlMatch[2] ? { login: urlMatch[2], password: urlMatch[3] } : {})
    };
  }

  // host:port:user:pass
  const parts = s.split(':');
  if (parts.length === 4 && /^\d+$/.test(parts[1])) {
    return { type: 'http', host: parts[0], port: parts[1], login: parts[2], password: parts[3] };
  }

  // host:port
  if (parts.length === 2 && /^\d+$/.test(parts[1])) {
    return { type: 'http', host: parts[0], port: parts[1] };
  }

  return null;
}

async function getDolphinToken(env) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'dolphin_token_enc'").first();
  if (!row || !row.value) return null;
  return decryptSecret(env, row.value, 'dolphin_token');
}

async function isDolphinEnabled(env) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'dolphin_auto_create'").first();
  return !row || row.value !== '0';
}

const CHROME_VERSION = 131;

export async function generateFingerprint(token) {
  const params = new URLSearchParams({
    platform: 'windows',
    browser_type: 'anty',
    browser_version: String(CHROME_VERSION)
  });
  const data = await dolphinCall(token, 'GET', `/fingerprints/fingerprint?${params}`, undefined);
  return data.data || data;
}

async function generateUseragent(token) {
  const params = new URLSearchParams({
    platform: 'windows',
    browser_version: String(CHROME_VERSION)
  });
  const data = await dolphinCall(token, 'GET', `/fingerprints/useragent?${params}`, undefined);
  return data.data || data;
}

export async function createDolphinProfile(env, account) {
  const token = await getDolphinToken(env);
  if (!token) return null;
  if (!(await isDolphinEnabled(env))) return null;

  const [fingerprint, useragent] = await Promise.all([
    generateFingerprint(token),
    generateUseragent(token)
  ]);

  const profileName = [account.code, account.name].filter(Boolean).join(' · ');
  const tags = buildTags(account);
  const proxy = buildProxy(account.proxy);

  const uaValue = typeof useragent === 'string' ? useragent : useragent.value || String(useragent);

  const body = {
    name: profileName,
    platform: 'windows',
    browserType: 'anty',
    browser_version: CHROME_VERSION,
    platformVersion: '10.0.0',
    useragent: { mode: 'manual', value: uaValue },
    webrtc: { mode: 'altered', ipAddress: '' },
    canvas: { mode: 'real' },
    webgl: { mode: 'real' },
    webglInfo: { mode: 'manual', vendor: '', renderer: '' },
    webgpu: { mode: 'manual' },
    clientRect: { mode: 'auto' },
    timezone: { mode: 'auto', value: '' },
    locale: { mode: 'auto', value: '' },
    geolocation: { mode: 'auto' },
    cpu: { mode: 'manual', value: 8 },
    memory: { mode: 'manual', value: 8 },
    screen: { mode: 'manual', resolution: '1920x1080' },
    audio: { mode: 'real' },
    ports: { mode: 'protect', blacklist: '3389,5900,5800,7070,6568,5938' },
    macAddress: { mode: 'off', value: null },
    deviceName: { mode: 'auto', value: '', valueNew: '' },
    doNotTrack: false,
    tags,
    ...(proxy ? { proxy } : {}),
    fingerprint
  };

  const data = await dolphinCall(token, 'POST', '/browser_profiles', body);
  return data.browserProfileId || (data.data && data.data.id) || null;
}

export async function updateDolphinProfile(env, account) {
  if (!account.dolphin_profile_id) return;

  const token = await getDolphinToken(env);
  if (!token) return;

  const profileName = [account.code, account.name].filter(Boolean).join(' · ');
  const tags = buildTags(account);
  const proxy = buildProxy(account.proxy);

  const body = {
    name: profileName,
    tags,
    ...(proxy ? { proxy } : {})
  };

  await dolphinCall(token, 'PATCH', `/browser_profiles/${account.dolphin_profile_id}`, body);
}

export async function testDolphinConnection(env) {
  const token = await getDolphinToken(env);
  if (!token) throw new DolphinError('Token do Dolphin não configurado.');
  const data = await dolphinCall(token, 'GET', '/browser_profiles/list-cursor?limit=1', undefined);
  return { ok: true, total: data.data ? data.data.length : 0 };
}

export async function saveDolphinToken(env, rawToken) {
  const token = rawToken.trim();
  if (token.length < 10) throw new DolphinError('Cole o token completo do Dolphin.');

  // testa antes de salvar
  await dolphinCall(token, 'GET', '/browser_profiles/list-cursor?limit=1', undefined);

  const enc = await encryptSecret(env, token, 'dolphin_token');
  await env.DB.prepare(
    "INSERT INTO settings (key, value, updated_at) VALUES ('dolphin_token_enc', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"
  ).bind(enc, Date.now()).run();
  return { saved: true };
}

export async function removeDolphinToken(env) {
  await env.DB.prepare("DELETE FROM settings WHERE key IN ('dolphin_token_enc', 'dolphin_auto_create')").run();
  return { removed: true };
}

export async function dolphinConfigured(env) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'dolphin_token_enc'").first();
  return !!(row && row.value);
}
