// Monitoramento das contas de anúncio (API oficial da Meta, só leitura) e alertas no Telegram.
// Roda a cada 10 minutos pelo Cron do Worker e também quando alguém clica em "Verificar agora".

import { decryptSecret } from './crypto.js';
import { syncDolphinStatus } from './dolphin.js';

export const GRAPH_VERSION = 'v23.0';
const AD_FIELDS = 'id,name,account_status,disable_reason,currency,amount_spent,spend_cap,balance,business_name';
const MAX_PAGES = 20;
const MAX_MESSAGES_PER_RUN = 8;
const AUTO_ACTOR = 'Monitor automático';

export const AD_STATUS = {
  1: { label: 'Ativa', level: 'ok' },
  2: { label: 'Desativada', level: 'bad' },
  3: { label: 'Pagamento pendente', level: 'warn' },
  7: { label: 'Em análise de risco', level: 'warn' },
  8: { label: 'Acerto de pagamento pendente', level: 'warn' },
  9: { label: 'Em período de carência', level: 'warn' },
  100: { label: 'Encerramento pendente', level: 'bad' },
  101: { label: 'Encerrada', level: 'bad' },
  201: { label: 'Ativa', level: 'ok' },
  202: { label: 'Encerrada', level: 'bad' }
};

export const DISABLE_REASON = {
  1: 'Política de integridade de anúncios',
  2: 'Revisão de propriedade intelectual',
  3: 'Risco de pagamento',
  4: 'Conta encerrada pela Meta',
  5: 'Revisão de conformidade',
  6: 'Integridade da empresa',
  7: 'Encerramento permanente',
  8: 'Conta de revendedor sem uso',
  9: 'Conta sem uso',
  10: 'Conta guarda-chuva',
  11: 'Política de integridade do Business Manager',
  12: 'Informações falsas na conta de anúncio',
  13: 'Entidade legal desvinculada',
  14: 'Revisão de mensagens',
  15: 'Conta comprometida (invadida)'
};

const BAD = new Set([2, 100, 101, 202]);

export const adLevel = (code) => (AD_STATUS[code] ? AD_STATUS[code].level : 'warn');
export const adLabel = (code) => (AD_STATUS[code] ? AD_STATUS[code].label : code == null ? 'Sem dados' : `Status ${code}`);
export const reasonLabel = (code) => (code ? DISABLE_REASON[code] || `Motivo ${code}` : '');

export function describeAd(row) {
  return {
    ...row,
    status_label: row.missing ? 'Sem acesso' : adLabel(row.account_status),
    status_level: row.missing ? 'missing' : adLevel(row.account_status),
    reason_label: row.missing || adLevel(row.account_status) === 'ok' ? '' : reasonLabel(row.disable_reason)
  };
}

// ---------------------------------------------------------------- configurações

export const SETTING_DEFAULTS = { alerts_enabled: '1', auto_block: '1', daily_summary: '1' };

export async function loadSettings(env) {
  const { results } = await env.DB.prepare('SELECT key, value FROM settings').all();
  const s = { ...SETTING_DEFAULTS };
  for (const r of results) s[r.key] = r.value;
  return s;
}

