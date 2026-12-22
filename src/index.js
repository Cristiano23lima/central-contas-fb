import { getUserEmail, ConfigError } from './auth.js';
import { encryptSecret, decryptSecret } from './crypto.js';
import { checkProxy, indexLegacyProxies, ProxyError, requireAvailableProxy } from './proxy.js';
import { STATUSES, supplierFromUrl } from './shared.js';
import {
  runSync,
  maybeDailySummary,
  loadSettings,
  settingStmt,
  graphMe,
  friendlyGraphError,
  telegramCall,
  chatsFromUpdates,
  sendTelegram,
  describeAd
} from './monitor.js';
import { initialTikTok, operations, monitorOperations, OpsError } from './operations.js';
import { handleWarmup, WarmupError, expireStalledSessions } from './warmup.js';
import {
  createDolphinProfile,
  updateDolphinProfile,
  syncDolphinStatus,
  saveDolphinToken,
  removeDolphinToken,
  testDolphinConnection,
  dolphinConfigured,
  DolphinError
} from './dolphin.js';

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Campo da API -> coluna com a senha criptografada
const SECRET_COLUMNS = { fb_pass: 'fb_pass_enc', mail_pass: 'mail_pass_enc', tt_ads_pass: 'tt_ads_pass_enc' };
const TIKTOK_ADS_FIELDS = ['tt_ads_login','tt_ads_pass','clear_tt_ads_pass'];

// O cadastro comum não pode alterar dados da Meta nem as conferências do TikTok.
const TIKTOK_PROFILE_FIELDS = new Set([
  ...TIKTOK_ADS_FIELDS,
  'platform','name','code','registration_country','language','phone','twofa','owner','notes','browser_profile','adspower_profile_id',
  'mail_provider','mail_address','mail_pass','clear_mail_pass','supplier_url','price_cents','proxy','clear_proxy'
]);

// Campos de texto aceitos, com o tamanho máximo de cada um
const TEXT_FIELDS = {
  code: 40,
  name: 200,
  fb_email: 200,
  tt_ads_login: 254,
  mail_provider: 40,
  mail_address: 200,
  phone: 40,
  supplier_url: 500,
  bm: 120,
  browser_profile: 200,
  adspower_profile_id: 40,
  registration_country: 60,
  owner: 120,
  page: 200,
  spend_limit: 60,
  notes: 5000,
  page_name: 200,
  page_category: 120,
  bm_name: 200,
  language: 5
};

const MAX_BODY_BYTES = 64 * 1024;
const MAX_BULK = 200;
const D1_PARAM_CHUNK = 90; // o D1 aceita até 100 parâmetros por consulta

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
    "connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
};

