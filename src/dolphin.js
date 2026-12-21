import { encryptSecret, decryptSecret } from './crypto.js';
import { STATUS } from '../public/statuses.js';

const DOLPHIN_API = 'https://dolphin-anty-api.com';
const STATUS_PATH = '/browser_profiles/statuses';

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
  if (path.startsWith(STATUS_PATH)) init.signal = AbortSignal.timeout(10000);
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
    throw new DolphinError(`Resposta inesperada do Dolphin (HTTP ${res.status})`, res.ok ? 502 : res.status);
  }

  if (!res.ok) {
    if (body && 'proxy' in body) throw new DolphinError('Falha ao sincronizar o perfil. Confira o proxy e o acesso ao Dolphin.',res.status);
    const raw = data && (data.message || data.error);
    const msg = typeof raw === 'string' ? raw : JSON.stringify(raw) || `HTTP ${res.status}`;
    throw new DolphinError(`Dolphin Anty: ${msg}`, res.status);
  }
  return data;
}

const ttLabels = ['Sem usuário', 'Com usuário'];
function tikTokLabel(account) {
  return JSON.parse(account.tt_data).handle ? ttLabels[1] : ttLabels[0];
}

function profileName(account) {
  const parts = [account.code, account.name];
  if (account.platform === 'tiktok') parts.splice(1, 0, 'TikTok', tikTokLabel(account));
  return parts.filter(Boolean).join(' · ');
}

export function buildTags(account) {
  if (account.platform === 'tiktok') return ['TikTok', tikTokLabel(account)];
  const tags = [];
  if (account.code) tags.push(account.code);
  if (account.name) tags.push(account.name);
  if (account.bm) tags.push(account.bm);
  if (account.owner) tags.push(account.owner);
  if (account.supplier) tags.push(account.supplier);
  return tags;
}