export function settingStmt(env, key, value, actor = null) {
  if (value === null || value === undefined) return env.DB.prepare('DELETE FROM settings WHERE key = ?').bind(key);
  return env.DB.prepare(
    `INSERT INTO settings (key, value, updated_by, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
  ).bind(key, String(value), actor, Date.now());
}

// ---------------------------------------------------------------- Meta (Graph API)

export class GraphError extends Error {
  constructor(err, httpStatus) {
    const e = err || {};
    super(e.message || `Erro ${httpStatus} da Meta`);
    this.code = e.code;
    this.subcode = e.error_subcode;
    this.httpStatus = httpStatus;
  }
  get isAuth() {
    return this.code === 190 || this.code === 102;
  }
  get isRateLimit() {
    return [4, 17, 32, 613].includes(this.code) || (this.code >= 80000 && this.code <= 80014);
  }
  get isPermission() {
    return this.code === 10 || (this.code >= 200 && this.code < 300) || (this.code === 100 && /permission/i.test(this.message));
  }
}

export function friendlyGraphError(e) {
  if (e instanceof GraphError) {
    if (e.isAuth) return 'Token inválido ou expirado. Gere um novo token no Business Manager.';
    if (e.isRateLimit) return 'Limite de consultas da Meta atingido. Tento de novo na próxima rodada.';
    if (e.isPermission) return 'O token não tem permissão para ler as contas de anúncio (ads_read).';
    return `A Meta respondeu: ${e.message}`;
  }
  if (e && /ENCRYPTION_KEY/.test(String(e.message))) return e.message;
  return 'Não consegui falar com a Meta agora. Tento de novo na próxima rodada.';
}

const graphBase = (env) => String(env.GRAPH_BASE || 'https://graph.facebook.com').replace(/\/+$/, '');

async function graphGet(env, token, pathOrUrl) {
  const url = /^https?:\/\//.test(pathOrUrl) ? pathOrUrl : `${graphBase(env)}/${GRAPH_VERSION}/${pathOrUrl}`;
  let res;
  try {
    res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  } catch (e) {
    throw new Error('Sem conexão com a Meta');
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* resposta sem JSON */
  }
  if (!res.ok || !data || data.error) throw new GraphError(data && data.error, res.status);
  return data;
}

export async function graphMe(env, token) {
  return graphGet(env, token, 'me?fields=id,name');
}

const toInt = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : null;
};

export function normalizeAd(a, withInsights) {
  let spendToday = null;
  if (withInsights) {
    const row = a.insights && Array.isArray(a.insights.data) ? a.insights.data[0] : null;
    spendToday = row ? Math.round(Number(row.spend || 0) * 100) : 0;
  }
  return {
    id: String(a.id),
    name: a.name || null,
    business_name: a.business_name || null,
    currency: a.currency || null,
    account_status: toInt(a.account_status),
    disable_reason: toInt(a.disable_reason),
    amount_spent: toInt(a.amount_spent),
    spend_cap: toInt(a.spend_cap),
    balance: toInt(a.balance),
    spend_today: spendToday
  };
}

async function pageAll(env, token, fields, withInsights) {
  const base = graphBase(env) + '/';
  let url = `me/adaccounts?fields=${encodeURIComponent(fields)}&limit=100`;
  const out = [];
  for (let i = 0; i < MAX_PAGES && url; i++) {
    const d = await graphGet(env, token, url);
    for (const a of d.data || []) out.push(normalizeAd(a, withInsights));
    url = d.paging && d.paging.next ? d.paging.next : null;
    // Só segue links de paginação da própria Meta (o token vai junto).
    if (url && !url.startsWith(base)) url = null;
  }
  return out;
}

// Lista as contas de anúncio que o token enxerga, com o gasto de hoje quando a Meta permitir.
export async function fetchAdAccounts(env, token) {
  try {
    return await pageAll(env, token, `${AD_FIELDS},insights.date_preset(today){spend}`, true);
  } catch (e) {
    if (e instanceof GraphError && !e.isAuth && !e.isRateLimit) return pageAll(env, token, AD_FIELDS, false);
    throw e;
  }
}

// ---------------------------------------------------------------- Telegram

const tgBase = (env) => String(env.TELEGRAM_BASE || 'https://api.telegram.org').replace(/\/+$/, '');

export async function telegramCall(env, token, method, body) {
  let res;
  try {
    res = await fetch(`${tgBase(env)}/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    });
  } catch {
    throw new Error('Sem conexão com o Telegram');
  }
  let d = null;
  try {
    d = await res.json();
  } catch {
    /* resposta sem JSON */
  }
  if (!d || !d.ok) {
    const desc = d && d.description ? d.description : `erro ${res.status}`;
    if (/unauthorized/i.test(desc)) throw new Error('Token do bot inválido. Confira com o @BotFather.');
    if (/webhook/i.test(desc)) throw new Error('Este bot está ligado a outro sistema (webhook). Use um bot só para os alertas.');
    if (/chat not found/i.test(desc)) throw new Error('Grupo não encontrado. Confira se o bot ainda está no grupo.');
    if (/kicked|not a member|blocked/i.test(desc)) throw new Error('O bot foi removido do grupo. Adicione de novo.');
    throw new Error(`Telegram: ${desc}`);
  }
  return d.result;
}