const ACCOUNT_COLUMNS = `
  a.id, a.code, a.name, a.status, a.platform, a.registration_country, a.tt_data, a.tt_version, a.fb_email, a.mail_provider, a.mail_address, a.phone, a.twofa,
  a.supplier_url, a.supplier, a.price_cents, a.bm, CASE WHEN a.proxy_enc IS NOT NULL OR NULLIF(a.proxy,'') IS NOT NULL THEN 'Configurado' END AS proxy, a.browser_profile, a.owner, a.page,
  a.ad_accounts, a.spend_limit, a.notes, a.warm_start, a.last_check, a.created_at, a.updated_at,
  a.dolphin_profile_id, a.adspower_profile_id, a.adspower_error,
  (a.adspower_synced IS (a.adspower_profile_id || ':' || a.status)) AS adspower_synced, a.page_name, a.page_category, a.bm_name, a.language,
  (a.fb_pass_enc IS NOT NULL) AS has_fb_pass,
  a.tt_ads_login, (a.tt_ads_pass_enc IS NOT NULL) AS has_tt_ads_pass,
  (a.mail_pass_enc IS NOT NULL) AS has_mail_pass,
  (SELECT MAX(h.at) FROM status_history h WHERE h.account_id = a.id AND h.to_status = 'bloqueada') AS blocked_at,
  (SELECT COUNT(*) FROM ad_accounts x WHERE x.account_id = a.id AND x.missing = 0) AS ad_linked,
  (SELECT COUNT(*) FROM ad_accounts x WHERE x.account_id = a.id AND (x.missing = 1 OR x.account_status NOT IN (1, 201))) AS ad_problems`;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...SECURITY_HEADERS
    }
  });
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function messagePage(status, title, text) {
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title></head>
<body style="margin:0;font-family:system-ui,sans-serif;background:#eef0f3;color:#14171f;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:24px">
<main style="max-width:480px;background:#fff;border:1px solid #e3e6eb;border-radius:12px;padding:28px">
<h1 style="margin:0 0 8px;font-size:22px">${escapeHtml(title)}</h1><p style="margin:0;color:#3a4250;line-height:1.5">${escapeHtml(text)}</p>
</main></body></html>`;
  return new Response(html, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY_HEADERS }
  });
}

function withSecurityHeaders(res) {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
  out.headers.set('Cache-Control', 'no-store');
  return out;
}

async function readJson(request) {
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > MAX_BODY_BYTES) throw new HttpError(413, 'Pedido grande demais');
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) throw new HttpError(413, 'Pedido grande demais');
  try {
    const body = JSON.parse(text || '{}');
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw new HttpError(400, 'JSON inválido');
  }
}

function isUniqueError(e) {
  return /UNIQUE/i.test(String(e && e.message));
}

// O índice único impede o mesmo perfil do AdsPower em duas contas.
function checkProfileConflict(e) {
  if (isUniqueError(e) && /adspower_profile_id/.test(String(e.message))) {
    throw new HttpError(409, 'Este perfil do AdsPower já está vinculado a outra conta.');
  }
}

function chunk(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

// Valida e limpa os campos enviados. partial=true para edição (só os campos enviados).
function cleanFields(body, partial) {
  const out = {};
  for (const [k, max] of Object.entries(TEXT_FIELDS)) {
    if (!(k in body)) continue;
    const v = body[k];
    if (v === null || v === undefined) {
      out[k] = null;
      continue;
    }
    if (typeof v !== 'string') throw new HttpError(400, `Campo "${k}" inválido`);
    const t = v.trim();
    if (t.length > max) throw new HttpError(400, `O campo "${k}" passou de ${max} caracteres`);
    out[k] = t || null;
  }
  if ('language' in out && !out.language) out.language = 'pt';
  // O agente abre o perfil pelo ID, não pelo número da lista do AdsPower.
  if (out.adspower_profile_id && !/^(?=.*[a-z])[a-z0-9]{4,40}$/i.test(out.adspower_profile_id)) {
    throw new HttpError(400, 'Informe o ID do perfil no AdsPower, com letras e números (ex.: k1a2b3c), não o número da lista.');
  }
  if ('twofa' in body) out.twofa = body.twofa ? 1 : 0;
  if ('ad_accounts' in body) {
    const n = Number(body.ad_accounts || 0);
    if (!Number.isInteger(n) || n < 0 || n > 1000) throw new HttpError(400, 'Número de contas de anúncio inválido');
    out.ad_accounts = n;
  }
  if ('price_cents' in body) {
    const v = body.price_cents;
    if (v === null || v === '') out.price_cents = null;
    else {
      const n = Number(v);
      if (!Number.isInteger(n) || n < 0 || n > 1e9) throw new HttpError(400, 'Valor pago inválido');
      out.price_cents = n;
    }
  }
  if ('supplier_url' in out) out.supplier = out.supplier_url ? supplierFromUrl(out.supplier_url) : null;
  if ('code' in out && out.code) out.code = out.code.toUpperCase();
  if ((!partial || 'name' in out) && !out.name) throw new HttpError(400, 'Informe o nome do perfil');
  return out;
}

export async function migrateProxySecrets(env) {
  if (!env.ENCRYPTION_KEY) return;
  const { results } = await env.DB.prepare("SELECT id,proxy FROM accounts WHERE proxy_enc IS NULL AND NULLIF(proxy,'') IS NOT NULL LIMIT 20").all();
  const statements = [];
  for (const row of results) {
    const encrypted = await encryptSecret(env,row.proxy,'proxy');
    if (await decryptSecret(env,encrypted,'proxy') !== row.proxy) throw new Error('Falha na verificação da cifra');
    statements.push(env.DB.prepare('UPDATE accounts SET proxy_enc=?,proxy=NULL WHERE id=? AND proxy_enc IS NULL AND proxy=?')
      .bind(encrypted,row.id,row.proxy));
  }
  if (statements.length) await env.DB.batch(statements);
  await indexLegacyProxies(env);
}

async function applySecrets(env, body, cols, accountId = 0) {
  if (body.clear_proxy === true) {
    if (body.proxy) throw new ProxyError(400,'Escolha entre substituir e remover o proxy.');
    cols.proxy = cols.proxy_enc = cols.proxy_key = null;
  } else if (body.proxy != null && body.proxy !== '') {
    cols.proxy_key = await checkProxy(env,body.proxy,accountId);
    cols.proxy_enc = await encryptSecret(env,body.proxy.trim(),'proxy');
    cols.proxy = null;
  }
  for (const [field, col] of Object.entries(SECRET_COLUMNS)) {
    if (body['clear_' + field] === true) {
      if (body[field]) throw new HttpError(400, 'Escolha entre substituir e remover a senha.');
      cols[col] = null;
      continue;
    }
    const v = body[field];
    if (v === undefined || v === null || v === '') continue;
    if (typeof v !== 'string' || v.length > 500) throw new HttpError(400, 'Senha inválida');
    cols[col] = await encryptSecret(env, v, field);
  }
}

function checkAdsPlatform(body, isTikTok) {
  if (!isTikTok && TIKTOK_ADS_FIELDS.some(k => Object.hasOwn(body, k))) {
    throw new HttpError(400, 'O acesso ao TikTok Ads só pode ser salvo em contas TikTok.');
  }
}

function parseId(s) {
  const id = Number(s);
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, 'Id inválido');
  return id;
}

async function listAccounts(env) {
  const { results } = await env.DB.prepare(`SELECT ${ACCOUNT_COLUMNS} FROM accounts a ORDER BY a.id DESC`).all();
  return json({ accounts: results });
}

async function getAccount(env, id, dolphinError) {
  const account = await env.DB.prepare(`SELECT ${ACCOUNT_COLUMNS} FROM accounts a WHERE a.id = ?`).bind(id).first();
  if (!account) throw new HttpError(404, 'Conta não encontrada');
  const [history, access, ads] = await env.DB.batch([
    env.DB.prepare(
      'SELECT from_status, to_status, reason, actor, at FROM status_history WHERE account_id = ? ORDER BY at DESC, id DESC'
    ).bind(id),
    env.DB.prepare(
      'SELECT action, field, actor, at FROM access_log WHERE account_id = ? ORDER BY at DESC, id DESC LIMIT 20'
    ).bind(id),
    env.DB.prepare(
      `SELECT id, name, account_status, disable_reason, currency, spend_today, amount_spent, status_changed_at, missing
       FROM ad_accounts WHERE account_id = ? ORDER BY missing, name`
    ).bind(id)
  ]);
  return json({ account, history: history.results, access: access.results, ad_accounts: ads.results.map(describeAd),
    ...(dolphinError ? { dolphin_error:dolphinError } : {}) });
}

async function createAccount(request, env, user) {
  const body = await readJson(request);
  const platform = body.platform ?? 'facebook';
  if (!['facebook','tiktok'].includes(platform)) throw new HttpError(400,'Plataforma inválida.');
  const tt = platform === 'tiktok';
  checkAdsPlatform(body, tt);
  if (tt && body.status && body.status !== 'config') throw new HttpError(409,'Inicie o TikTok em configuração.');
  const input = tt ? Object.fromEntries(Object.entries(body).filter(([key])=>TIKTOK_PROFILE_FIELDS.has(key))) : body;
  if (tt) input.registration_country ??= body.region ?? null;
  const fields = cleanFields(input, false);
  if (tt) {
    fields.tt_data = initialTikTok(body);
    fields.tt_version = crypto.randomUUID();
  }
  fields.platform = platform;
  const status = STATUSES.includes(body.status) ? body.status : 'config';
  if (!fields.mail_address && fields.fb_email) fields.mail_address = fields.fb_email;

  const now = Date.now();
  const cols = {
    ...fields,
    status,
    created_at: now,
    updated_at: now,
    last_check: now,
    warm_start: status === 'aquecendo' ? now : null
  };
  await applySecrets(env, input, cols);

  const keys = Object.keys(cols);
  let row;
  try {
    row = await env.DB.prepare(
      `INSERT INTO accounts (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')}) RETURNING id`
    )
      .bind(...keys.map((k) => cols[k]))
      .first();
  } catch (e) {
    if (cols.proxy_key && isUniqueError(e)) await requireAvailableProxy(env,cols.proxy_key);
    checkProfileConflict(e);
    if (isUniqueError(e)) throw new HttpError(409, 'Já existe uma conta com esse código ou usuário');
    throw e;
  }

  if (!cols.code) {
    try {
      await env.DB.prepare("UPDATE accounts SET code = printf('%s-%03d', ?, id) WHERE id = ?").bind(tt?'TT':'FB',row.id).run();
    } catch (e) {
      if (!isUniqueError(e)) throw e;
      await env.DB.prepare("UPDATE accounts SET code = ? || '-' || id || '-' || ? WHERE id = ?").bind(tt?'TT':'FB',now % 1000, row.id).run();
    }
  }
  await env.DB.prepare(
    'INSERT INTO status_history (account_id, from_status, to_status, reason, actor, at) VALUES (?, NULL, ?, ?, ?, ?)'
  )
    .bind(row.id, status, 'Cadastro inicial', user, now)
    .run();

  // Uma referência livre não é autorização para renomear um perfil ou criar uma cópia.
  if (tt && fields.browser_profile) return getAccount(env,row.id);
  // A conta já tem perfil no AdsPower. Não crie outro no Dolphin.
  if (fields.adspower_profile_id) return getAccount(env,row.id);

  // Cria perfil no Dolphin (best-effort: falha não impede o cadastro)
  let dolphinError = null;
  try {
    const freshAccount = await env.DB.prepare('SELECT * FROM accounts WHERE id = ?').bind(row.id).first();
    const profile = await createDolphinProfile(env, freshAccount);
    if (profile) {
      await env.DB.prepare('UPDATE accounts SET dolphin_profile_id = ? WHERE id = ?').bind(String(profile.dolphin_profile_id), row.id).run();
      dolphinError = profile.dolphin_error;
    }
  } catch (e) {
    dolphinError = e.message || 'Erro ao criar perfil no Dolphin';
    console.error('dolphin:create', e);
  }

  return getAccount(env,row.id,dolphinError);
}