export function buildProxy(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  // Aceita URL e o formato host:porta[:usuário:senha]. Nunca ignore um sufixo inválido.
  const scheme = s.match(/^(https?|socks[45]?):(?:\/\/)?/i);
  const type = scheme ? scheme[1].toLowerCase() : 'http';
  const rest = scheme ? s.slice(scheme[0].length) : s;
  const parts = rest.match(/^(?<host>[^:/?#@\s]+):(?<port>\d+)(?::(?<login>[^:\s]+):(?<password>.+)|\/?)$/)
    ?? rest.match(/^(?<login>[^:@\s]+):(?<password>[^@\s]+)@(?<host>[^:/?#@\s]+):(?<port>\d+)\/?$/);
  if (!parts) return null;
  const {host,port,login,password} = parts.groups;
  const number = Number(port);
  if (number < 1 || number > 65535) return null;
  return { type,host,port:number,...(login ? { login,password } : {}) };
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

function statusName(name) {
  return String(name ?? '').trim().replace(/\s+/g, ' ').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
}

function dolphinId(value) {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+$/.test(value))) {
    throw new DolphinError('ID inválido no Dolphin.');
  }
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) throw new DolphinError('ID inválido no Dolphin.');
  return n;
}

async function findStatus(token, label) {
  const target = statusName(label);
  for (let page = 1; page <= 20; page++) {
    const list = await dolphinCall(token, 'GET', `${STATUS_PATH}?limit=50&page=${page}`);
    if (list?.success === false || !Array.isArray(list?.data) || (list.current_page && Number(list.current_page) !== page)) {
      throw new DolphinError('Não foi possível consultar os status do Dolphin.');
    }
    const match = list.data.find(s => Number(s.deleted ?? 0) === 0 && statusName(s.name) === target);
    if (match) return dolphinId(match.id);
    if (!(page < Number(list.last_page) || list.next_page_url)) return null;
  }
  // Se a consulta ficou incompleta, não arrisque criar uma duplicata.
  throw new DolphinError('A lista de status do Dolphin está incompleta.');
}

async function resolveStatusId(token, key) {
  const status = STATUS.find(s => s.key === key);
  if (!status) throw new DolphinError('Status desconhecido.');
  const { label: name, color } = status;
  const existing = await findStatus(token, name);
  if (existing) return existing;

  let created;
  try {
    created = await dolphinCall(token, 'POST', STATUS_PATH, { name, color });
  } catch (e) {
    // Outro operador pode ter criado o mesmo status entre a leitura e o POST.
    if (e.status !== 409 && e.status !== 422) throw e;
    const concurrent = await findStatus(token, name);
    if (concurrent) return concurrent;
    throw e;
  }
  if (created?.success === false) throw new DolphinError('O Dolphin recusou a criação do status.');
  return dolphinId(created?.data?.id ?? created?.id ?? await findStatus(token, name));
}

function statusWarning(key, error) {
  const label = STATUS.find(s => s.key === key)?.label ?? key;
  console.error('dolphin:status', key, error.status || error.name);
  const hint = error.status === 401 || error.status === 403
    ? 'Confira o token e as permissões no Dolphin.'
    : 'Use “Sincronizar status no Dolphin” no perfil.';
  return `Status “${label}” pendente no Dolphin. ${hint}`;
}

// O endpoint de status aceita um ou vários IDs e não regrava tags ou dados do perfil.
export async function syncDolphinStatus(env, key, profileIds) {
  if (!profileIds.length) return {};
  try {
    const ids = [...new Set(profileIds.map(dolphinId))];
    const token = await getDolphinToken(env);
    if (!token) throw new DolphinError('Dolphin desconectado.', 401);
    const id = await resolveStatusId(token, key);
    const result = await dolphinCall(token, 'PUT', `${STATUS_PATH}/bulk`, { ids, status: { id } });
    if (result?.success !== true) throw new DolphinError('O Dolphin não confirmou a mudança de status.');
    return {};
  } catch (e) {
    return { dolphin_error: statusWarning(key, e) };
  }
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

export async function createDolphinProfile(env, account, { manual = false } = {}) {
  const token = await getDolphinToken(env);
  if (!token) return null;
  if (!manual && !(await isDolphinEnabled(env))) return null;

  const [fingerprint, useragent] = await Promise.all([
    generateFingerprint(token),
    generateUseragent(token)
  ]);

  const tags = buildTags(account);
  const proxy = buildProxy(account.proxy_enc ? await decryptSecret(env,account.proxy_enc,'proxy') : account.proxy);

  const uaValue = typeof useragent === 'string' ? useragent : useragent.value || String(useragent);

  const body = {
    name: profileName(account),
    mainWebsite: account.platform,
    platform: 'windows',
    browserType: 'anty',
    browser_version: CHROME_VERSION,
    platformVersion: '10.0.0',
    useragent: { mode: 'manual', value: uaValue },
    doNotTrack: false,
    args: ['--disable-gpu', '--disable-software-rasterizer'],
    tags,
    ...(proxy ? { proxy } : {}),
    fingerprint
  };

  // Falta de permissão para gerenciar status não deve impedir o vínculo do perfil.
  let warning;
  try {
    body.statusId = await resolveStatusId(token, account.status);
  } catch (e) {
    warning = statusWarning(account.status, e);
  }
  const data = await dolphinCall(token, 'POST', '/browser_profiles', body);
  const id = data.browserProfileId || data.data?.id;
  if (!id || data.success === false) throw new DolphinError('O Dolphin não confirmou a criação do perfil. Confira a lista de perfis antes de tentar novamente.');
  return { dolphin_profile_id: id, dolphin_error: warning };
}

// Leia as etiquetas antes do PATCH para manter as que o operador adicionou no Dolphin.
async function tikTokLabels(token, account) {
  const path = `/browser_profiles/${encodeURIComponent(account.dolphin_profile_id)}`;
  const result = await dolphinCall(token, 'GET', path);
  const current = result.data ?? result;
  const existing = current.tags ?? [];
  if (result.success === false || !Array.isArray(existing)) throw new DolphinError('Não foi possível consultar as etiquetas do Dolphin.');
  const tags = new Set(buildTags(account));
  for (const tag of existing) {
    const name = typeof tag === 'string' ? tag : tag?.name;
    if (!name) throw new DolphinError('O Dolphin retornou uma etiqueta desconhecida.');
    if (!ttLabels.includes(name)) tags.add(name);
  }
  return [...tags];
}

export async function updateDolphinProfile(env, account, { identificationOnly = false, updateDetails = true, updateProxy = false } = {}) {
  if (!account.dolphin_profile_id) return;

  const token = await getDolphinToken(env);
  if (!token) {
    if (identificationOnly || updateProxy || account.platform === 'tiktok') throw new DolphinError('Conecte o Dolphin em Integrações para atualizar o perfil.');
    return;
  }
  const body = {};
  if (updateDetails) {
    body.mainWebsite = account.platform;
    if (account.platform === 'tiktok') {
      body.name = profileName(account);
      body.tags = await tikTokLabels(token,account);
    } else if (!identificationOnly) {
      body.name = profileName(account);
      body.tags = buildTags(account);
      body.args = ['--disable-gpu', '--disable-software-rasterizer'];
    }
  }
  // Uma edição de cadastro ou de etiquetas nunca deve limpar o proxy no Dolphin.
  if (updateProxy) {
    const proxy = buildProxy(account.proxy_enc ? await decryptSecret(env,account.proxy_enc,'proxy') : account.proxy);
    if (proxy) proxy.name = proxy.name || `${proxy.host}:${proxy.port}`;
    body.proxy = proxy;
  }

  const saved = await dolphinCall(token, 'PATCH', `/browser_profiles/${encodeURIComponent(account.dolphin_profile_id)}`, body);
  if (saved.success === false) throw new DolphinError('O Dolphin não confirmou a atualização do perfil.');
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