export function chatsFromUpdates(updates) {
  const map = new Map();
  for (const u of updates || []) {
    const chat =
      (u.my_chat_member && u.my_chat_member.chat) ||
      (u.message && u.message.chat) ||
      (u.channel_post && u.channel_post.chat) ||
      (u.edited_message && u.edited_message.chat);
    if (!chat || chat.id === undefined) continue;
    const kicked = u.my_chat_member && ['left', 'kicked'].includes(u.my_chat_member.new_chat_member && u.my_chat_member.new_chat_member.status);
    if (kicked) {
      map.delete(String(chat.id));
      continue;
    }
    const title = chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(' ') || chat.username || String(chat.id);
    map.set(String(chat.id), { id: String(chat.id), title, type: chat.type === 'private' ? 'Conversa direta' : 'Grupo' });
  }
  return [...map.values()];
}

const escHtml = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);

export function packMessages(texts, max = MAX_MESSAGES_PER_RUN) {
  const out = [];
  let cur = '';
  for (const t of texts) {
    if (cur && cur.length + t.length + 2 > 3800) {
      out.push(cur);
      cur = '';
    }
    cur = cur ? `${cur}\n\n${t}` : t;
  }
  if (cur) out.push(cur);
  if (out.length > max) {
    const extra = out.length - max + 1;
    return out.slice(0, max - 1).concat(`… e mais ${extra} ${extra === 1 ? 'mensagem' : 'mensagens'} de alerta. Veja tudo em Integrações no painel.`);
  }
  return out;
}

function telegramReady(settings) {
  return settings.alerts_enabled === '1' && !!settings.telegram_token_enc && !!settings.telegram_chat_id;
}

export async function sendTelegram(env, settings, text) {
  const token = await decryptSecret(env, settings.telegram_token_enc, 'telegram_token');
  return telegramCall(env, token, 'sendMessage', {
    chat_id: settings.telegram_chat_id,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true
  });
}

export async function deliver(env, settings, alerts, now) {
  if (!alerts.length) return;
  let sent = 0;
  let error = null;
  if (telegramReady(settings)) {
    try {
      for (const text of packMessages(alerts.map((a) => a.text))) await sendTelegram(env, settings, text);
      sent = 1;
    } catch (e) {
      error = String(e.message || e).slice(0, 300);
    }
  } else {
    error = settings.alerts_enabled !== '1' ? 'Alertas desligados' : 'Telegram não configurado';
  }
  const plain = (t) => t.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const stmts = alerts.map((a) =>
    env.DB.prepare('INSERT INTO alert_log (kind, ad_account_id, message, sent, error, at) VALUES (?, ?, ?, ?, ?, ?)').bind(
      a.kind,
      a.adId || null,
      plain(a.text).slice(0, 2000),
      sent,
      error,
      now
    )
  );
  for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
}

// ---------------------------------------------------------------- alertas

// Decide se a mudança de uma conta de anúncio merece alerta.
export function decideAlert(prev, next) {
  if (!prev) return null; // conta nova no token: só registra
  if (prev.missing) return 'back';
  if (prev.account_status === next.account_status) return null;
  const lvl = adLevel(next.account_status);
  return lvl === 'ok' ? 'recovered' : lvl === 'bad' ? 'disabled' : 'warning';
}

function buildAlert(kind, prev, ad, conn) {
  const head = {
    disabled: `🔴 <b>Conta de anúncio ${escHtml(adLabel(ad.account_status).toLowerCase())}</b>`,
    warning: `🟡 <b>Atenção: ${escHtml(adLabel(ad.account_status))}</b>`,
    recovered: '🟢 <b>Conta de anúncio ativa de novo</b>',
    back: '🟢 <b>Acesso à conta de anúncio voltou</b>',
    missing: '⚪ <b>Conta de anúncio sumiu do acesso</b>'
  }[kind];
  const lines = [head, `${escHtml(ad.name || 'Sem nome')} · ${escHtml(ad.id)}`];
  if (kind === 'disabled' || kind === 'warning') {
    const r = reasonLabel(ad.disable_reason);
    if (r) lines.push(`Motivo: ${escHtml(r)}`);
  }
  if (kind === 'missing') lines.push('O token não enxerga mais esta conta (acesso removido, compartilhamento desfeito ou conta excluída).');
  lines.push(prev && prev.perfil_code ? `Perfil: ${escHtml(prev.perfil_code)} · ${escHtml(prev.perfil_name)}` : 'Perfil: não vinculado');
  if (ad.business_name) lines.push(`Empresa: ${escHtml(ad.business_name)}`);
  lines.push(`Conexão: ${escHtml(conn.label)}`);
  return { kind, adId: ad.id, text: lines.join('\n') };
}

// ---------------------------------------------------------------- verificação