async function updateAccount(request, env, id) {
  const body = await readJson(request);
  const current = await env.DB.prepare('SELECT platform, name, code, owner, bm, supplier, dolphin_profile_id, adspower_profile_id FROM accounts WHERE id=?').bind(id).first();
  if (!current) throw new HttpError(404,'Conta não encontrada.');
  if (body.platform && body.platform !== current.platform) throw new HttpError(409,'Plataforma fixa.');
  const tt = current.platform === 'tiktok';
  checkAdsPlatform(body, tt);
  if (tt && Object.keys(body).some(k=>!TIKTOK_PROFILE_FIELDS.has(k))) throw new HttpError(400,'Altere os dados de operação no painel TikTok.');
  const cols = cleanFields(body, true);
  if (tt && current.dolphin_profile_id && cols.browser_profile)
    throw new HttpError(409,'O perfil já está vinculado ao Dolphin.');
  await applySecrets(env, body, cols, id);
  const keys = Object.keys(cols);
  if (!keys.length && body.proxy === '') return getAccount(env,id);
  if (!keys.length) throw new HttpError(400, 'Nada para alterar');
  cols.updated_at = Date.now();
  keys.push('updated_at');
  let res;
  try {
    res = await env.DB.prepare(`UPDATE accounts SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`)
      .bind(...keys.map((k) => cols[k]), id)
      .run();
  } catch (e) {
    if (cols.proxy_key && isUniqueError(e)) await requireAvailableProxy(env,cols.proxy_key,id);
    checkProfileConflict(e);
    if (isUniqueError(e)) throw new HttpError(409, 'Já existe uma conta com esse código');
    throw e;
  }
  if (!res.meta.changes) throw new HttpError(404, 'Conta não encontrada');

  const metadata = tt ? ['name','code'] : ['name','code','owner','bm','supplier'];
  const updateDetails = metadata.some(k=>k in cols && cols[k]!==current[k]);
  const updateProxy = 'proxy_enc' in cols;
  // Uma conta migrada para o AdsPower não altera mais o perfil antigo do Dolphin.
  const adsPower = 'adspower_profile_id' in cols ? cols.adspower_profile_id : current.adspower_profile_id;
  if (!current.dolphin_profile_id || adsPower || (!updateDetails && !updateProxy)) return getAccount(env,id);
  // Sincroniza tags/proxy no Dolphin
  let dolphinError;
  try {
    const freshAccount = await env.DB.prepare('SELECT * FROM accounts WHERE id = ?').bind(id).first();
    if (freshAccount) await updateDolphinProfile(env, freshAccount, {updateProxy,updateDetails});
  } catch (e) {
    dolphinError = e.message || 'Erro ao atualizar perfil no Dolphin';
    console.error('dolphin:update', e);
  }

  return getAccount(env,id,dolphinError);
}