export async function runSync(env, { only = null } = {}) {
  const now = Date.now();
  const settings = await loadSettings(env);
  const connQ = only
    ? env.DB.prepare('SELECT * FROM meta_connections WHERE id = ?').bind(only)
    : env.DB.prepare('SELECT * FROM meta_connections ORDER BY id');
  const conns = (await connQ.all()).results;
  const summary = { connections: conns.length, ok: 0, failed: 0, accounts: 0, alerts: 0, blocked: 0 };
  if (!conns.length) return summary;

  const rows = (
    await env.DB.prepare(
      'SELECT x.*, p.code AS perfil_code, p.name AS perfil_name FROM ad_accounts x LEFT JOIN accounts p ON p.id = x.account_id'
    ).all()
  ).results;
  const known = new Map(rows.map((r) => [r.id, r]));
  const alerts = [];
  const turnedBad = new Map(); // perfil -> motivo

  for (const c of conns) {
    let list;
    try {
      const token = await decryptSecret(env, c.token_enc, 'meta_token');
      list = await fetchAdAccounts(env, token);
    } catch (e) {
      summary.failed++;
      const msg = friendlyGraphError(e);
      const alertable = !(e instanceof GraphError && e.isRateLimit);
      await env.DB.prepare('UPDATE meta_connections SET last_sync_at = ?, last_error = ?, error_alerted = ? WHERE id = ?')
        .bind(now, msg, c.error_alerted || alertable ? 1 : 0, c.id)
        .run();
      if (alertable && !c.error_alerted) {
        alerts.push({ kind: 'connection_error', text: `⚠️ <b>Falha na conexão com a Meta</b>\n${escHtml(c.label)}: ${escHtml(msg)}` });
      }
      continue;
    }

    summary.ok++;
    summary.accounts += list.length;
    const stmts = [];
    const seen = new Set();
    for (const ad of list) {
      if (seen.has(ad.id)) continue;
      seen.add(ad.id);
      const prev = known.get(ad.id);
      const changed = !prev || prev.missing || prev.account_status !== ad.account_status;
      stmts.push(
        env.DB.prepare(
          `INSERT INTO ad_accounts (id, connection_id, name, business_name, currency, account_status, disable_reason,
             amount_spent, spend_cap, balance, spend_today, first_seen_at, last_seen_at, status_changed_at, missing)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
           ON CONFLICT(id) DO UPDATE SET connection_id = excluded.connection_id, name = excluded.name,
             business_name = excluded.business_name, currency = excluded.currency, account_status = excluded.account_status,
             disable_reason = excluded.disable_reason, amount_spent = excluded.amount_spent, spend_cap = excluded.spend_cap,
             balance = excluded.balance, spend_today = excluded.spend_today, last_seen_at = excluded.last_seen_at,
             status_changed_at = excluded.status_changed_at, missing = 0`
        ).bind(
          ad.id, c.id, ad.name, ad.business_name, ad.currency, ad.account_status, ad.disable_reason,
          ad.amount_spent, ad.spend_cap, ad.balance, ad.spend_today, now, now, changed ? now : prev.status_changed_at
        )
      );
      const kind = decideAlert(prev, ad);
      if (kind) {
        alerts.push(buildAlert(kind, prev, ad, c));
        if (kind === 'disabled' && prev.account_id) turnedBad.set(prev.account_id, reasonLabel(ad.disable_reason));
      }
    }
    for (const r of rows) {
      if (r.connection_id === c.id && !r.missing && !seen.has(r.id)) {
        stmts.push(env.DB.prepare('UPDATE ad_accounts SET missing = 1, status_changed_at = ? WHERE id = ?').bind(now, r.id));
        alerts.push(buildAlert('missing', r, r, c));
      }
    }
    stmts.push(
      env.DB.prepare('UPDATE meta_connections SET last_sync_at = ?, last_ok_at = ?, last_error = NULL, error_alerted = 0, ad_count = ? WHERE id = ?')
        .bind(now, now, seen.size, c.id)
    );
    if (c.error_alerted) alerts.push({ kind: 'connection_ok', text: `🟢 <b>Conexão com a Meta voltou</b>\n${escHtml(c.label)}` });
    for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
  }

  // Perfil com todas as contas de anúncio desativadas vai para "Bloqueada" (se a opção estiver ligada).
  if (settings.auto_block === '1') {
    const blockedProfiles = [];
    for (const [pid, reason] of turnedBad) {
      const p = await env.DB.prepare("SELECT id, code, name, status, dolphin_profile_id, adspower_profile_id FROM accounts WHERE platform = 'facebook' AND id = ?").bind(pid).first();
      if (!p || !['anunciando', 'pronta', 'pronta_bm', 'aquecendo'].includes(p.status)) continue;
      const { results: linked } = await env.DB.prepare('SELECT account_status FROM ad_accounts WHERE account_id = ? AND missing = 0')
        .bind(pid)
        .all();
      if (!linked.length || !linked.every((l) => BAD.has(l.account_status))) continue;
      const why = `Automático: conta de anúncio desativada pela Meta${reason ? ` (${reason})` : ''}`;
      await env.DB.batch([
        env.DB.prepare('INSERT INTO status_history (account_id, from_status, to_status, reason, actor, at) VALUES (?, ?, ?, ?, ?, ?)')
          .bind(pid, p.status, 'bloqueada', why, AUTO_ACTOR, now),
        env.DB.prepare("UPDATE accounts SET status = 'bloqueada', updated_at = ? WHERE id = ?").bind(now, pid)
      ]);
      summary.blocked++;
      if (p.dolphin_profile_id && !p.adspower_profile_id) blockedProfiles.push(p.dolphin_profile_id);
      alerts.push({
        kind: 'auto_block',
        text: `↪️ Perfil <b>${escHtml(p.code)} · ${escHtml(p.name)}</b> movido para Bloqueada no painel (todas as contas de anúncio dele estão desativadas).`
      });
    }
    Object.assign(summary, await syncDolphinStatus(env, 'bloqueada', blockedProfiles));
  }

  summary.alerts = alerts.length;
  await deliver(env, settings, alerts, now);
  await env.DB.batch([settingStmt(env, 'last_run_at', now), settingStmt(env, 'last_run_info', JSON.stringify(summary))]);
  return summary;
}