function validStatusBody(body) {
  const to = body.to;
  if (!STATUSES.includes(to)) throw new HttpError(400, 'Status inválido');
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : '';
  return { to, reason: reason || null };
}

// Muda o status de várias contas de uma vez, registrando o histórico de cada uma.
async function setStatus(env, ids, to, reason, user) {
  const now = Date.now();
  for (const part of chunk(ids, D1_PARAM_CHUNK)) {
    const tt = await env.DB.prepare(`SELECT id FROM accounts WHERE platform='tiktok' AND id IN (${part.map(()=>'?')}) LIMIT 1`).bind(...part).first();
    if (tt) throw new HttpError(409,'Use a verificação no detalhe do TikTok. Nenhum status alterado.');
  }
  let changed = 0;
  const profileIds = [];
  for (const part of chunk(ids, D1_PARAM_CHUNK)) {
    const marks = part.map(() => '?').join(', ');
    const [hist, updated] = await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO status_history (account_id, from_status, to_status, reason, actor, at)
         SELECT id, status, ?, ?, ?, ? FROM accounts WHERE id IN (${marks}) AND status <> ?`
      ).bind(to, reason, user, now, ...part, to),
      env.DB.prepare(
        `UPDATE accounts SET status = ?, updated_at = ?, last_check = ?,
           warm_start = CASE WHEN ? = 'aquecendo' THEN ? ELSE warm_start END
         WHERE id IN (${marks}) AND status <> ? RETURNING dolphin_profile_id, adspower_profile_id`
      ).bind(to, now, now, to, now, ...part, to)
    ]);
    changed += hist.meta.changes || 0;
    for (const row of updated.results) {
      if (row.dolphin_profile_id && !row.adspower_profile_id) profileIds.push(row.dolphin_profile_id);
    }
  }
  return { changed, ...await syncDolphinStatus(env, to, profileIds) };
}

async function changeStatus(request, env, user, id) {
  const { to, reason } = validStatusBody(await readJson(request));
  const exists = await env.DB.prepare('SELECT id FROM accounts WHERE id = ?').bind(id).first();
  if (!exists) throw new HttpError(404, 'Conta não encontrada');
  return json(await setStatus(env, [id], to, reason, user));
}

async function bulkStatus(request, env, user) {
  const body = await readJson(request);
  const { to, reason } = validStatusBody(body);
  if (!Array.isArray(body.ids) || !body.ids.length) throw new HttpError(400, 'Selecione ao menos uma conta');
  const ids = [...new Set(body.ids.map(parseId))];
  if (ids.length > MAX_BULK) throw new HttpError(400, `No máximo ${MAX_BULK} contas por vez`);
  return json(await setStatus(env, ids, to, reason || 'Alteração em massa', user));
}

async function markChecked(env, id) {
  const now = Date.now();
  const res = await env.DB.prepare('UPDATE accounts SET last_check = ?, updated_at = ? WHERE id = ?').bind(now, now, id).run();
  if (!res.meta.changes) throw new HttpError(404, 'Conta não encontrada');
  return json({ last_check: now });
}

async function readSecret(request, env, user, id) {
  const body = await readJson(request);
  if (typeof body.field !== 'string' || !Object.hasOwn(SECRET_COLUMNS, body.field)) throw new HttpError(400, 'Campo inválido');
  const col = SECRET_COLUMNS[body.field];
  if (body.action !== 'copy' && body.action !== 'reveal') throw new HttpError(400, 'Ação inválida');

  const row = await env.DB.prepare(`SELECT ${col} AS enc FROM accounts WHERE id = ?`).bind(id).first();
  if (!row) throw new HttpError(404, 'Conta não encontrada');
  if (!row.enc) throw new HttpError(404, 'Senha não cadastrada');

  let value;
  try {
    value = await decryptSecret(env, row.enc, body.field);
  } catch (e) {
    if (String(e.message).startsWith('ENCRYPTION_KEY')) throw e;
    throw new HttpError(500, 'Não consegui decifrar a senha. A ENCRYPTION_KEY foi trocada?');
  }
  await env.DB.prepare('INSERT INTO access_log (account_id, action, field, actor, at) VALUES (?, ?, ?, ?, ?)')
    .bind(id, body.action, body.field, user, Date.now())
    .run();
  return json({ value });
}

async function auditLog(env, url) {
  const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit')) || 100));
  const before = Number(url.searchParams.get('before')) || Number.MAX_SAFE_INTEGER;
  const { results } = await env.DB.prepare(
    `SELECT * FROM (
       SELECT 'status' AS kind, h.at, h.actor, h.account_id, a.code, a.name,
              h.from_status, h.to_status, h.reason, NULL AS action, NULL AS field
       FROM status_history h JOIN accounts a ON a.id = h.account_id WHERE h.at < ?1
       UNION ALL
       SELECT 'access' AS kind, l.at, l.actor, l.account_id, a.code, a.name,
              NULL, NULL, NULL, l.action, l.field
       FROM access_log l JOIN accounts a ON a.id = l.account_id WHERE l.at < ?1
       UNION ALL
       SELECT 'config' AS kind, g.at, g.actor, NULL, NULL, NULL,
              NULL, NULL, g.detail, g.action, NULL
       FROM config_log g WHERE g.at < ?1
     ) ORDER BY at DESC LIMIT ?2`
  )
    .bind(before, limit)
    .all();
  return json({ events: results, more: results.length === limit });
}

// ---------------------------------------------------------------- integrações

function logConfig(env, actor, action, detail) {
  return env.DB.prepare('INSERT INTO config_log (action, detail, actor, at) VALUES (?, ?, ?, ?)').bind(action, detail || null, actor, Date.now());
}

function cleanLabel(v) {
  const t = typeof v === 'string' ? v.trim() : '';
  if (!t) throw new HttpError(400, 'Dê um nome para identificar esta conexão (ex.: BM da agência).');
  if (t.length > 80) throw new HttpError(400, 'Nome grande demais (máximo 80 caracteres).');
  return t;
}

function cleanToken(v, what) {
  const t = typeof v === 'string' ? v.trim() : '';
  if (t.length < 20 || t.length > 1000 || /\s/.test(t)) throw new HttpError(400, `Cole o ${what} completo, sem espaços.`);
  return t;
}

async function dolphinState(env) {
  const configured = await dolphinConfigured(env);
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'dolphin_auto_create'").first();
  return { configured, auto_create: !row || row.value !== '0' };
}

async function saveDolphin(request, env, user) {
  const body = await readJson(request);
  const token = typeof body.token === 'string' ? body.token.trim() : '';
  if (token.length < 10) throw new HttpError(400, 'Cole o token completo do Dolphin.');
  await saveDolphinToken(env, token);
  await logConfig(env, user, 'Conectou o Dolphin Anty', '').run();
  return json({ saved: true });
}

async function removeDolphin(env, user) {
  await removeDolphinToken(env);
  await logConfig(env, user, 'Desconectou o Dolphin Anty', '').run();
  return json({ removed: true });
}

async function testDolphin(env) {
  const result = await testDolphinConnection(env);
  return json(result);
}

async function saveDolphinSettings(request, env, user) {
  const body = await readJson(request);
  const stmts = [];
  if ('auto_create' in body) {
    const on = !!body.auto_create;
    stmts.push(settingStmt(env, 'dolphin_auto_create', on ? '1' : '0', user));
    stmts.push(logConfig(env, user, `${on ? 'Ligou' : 'Desligou'}: Criar perfil no Dolphin automaticamente`, ''));
  }
  if (!stmts.length) throw new HttpError(400, 'Nada para alterar');
  await env.DB.batch(stmts);
  return json({ saved: true });
}

async function createDolphinForExisting(env, user, id) {
  const account = await env.DB.prepare('SELECT * FROM accounts WHERE id = ?').bind(id).first();
  if (!account) throw new HttpError(404, 'Conta não encontrada');
  if (account.dolphin_profile_id) throw new HttpError(409, 'Esta conta já tem perfil no Dolphin.');
  if (account.adspower_profile_id) throw new HttpError(409, 'Esta conta já usa um perfil do AdsPower.');
  if (account.platform === 'tiktok' && account.browser_profile)
    throw new HttpError(409,'Já existe uma referência manual. Remova-a antes de criar um novo perfil.');
  const profile = await createDolphinProfile(env, account, {manual:account.platform === 'tiktok'});
  if (!profile) throw new HttpError(400, account.platform === 'tiktok'
    ? 'Conecte o Dolphin em Integrações antes de criar um perfil.' : 'Dolphin não está configurado ou está desativado.');
  await env.DB.prepare('UPDATE accounts SET dolphin_profile_id = ? WHERE id = ?').bind(String(profile.dolphin_profile_id), id).run();
  return json(profile);
}

async function integrationsState(env) {
  const settings = await loadSettings(env);
  const [conns, ads, alerts] = await env.DB.batch([
    env.DB.prepare(
      `SELECT id, label, meta_user_name, created_by, created_at, last_sync_at, last_ok_at, last_error, ad_count
       FROM meta_connections ORDER BY id`
    ),
    env.DB.prepare(
      `SELECT x.id, x.connection_id, x.account_id, x.name, x.business_name, x.currency, x.account_status, x.disable_reason,
              x.amount_spent, x.spend_cap, x.balance, x.spend_today, x.last_seen_at, x.status_changed_at, x.missing,
              p.code AS perfil_code, p.name AS perfil_name, c.label AS connection_label
       FROM ad_accounts x
       LEFT JOIN accounts p ON p.id = x.account_id
       LEFT JOIN meta_connections c ON c.id = x.connection_id
       ORDER BY x.missing, x.name COLLATE NOCASE`
    ),
    env.DB.prepare('SELECT kind, ad_account_id, message, sent, error, at FROM alert_log ORDER BY at DESC, id DESC LIMIT 15')
  ]);
  let lastRun = null;
  try {
    lastRun = settings.last_run_info ? JSON.parse(settings.last_run_info) : null;
  } catch {
    lastRun = null;
  }
  const dolphin = await dolphinState(env);

  return json({
    telegram: {
      configured: !!settings.telegram_token_enc,
      bot: settings.telegram_bot_username || null,
      chat_id: settings.telegram_chat_id || null,
      chat_title: settings.telegram_chat_title || null
    },
    dolphin,
    settings: {
      alerts_enabled: settings.alerts_enabled === '1',
      auto_block: settings.auto_block === '1',
      daily_summary: settings.daily_summary === '1'
    },
    connections: conns.results,
    ad_accounts: ads.results.map(describeAd),
    alerts: alerts.results,
    last_run: settings.last_run_at ? { at: Number(settings.last_run_at), ...(lastRun || {}) } : null
  });
}

async function connectMeta(request, env, user) {
  const body = await readJson(request);
  const label = cleanLabel(body.label);
  const token = cleanToken(body.token, 'token da Meta');
  let me;
  try {
    me = await graphMe(env, token);
  } catch (e) {
    throw new HttpError(400, friendlyGraphError(e));
  }
  const enc = await encryptSecret(env, token, 'meta_token');
  const row = await env.DB.prepare(
    'INSERT INTO meta_connections (label, token_enc, meta_user_id, meta_user_name, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id'
  )
    .bind(label, enc, me.id ? String(me.id) : null, me.name || null, user, Date.now())
    .first();
  await logConfig(env, user, 'Conectou Business Manager', `${label} · ${me.name || me.id || ''}`).run();
  const summary = await runSync(env, { only: row.id });
  return json({ id: row.id, summary });
}

async function replaceMetaToken(request, env, user, id) {
  const body = await readJson(request);
  const token = cleanToken(body.token, 'token da Meta');
  const conn = await env.DB.prepare('SELECT id, label FROM meta_connections WHERE id = ?').bind(id).first();
  if (!conn) throw new HttpError(404, 'Conexão não encontrada');
  let me;
  try {
    me = await graphMe(env, token);
  } catch (e) {
    throw new HttpError(400, friendlyGraphError(e));
  }
  const enc = await encryptSecret(env, token, 'meta_token');
  await env.DB.batch([
    env.DB.prepare('UPDATE meta_connections SET token_enc = ?, meta_user_id = ?, meta_user_name = ?, last_error = NULL WHERE id = ?')
      .bind(enc, me.id ? String(me.id) : null, me.name || null, id),
    logConfig(env, user, 'Trocou token da Meta', conn.label)
  ]);
  const summary = await runSync(env, { only: id });
  return json({ id, summary });
}

async function removeMeta(env, user, id) {
  const conn = await env.DB.prepare('SELECT id, label FROM meta_connections WHERE id = ?').bind(id).first();
  if (!conn) throw new HttpError(404, 'Conexão não encontrada');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM ad_accounts WHERE connection_id = ?').bind(id),
    env.DB.prepare('DELETE FROM meta_connections WHERE id = ?').bind(id),
    logConfig(env, user, 'Removeu Business Manager', conn.label)
  ]);
  return json({ removed: true });
}

async function saveTelegramBot(request, env, user) {
  const body = await readJson(request);
  const token = cleanToken(body.bot_token, 'token do bot');
  if (!/^\d+:[A-Za-z0-9_-]+$/.test(token)) throw new HttpError(400, 'Esse não parece um token de bot do Telegram (formato 123456:ABC...).');
  let bot;
  try {
    bot = await telegramCall(env, token, 'getMe');
  } catch (e) {
    throw new HttpError(400, e.message);
  }
  const enc = await encryptSecret(env, token, 'telegram_token');
  await env.DB.batch([
    settingStmt(env, 'telegram_token_enc', enc, user),
    settingStmt(env, 'telegram_bot_username', bot.username || '', user),
    settingStmt(env, 'telegram_chat_id', null),
    settingStmt(env, 'telegram_chat_title', null),
    logConfig(env, user, 'Conectou bot do Telegram', bot.username ? `@${bot.username}` : '')
  ]);
  return json({ bot: bot.username || null });
}

async function telegramToken(env) {
  const settings = await loadSettings(env);
  if (!settings.telegram_token_enc) throw new HttpError(400, 'Salve o token do bot primeiro.');
  return { settings, token: await decryptSecret(env, settings.telegram_token_enc, 'telegram_token') };
}

async function findTelegramChats(env) {
  const { token } = await telegramToken(env);
  let updates;
  try {
    updates = await telegramCall(env, token, 'getUpdates', { allowed_updates: ['message', 'my_chat_member', 'channel_post'] });
  } catch (e) {
    throw new HttpError(400, e.message);
  }
  return json({ chats: chatsFromUpdates(updates) });
}

async function chooseTelegramChat(request, env, user) {
  const body = await readJson(request);
  const chatId = String(body.chat_id ?? '').trim();
  if (!/^-?\d{1,20}$/.test(chatId)) throw new HttpError(400, 'Grupo inválido');
  const title = typeof body.chat_title === 'string' ? body.chat_title.trim().slice(0, 120) : '';
  const { settings } = await telegramToken(env);
  try {
    await sendTelegram(env, { ...settings, telegram_chat_id: chatId }, '✅ <b>Central de Contas conectada.</b>\nOs alertas das contas de anúncio vão chegar aqui.');
  } catch (e) {
    throw new HttpError(400, e.message);
  }
  await env.DB.batch([
    settingStmt(env, 'telegram_chat_id', chatId, user),
    settingStmt(env, 'telegram_chat_title', title || chatId, user),
    logConfig(env, user, 'Escolheu grupo do Telegram', title || chatId)
  ]);
  return json({ chat_id: chatId });
}

async function testTelegram(env, user) {
  const settings = await loadSettings(env);
  if (!settings.telegram_token_enc || !settings.telegram_chat_id) throw new HttpError(400, 'Conecte o bot e escolha o grupo primeiro.');
  try {
    await sendTelegram(env, settings, `🔔 <b>Teste de alerta</b>\nEnviado por ${user} pelo painel.`);
  } catch (e) {
    throw new HttpError(400, e.message);
  }
  return json({ sent: true });
}

async function removeTelegram(env, user) {
  await env.DB.batch([
    settingStmt(env, 'telegram_token_enc', null),
    settingStmt(env, 'telegram_bot_username', null),
    settingStmt(env, 'telegram_chat_id', null),
    settingStmt(env, 'telegram_chat_title', null),
    logConfig(env, user, 'Desconectou o Telegram', '')
  ]);
  return json({ removed: true });
}

const SETTING_LABELS = {
  alerts_enabled: 'Alertas no Telegram',
  auto_block: 'Mover perfil para Bloqueada automaticamente',
  daily_summary: 'Resumo diário às 08:00'
};

async function saveIntegrationSettings(request, env, user) {
  const body = await readJson(request);
  const stmts = [];
  for (const key of Object.keys(SETTING_LABELS)) {
    if (!(key in body)) continue;
    const on = !!body[key];
    stmts.push(settingStmt(env, key, on ? '1' : '0', user), logConfig(env, user, `${on ? 'Ligou' : 'Desligou'}: ${SETTING_LABELS[key]}`, ''));
  }
  if (!stmts.length) throw new HttpError(400, 'Nada para alterar');
  await env.DB.batch(stmts);
  return json({ saved: true });
}

async function linkAdAccount(request, env, adId) {
  const body = await readJson(request);
  const raw = body.account_id;
  let accountId = null;
  if (raw !== null && raw !== undefined && raw !== '') {
    accountId = parseId(raw);
    const exists = await env.DB.prepare("SELECT id FROM accounts WHERE platform='facebook' AND id = ?").bind(accountId).first();
    if (!exists) throw new HttpError(404, 'Perfil não encontrado');
  }
  const res = await env.DB.prepare('UPDATE ad_accounts SET account_id = ? WHERE id = ?').bind(accountId, adId).run();
  if (!res.meta.changes) throw new HttpError(404, 'Conta de anúncio não encontrada');
  return json({ linked: accountId });
}

async function handleApi(request, env, user, url) {
  const method = request.method;
  const path = url.pathname.replace(/\/+$/, '');

  // Só aceitamos JSON em escritas: um formulário de outro site não consegue enviar isso.
  if (method !== 'GET' && method !== 'HEAD') {
    const ct = (request.headers.get('Content-Type') || '').toLowerCase();
    if (!ct.startsWith('application/json')) throw new HttpError(415, 'Envie os dados em JSON');
  }

  if ((path === '/api/ops' || path.startsWith('/api/ops/')) && ['GET','POST'].includes(method)) {
    try { return json(await operations(env,path,method === 'POST' ? await readJson(request) : null,user,url)); }
    catch (e) {
      if (isUniqueError(e)) throw new HttpError(409,path === '/api/ops/tiktok'
        ? 'Esse usuário TikTok já está cadastrado em outro perfil.' : 'Oferta ou incidente já cadastrado.');
      throw e;
    }
  }
  if (path.startsWith('/api/warmup/')) return handleWarmup(request, env, user, url);

  if (path === '/api/me' && method === 'GET') return json({ email: user });
  if (path === '/api/accounts' && method === 'GET') return listAccounts(env);
  if (path === '/api/accounts' && method === 'POST') return createAccount(request, env, user);
  if (path === '/api/accounts/check-proxy' && method === 'POST') {
    const {proxy,account_id} = await readJson(request);
    await checkProxy(env,proxy,account_id == null ? 0 : parseId(account_id));
    return json({ available:true });
  }
  if (path === '/api/accounts/bulk-status' && method === 'POST') return bulkStatus(request, env, user);
  if (path === '/api/audit' && method === 'GET') return auditLog(env, url);

  if (path === '/api/integrations' && method === 'GET') return integrationsState(env);
  if (method === 'POST') {
    if (path === '/api/integrations/sync') return json({ summary: await runSync(env) });
    if (path === '/api/integrations/meta') return connectMeta(request, env, user);
    if (path === '/api/integrations/telegram') return saveTelegramBot(request, env, user);
    if (path === '/api/integrations/telegram/chats') return findTelegramChats(env);
    if (path === '/api/integrations/telegram/chat') return chooseTelegramChat(request, env, user);
    if (path === '/api/integrations/telegram/test') return testTelegram(env, user);
    if (path === '/api/integrations/telegram/remove') return removeTelegram(env, user);
    if (path === '/api/integrations/settings') return saveIntegrationSettings(request, env, user);
    if (path === '/api/integrations/dolphin') return saveDolphin(request, env, user);
    if (path === '/api/integrations/dolphin/remove') return removeDolphin(env, user);
    if (path === '/api/integrations/dolphin/test') return testDolphin(env);
    if (path === '/api/integrations/dolphin/settings') return saveDolphinSettings(request, env, user);
    const mm = path.match(/^\/api\/integrations\/meta\/(\d+)\/(token|remove)$/);
    if (mm) return mm[2] === 'token' ? replaceMetaToken(request, env, user, parseId(mm[1])) : removeMeta(env, user, parseId(mm[1]));
    const dm = path.match(/^\/api\/accounts\/(\d+)\/dolphin$/);
    if (dm) return createDolphinForExisting(env, user, parseId(dm[1]));
    const sync = path.match(/^\/api\/accounts\/(\d+)\/dolphin\/(sync|status)$/);
    if (sync) {
      const account = await env.DB.prepare('SELECT platform,code,name,tt_data,status,dolphin_profile_id FROM accounts WHERE id=?').bind(parseId(sync[1])).first();
      if (!account?.dolphin_profile_id) throw new HttpError(409,'Este perfil não está vinculado ao Dolphin.');
      if (sync[2] === 'status') {
        const result = await syncDolphinStatus(env, account.status, [account.dolphin_profile_id]);
        if (result.dolphin_error) throw new HttpError(502, result.dolphin_error);
      } else {
        await updateDolphinProfile(env,account,{identificationOnly:true});
      }
      return json({saved:true});
    }
    const am = path.match(/^\/api\/ad-accounts\/(act_\d{1,30})\/link$/);
    if (am) return linkAdAccount(request, env, am[1]);
  }

  let m = path.match(/^\/api\/accounts\/(\d+)$/);
  if (m && method === 'GET') return getAccount(env, parseId(m[1]));
  if (m && method === 'PATCH') return updateAccount(request, env, parseId(m[1]));

  m = path.match(/^\/api\/accounts\/(\d+)\/(status|check|secret)$/);
  if (m && method === 'POST') {
    const id = parseId(m[1]);
    if (m[2] === 'status') return changeStatus(request, env, user, id);
    if (m[2] === 'check') return markChecked(env, id);
    return readSecret(request, env, user, id);
  }

  throw new HttpError(404, 'Rota não encontrada');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const isApi = url.pathname.startsWith('/api/');

    // Agent warmup routes bypass Cloudflare Access — they use their own token
    if (url.pathname.startsWith('/api/warmup/agent/')) {
      try {
        return await handleWarmup(request, env, null, url);
      } catch (e) {
        if (e instanceof HttpError || e instanceof WarmupError) return json({ error: e.message }, e.status);
        console.error('warmup-agent', e);
        return json({ error: 'Erro interno' }, 500);
      }
    }

    let user;
    try {
      user = await getUserEmail(request, env);
    } catch (e) {
      console.error('auth', e);
      const msg = e instanceof ConfigError ? e.message : 'Falha ao validar o login do Cloudflare Access.';
      return isApi ? json({ error: msg }, 500) : messagePage(500, 'Configuração pendente', msg);
    }
    if (!user) {
      return isApi
        ? json({ error: 'Não autenticado' }, 401)
        : messagePage(403, 'Acesso negado', 'Entre pelo Cloudflare Access com um e-mail de administrador.');
    }

    if (isApi) {
      try {
        return await handleApi(request, env, user, url);
      } catch (e) {
        if (e instanceof ProxyError) return json({error:e.message,field:'proxy'},e.status);
        if (e instanceof HttpError || e instanceof WarmupError) return json({ error: e.message }, e.status);
        if (e instanceof OpsError) return json({error:e.message},e.status);
        // Um 401 do Dolphin é token inválido, não sessão expirada no painel.
        if (e instanceof DolphinError) return json({ error: e.message }, e.status === 401 ? 502 : e.status || 502);
        console.error('api', e);
        const msg = String(e && e.message).startsWith('ENCRYPTION_KEY') ? e.message : 'Erro interno';
        return json({ error: msg }, 500);
      }
    }

    return withSecurityHeaders(await env.ASSETS.fetch(request));
  },

  // Roda a cada 10 minutos (wrangler.jsonc > triggers). Não passa pelo login: é a própria Cloudflare chamando.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(
      (async () => {
        try {
          await runSync(env);
        } catch (e) {
          console.error('monitor', e);
        }
        try {
          await monitorOperations(env, Date.now(), { includeCampaigns: false });
        } catch (e) {
          console.error('operations', e.name);
        }
        try {
          await migrateProxySecrets(env);
        } catch (e) {
          console.error('proxy-migration', e.name);
        }
        try {
          await maybeDailySummary(env, event.scheduledTime);
        } catch (e) {
          console.error('resumo', e);
        }
        try {
          await expireStalledSessions(env);
        } catch (e) {
          console.error('warmup-watchdog', e.name);
        }
      })()
    );
  }
};