// ---------------------------------------------------------------- resumo diário (08:00, horário de Brasília)

const BRT_OFFSET = 3 * 3600000;

export function brtDay(t) {
  return new Date(t - BRT_OFFSET).toISOString().slice(0, 10);
}

export async function maybeDailySummary(env, scheduledTime) {
  const settings = await loadSettings(env);
  if (settings.daily_summary !== '1' || !telegramReady(settings)) return false;
  const brt = new Date(scheduledTime - BRT_OFFSET);
  if (brt.getUTCHours() !== 8) return false;
  const day = brtDay(scheduledTime);
  if (settings.last_summary_date === day) return false;
  await settingStmt(env, 'last_summary_date', day).run();
  await sendTelegram(env, settings, await summaryText(env, scheduledTime));
  return true;
}

export async function summaryText(env, t) {
  const { results } = await env.DB.prepare(
    'SELECT x.id, x.name, x.account_status, x.disable_reason, x.missing, p.code AS perfil_code FROM ad_accounts x LEFT JOIN accounts p ON p.id = x.account_id'
  ).all();
  const ok = results.filter((r) => !r.missing && adLevel(r.account_status) === 'ok');
  const warn = results.filter((r) => !r.missing && adLevel(r.account_status) === 'warn');
  const bad = results.filter((r) => !r.missing && adLevel(r.account_status) === 'bad');
  const missing = results.filter((r) => r.missing);
  const [y, m, d] = brtDay(t).split('-');
  const lines = [
    `☀️ <b>Resumo das contas de anúncio · ${d}/${m}/${y}</b>`,
    `🟢 ${ok.length} ${ok.length === 1 ? 'ativa' : 'ativas'}`,
    `🟡 ${warn.length} com atenção (pagamento ou análise)`,
    `🔴 ${bad.length} ${bad.length === 1 ? 'desativada ou encerrada' : 'desativadas ou encerradas'}`
  ];
  if (missing.length) lines.push(`⚪ ${missing.length} sem acesso`);
  const problems = [...warn, ...missing].slice(0, 20);
  if (problems.length) {
    lines.push('', '<b>Precisam de atenção:</b>');
    for (const r of problems) {
      lines.push(`• ${escHtml(r.name || r.id)} — ${escHtml(r.missing ? 'Sem acesso' : adLabel(r.account_status))}${r.perfil_code ? ` · ${escHtml(r.perfil_code)}` : ''}`);
    }
  }
  return lines.join('\n');
}
