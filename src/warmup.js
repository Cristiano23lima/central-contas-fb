import { encryptSecret, decryptSecret } from './crypto.js';
import { buildProxy, syncDolphinStatus } from './dolphin.js';
import { STATUS } from '../public/statuses.js';
import { legacyPageName, pageId, pageLink, sameName } from '../agent/routines/create-page.mjs';
import { getCategoryLabel, getCategoryLabels, getPostTemplates } from '../agent/content.mjs';

const pagePhase = phase => phase === 'create_page' || phase === 'warm_page';
const pageStep = 'Verificando Página';
const verifiedStep = 'Página confirmada';
// O perfil do AdsPower, quando informado, substitui o do Dolphin no aquecimento.
const profileOf = a => `COALESCE(NULLIF(${a}.adspower_profile_id,''),${a}.dolphin_profile_id)`;
const providerOf = a => `CASE WHEN NULLIF(${a}.adspower_profile_id,'') IS NOT NULL THEN 'adspower' ELSE 'dolphin' END`;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export { HttpError as WarmupError };

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

async function readJson(request, limit = 64 * 1024) {
  if (Number(request.headers.get('Content-Length')) > limit) throw new HttpError(413, 'Pedido grande demais');
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > limit) throw new HttpError(413, 'Pedido grande demais');
  const text = new TextDecoder().decode(bytes);
  try {
    const body = JSON.parse(text || '{}');
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch { throw new HttpError(400, 'JSON inválido'); }
}

function parseId(s) {
  const id = Number(s);
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, 'Id inválido');
  return id;
}

// ---- phase calculation ----

// Os últimos dias voltam ao perfil. O BM é criado pelo operador, depois do plano.
function phaseForDay(day, dayTotal) {
  if (dayTotal <= 7) {
    if (day <= 4) return 'warm_profile';
    if (day <= 5) return 'create_page';
    if (day <= 6) return 'warm_page';
    return 'warm_profile';
  }
  if (dayTotal <= 14) {
    if (day <= 7) return 'warm_profile';
    if (day <= 8) return 'create_page';
    if (day <= 12) return 'warm_page';
    return 'warm_profile';
  }
  // 21
  if (day <= 10) return 'warm_profile';
  if (day <= 11) return 'create_page';
  if (day <= 18) return 'warm_page';
  return 'warm_profile';
}

// O perfil aparece no começo e no fim do plano. Só o fim vem depois da Página.
const isFinalDay = (day, dayTotal) => day > (dayTotal <= 7 ? 6 : dayTotal <= 14 ? 12 : 18);

// ---- agent auth ----

async function getAgentToken(env) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'warmup_agent_token_enc'").first();
  if (!row || !row.value) return null;
  return decryptSecret(env, row.value, 'warmup_agent_token');
}

async function verifyAgent(request, env) {
  const auth = request.headers.get('Authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token) throw new HttpError(401, 'Token do agente não enviado');
  const stored = await getAgentToken(env);
  if (!stored) throw new HttpError(403, 'Token do agente não configurado na central');
  if (token !== stored) throw new HttpError(403, 'Token do agente inválido');
}

// ---- user API routes ----

// Versões antigas avançavam os contadores até quando a última tentativa falhava.
// Consulte apenas os dados da sessão, sem trazer imagens nem juntar planos da conta.
const planQuery = `SELECT p.*, a.code AS account_code, a.name AS account_name, a.dolphin_profile_id,
    a.adspower_profile_id, ${profileOf('a')} AS browser_profile_id, a.page AS page_url,
    s.day AS failed_day, s.phase AS failed_phase, s.finished_at AS failed_at, s.duration_ms AS failed_duration_ms,
    EXISTS (SELECT 1 FROM warmup_sessions first
       WHERE first.plan_id = p.id AND first.day = 1 AND COALESCE(first.error, '') = '') AS has_first_day,
    (SELECT COUNT(*) FROM warmup_sessions ok
       WHERE ok.plan_id = p.id AND COALESCE(ok.error, '') = '') AS completed_sessions,
    (SELECT COUNT(*) FROM warmup_sessions ok
       WHERE ok.plan_id = p.id AND ok.day = s.day AND COALESCE(ok.error, '') = '') AS completed_on_day
  FROM warmup_plans p JOIN accounts a ON a.id = p.account_id
  LEFT JOIN warmup_sessions s ON p.status = 'failed' AND s.id =
    (SELECT MAX(id) FROM warmup_sessions WHERE plan_id = p.id) AND COALESCE(s.error, '') <> ''`;

function planProgress(p) {
  if (p.failed_day >= 1 && p.failed_day <= p.day_total) {
    // Planos antigos falhavam criando o BM. Agora esses dias são de perfil.
    if (p.failed_phase === 'create_bm') p.failed_phase = 'warm_profile';
    p.day_current = p.failed_day;
    p.sessions_today = p.completed_on_day;
    p.phase = p.failed_phase;
    // O agente antigo também pulava dias à meia-noite. Reconstrua a posição
    // pelo total concluído sem voltar para uma fase anterior ou misturar planos.
    const day = 1 + Math.floor(p.completed_sessions / p.sessions_per_day);
    if (p.has_first_day && day <= p.failed_day && phaseForDay(day, p.day_total) === p.failed_phase
        && isFinalDay(day, p.day_total) === isFinalDay(p.failed_day, p.day_total)) {
      p.day_current = day;
      p.sessions_today = p.completed_sessions % p.sessions_per_day;
    }
  }
  if (p.phase === 'warm_profile' && isFinalDay(p.day_current, p.day_total)) p.final_days = true;
  return p;
}

async function listPlans(env, url) {
  const status = url.searchParams.get('status');
  const accountId = url.searchParams.get('account_id');
  let sql = planQuery + ' WHERE 1=1';
  const params = [];
  if (status) { sql += ' AND p.status = ?'; params.push(status); }
  if (accountId) { sql += ' AND p.account_id = ?'; params.push(Number(accountId)); }
  sql += ' ORDER BY p.created_at DESC, p.id DESC';
  const { results } = await env.DB.prepare(sql).bind(...params).all();
  return json({ plans: results.map(row => {
    const plan = planProgress(row);
    if (pagePhase(plan.phase) && plan.status === 'failed' && plan.page_url?.trim()) {
      plan.page_lookup = legacyPageName(plan.page_url) || null;
      plan.page_id = pageId(plan.page_url.trim());
    }
    return plan;
  }) });
}

async function createPlan(request, env, user) {
  const body = await readJson(request);
  const ids = Array.isArray(body.account_ids) ? body.account_ids.map(Number).filter(Number.isFinite) : [parseId(body.account_id)];
  if (!ids.length) throw new HttpError(400, 'Selecione ao menos uma conta');

  const dayTotal = [7, 14, 21].includes(body.day_total) ? body.day_total : 7;
  const sessionsPerDay = Math.min(3, Math.max(1, Math.trunc(Number(body.sessions_per_day)) || 2));
  const sessionMinMs = body.session_min_ms || 1800000;
  const sessionMaxMs = body.session_max_ms || 2700000;
  const intervalHours = Math.min(12, Math.max(1, Number(body.interval_hours) || 4));
  const pageName = body.page_name || null;
  const pageCategory = body.page_category || null;
  const bmName = body.bm_name || null;
  const now = Date.now();

  const created = [];
  for (const id of ids) {
    const account = await env.DB.prepare("SELECT id, dolphin_profile_id FROM accounts WHERE platform='facebook' AND id = ?").bind(id).first();
    if (!account) continue;
    const existing = await env.DB.prepare("SELECT id FROM warmup_plans WHERE account_id = ? AND status IN ('pending','running','paused')").bind(id).first();
    if (existing) continue;

    const pn = pageName || (await env.DB.prepare('SELECT page_name FROM accounts WHERE id = ?').bind(id).first())?.page_name || null;
    const pc = pageCategory || (await env.DB.prepare('SELECT page_category FROM accounts WHERE id = ?').bind(id).first())?.page_category || null;
    const bn = bmName || (await env.DB.prepare('SELECT bm_name FROM accounts WHERE id = ?').bind(id).first())?.bm_name || null;

    const row = await env.DB.prepare(
      `INSERT INTO warmup_plans (account_id, day_total, sessions_per_day, session_min_ms, session_max_ms,
       interval_hours, page_name, page_category, bm_name, created_by, created_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS
         (SELECT 1 FROM warmup_plans WHERE account_id = ? AND status IN ('pending','running','paused')) RETURNING id`
    ).bind(id, dayTotal, sessionsPerDay, sessionMinMs, sessionMaxMs, intervalHours, pn, pc, bn, user, now, id).first();
    if (!row) continue;
    created.push({ id: row.id, account_id: id });
  }
  return json({ created });
}

async function createPlansBatch(request, env, user) {
  const body = await readJson(request);
  const rows = body.rows;
  if (!Array.isArray(rows) || !rows.length) throw new HttpError(400, 'Envie ao menos uma linha');
  if (rows.length > 200) throw new HttpError(400, 'Máximo 200 contas por vez');

  const dayTotal = [7, 14, 21].includes(body.day_total) ? body.day_total : 7;
  const now = Date.now();
  const created = [];
  const skipped = [];

  for (const r of rows) {
    const code = String(r.code || '').trim().toUpperCase();
    if (!code) { skipped.push({ code: r.code, reason: 'Código vazio' }); continue; }
    const account = await env.DB.prepare("SELECT id FROM accounts WHERE platform='facebook' AND code = ?").bind(code).first();
    if (!account) { skipped.push({ code, reason: 'Conta não encontrada' }); continue; }
    const existing = await env.DB.prepare("SELECT id FROM warmup_plans WHERE account_id = ? AND status IN ('pending','running','paused')").bind(account.id).first();
    if (existing) { skipped.push({ code, reason: 'Já tem plano ativo' }); continue; }

    const pn = String(r.page_name || '').trim() || null;
    const pc = String(r.page_category || '').trim() || null;

    if (pn) await env.DB.prepare('UPDATE accounts SET page_name = ? WHERE id = ?').bind(pn, account.id).run();
    if (pc) await env.DB.prepare('UPDATE accounts SET page_category = ? WHERE id = ?').bind(pc, account.id).run();

    const row = await env.DB.prepare(
      `INSERT INTO warmup_plans (account_id, day_total, page_name, page_category, created_by, created_at)
       SELECT ?, ?, ?, ?, ?, ? WHERE NOT EXISTS
         (SELECT 1 FROM warmup_plans WHERE account_id = ? AND status IN ('pending','running','paused')) RETURNING id`
    ).bind(account.id, dayTotal, pn, pc, user, now, account.id).first();
    if (!row) { skipped.push({ code, reason: 'Já tem plano ativo' }); continue; }
    created.push({ id: row.id, account_id: account.id, code });
  }
  return json({ created, skipped });
}

async function getPlan(env, id, params) {
  const plan = await env.DB.prepare(planQuery + ' WHERE p.id = ?').bind(id).first();
  if (!plan) throw new HttpError(404, 'Plano não encontrado');
  planProgress(plan);
  // The dialog pages through image-heavy reports. Keep the original full export.
  if (params.has('limit')) {
    const limit = Math.min(parseId(params.get('limit')), 5);
    const before = params.has('before') ? parseId(params.get('before')) : Number.MAX_SAFE_INTEGER;
    const { results } = await env.DB.prepare(
      'SELECT * FROM warmup_sessions WHERE plan_id = ? AND id < ? ORDER BY id DESC LIMIT ?'
    ).bind(id, before, limit + 1).all();
    const sessions = results.slice(0, limit);
    return json({ plan, sessions, next: results.length > limit ? sessions.at(-1).id : null });
  }
  const { results: sessions } = await env.DB.prepare(
    'SELECT * FROM warmup_sessions WHERE plan_id = ? ORDER BY started_at DESC'
  ).bind(id).all();
  return json({ plan, sessions });
}

async function cancelPlan(env, id) {
  const res = await env.DB.prepare(
    "UPDATE warmup_plans SET status = 'cancelled', finished_at = ? WHERE id = ? AND status IN ('pending','running','paused')"
  ).bind(Date.now(), id).run();
  if (!res.meta.changes) throw new HttpError(404, 'Plano não encontrado ou já finalizado');
  return json({ cancelled: true });
}

async function pausePlan(env, id) {
  const res = await env.DB.prepare(
    "UPDATE warmup_plans SET status = 'paused' WHERE id = ? AND status IN ('pending','running')"
  ).bind(id).run();
  if (!res.meta.changes) throw new HttpError(404, 'Plano não encontrado ou não pode ser pausado');
  return json({ paused: true });
}

async function resumePlan(request, env, id) {
  const body = await readJson(request);
  const row = await env.DB.prepare(planQuery + " WHERE p.id = ? AND a.platform = 'facebook'").bind(id).first();
  if (!row) throw new HttpError(404, 'Plano não encontrado.');
  if (!['failed','paused'].includes(row.status)) throw new HttpError(409, 'Este plano não está pausado nem com falha.');
  if (!row.browser_profile_id) throw new HttpError(409, 'Vincule o perfil do AdsPower ou do Dolphin antes de retomar.');
  const plan = planProgress({ ...row });
  if (plan.phase === 'done' || plan.sessions_today >= plan.sessions_per_day) {
    throw new HttpError(409, 'Confira o histórico antes de retomar. O progresso está inconsistente.');
  }
  // Uma Página vinculada depois da criação do plano pode ter outro nome.
  // Só corrija o nome se o operador confirmou este vínculo ao retomar.
  let pageName = row.page_name;
  if (body.page_name !== undefined) {
    if (row.status !== 'failed' || !pagePhase(plan.phase) || !row.page_url?.trim() ||
        body.page_url !== row.page_url || body.previous_name !== row.page_name) {
      throw new HttpError(409,'O plano ou o vínculo mudou. Atualize a lista antes de retomar.');
    }
    pageName = typeof body.page_name === 'string' ? body.page_name.trim() : '';
    if (!pageName || pageName.length > 200 ||
        (!pageId(row.page_url.trim()) && !sameName(legacyPageName(row.page_url),pageName))) {
      throw new HttpError(400,'Confira o nome exato e o ID da Página vinculada.');
    }
  }
  // Revalide a exclusividade na própria escrita, inclusive em dois cliques simultâneos.
  // Um plano pausado mantém o intervalo entre sessões. Após falha, retoma já.
  const res = await env.DB.prepare(
    `UPDATE warmup_plans SET status = 'pending', error = NULL, current_step = NULL,
       next_session_at = CASE WHEN status = 'paused' THEN next_session_at END, finished_at = NULL, day_current = ?, phase = ?, sessions_today = ?, page_name = ?
     WHERE id = ? AND status = ? AND day_current = ? AND phase = ? AND sessions_today = ?
     AND page_name IS ? AND EXISTS (SELECT 1 FROM accounts a WHERE a.id = warmup_plans.account_id
       AND a.page IS ? AND ${profileOf('a')} IS ?)
     AND NOT EXISTS (
       SELECT 1 FROM warmup_plans other WHERE other.account_id = ? AND other.id <> ?
       AND (other.status IN ('pending','running','paused') OR (other.status='done' AND other.id > ?))
     )`
  ).bind(plan.day_current, plan.phase, plan.sessions_today, pageName, id, row.status,
    row.day_current, row.phase, row.sessions_today, row.page_name, row.page_url, row.browser_profile_id,
    plan.account_id, id, id).run();
  if (!res.meta.changes) throw new HttpError(409, 'A conta já tem outro plano ativo ou o plano mudou. Atualize a lista.');
  return json({ resumed: true, day: plan.day_current, sessions_today: plan.sessions_today });
}

// ---- agent token management ----

async function generateAgentToken(env, user) {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const token = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  const enc = await encryptSecret(env, token, 'warmup_agent_token');
  await env.DB.prepare(
    "INSERT INTO settings (key, value, updated_at) VALUES ('warmup_agent_token_enc', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"
  ).bind(enc, Date.now()).run();
  return json({ token });
}

async function agentStatus(env) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'warmup_agent_heartbeat'").first();
  const hasToken = !!(await env.DB.prepare("SELECT value FROM settings WHERE key = 'warmup_agent_token_enc'").first())?.value;
  const lastHeartbeat = row ? Number(row.value) : null;
  const online = lastHeartbeat && (Date.now() - lastHeartbeat) < 120000;
  return json({ has_token: hasToken, online, last_heartbeat: lastHeartbeat });
}

// ---- agent API routes ----

function planPayload(plan) {
  const category = plan.page_category || plan.acct_page_category;
  const language = plan.language || 'pt';
  return {
    id: plan.id,
    account_id: plan.account_id,
    code: plan.code,
    account_name: plan.account_name,
    // Agentes antigos só conhecem o Dolphin. Sem o ID, não abrem o perfil
    // antigo de uma conta que já migrou para o AdsPower.
    dolphin_profile_id: plan.browser_provider === 'adspower' ? null : plan.dolphin_profile_id,
    browser_provider: plan.browser_provider,
    browser_profile_id: plan.browser_profile_id,
    ...(plan.browser_provider === 'adspower' ? { proxy: plan.proxy } : {}),
    phase: plan.phase,
    day_current: plan.day_current,
    day_total: plan.day_total,
    sessions_today: plan.sessions_today,
    sessions_per_day: plan.sessions_per_day,
    session_min_ms: plan.session_min_ms,
    session_max_ms: plan.session_max_ms,
    interval_hours: plan.interval_hours,
    page_name: plan.page_name || plan.acct_page_name,
    page_category: category,
    ...(pagePhase(plan.phase) ? {
      page_check: 1,
      repair_page: plan.repair_page === true,
      page_reserved: plan.page_reserved === true,
      page_category_label: getCategoryLabel(category, language),
      page_category_labels: getCategoryLabels(category),
      page_posts: plan.phase === 'warm_page' ? getPostTemplates(language,category) : undefined
    } : {}),
    page_url: plan.page,
    language
  };
}

// Planos antigos podiam chegar ao primeiro aquecimento da Página mesmo quando
// todas as tentativas haviam parado no nome, antes do envio do formulário.
async function canRepairPage(env, plan) {
  if (plan.phase !== 'warm_page' || plan.sessions_today !== 0 || plan.page?.trim() || plan.binding?.trim()) return false;
  const row = await env.DB.prepare(`SELECT COUNT(*) AS attempts,
      SUM(CASE WHEN activities LIKE '%Erro ao preencher nome:%' AND activities NOT LIKE '%Clicou em criar%'
        AND activities NOT LIKE '%Página criada:%' AND activities NOT LIKE '%Limite atingido%' THEN 1 ELSE 0 END) AS before_submit
    FROM warmup_sessions WHERE plan_id=? AND phase='create_page'`).bind(plan.id).first();
  return row.attempts > 0 && row.attempts === row.before_submit;
}

// A reserva é gravada antes do clique em criar. Sem ela, uma Página com o mesmo
// nome já existia no perfil e só pode ser usada se o operador vinculou o ID.
async function reservedBy(env, accountId, planId) {
  return !!await env.DB.prepare('SELECT 1 FROM settings WHERE key=? AND value=?')
    .bind('warmup_page_submit_' + accountId, String(planId)).first();
}

// A API do AdsPower só responde na máquina do agente. É ele quem coloca no
// perfil o proxy salvo aqui. Devolve null sem proxy e undefined se não servir.
async function savedProxy(env, plan) {
  if (!plan.proxy_enc && !plan.legacy_proxy?.trim()) return null;
  const raw = plan.proxy_enc ? await decryptSecret(env, plan.proxy_enc, 'proxy').catch(() => null) : plan.legacy_proxy;
  const proxy = buildProxy(raw);
  const type = proxy?.type === 'socks' ? 'socks5' : proxy?.type;
  return ['http', 'https', 'socks5'].includes(type) ? { ...proxy, type } : undefined;
}

async function agentNext(env, url, supportsPages) {
  const now = Date.now();
  const limit = Math.max(1, Math.min(10, Number(url.searchParams.get('limit')) || 1));

  const { results: rows } = await env.DB.prepare(
    `SELECT p.*, a.code, a.name AS account_name, a.dolphin_profile_id,
            ${profileOf('a')} AS browser_profile_id, ${providerOf('a')} AS browser_provider,
            a.page_name AS acct_page_name, a.page_category AS acct_page_category,
            a.page, a.language,
            a.proxy_enc, a.proxy AS legacy_proxy
     FROM warmup_plans p
     JOIN accounts a ON a.id = p.account_id
     WHERE a.platform = 'facebook' AND p.status IN ('pending', 'running')
       -- Uma sessão em andamento não volta para a fila, nem ocupa a vaga de outro plano.
       -- Outro plano da mesma conta em sessão também usa o mesmo perfil do navegador.
       AND p.current_step IS NULL AND (? = 1 OR p.phase NOT IN ('create_page','warm_page'))
       AND NOT EXISTS (SELECT 1 FROM warmup_plans o WHERE o.account_id = p.account_id
         AND o.id <> p.id AND o.current_step IS NOT NULL)
       AND (p.next_session_at IS NULL OR p.next_session_at <= ?)
     ORDER BY p.next_session_at ASC, p.created_at ASC
     LIMIT ?`
  ).bind(Number(supportsPages), now, limit + 5).all();

  const fail = (plan, error) => env.DB.prepare(`UPDATE warmup_plans SET status = 'failed', error = ?,
    finished_at = ? WHERE id = ? AND status IN ('pending','running')`).bind(error, now, plan.id).run();
  const plans = [];
  for (const plan of rows) {
    if (plans.length >= limit) break;

    if (!plan.browser_profile_id) {
      await fail(plan, 'Conta sem perfil no AdsPower ou no Dolphin');
      continue;
    }

    // O dia do plano só avança no registro da última sessão concluída daquele dia.
    if (plan.sessions_today >= plan.sessions_per_day) continue;

    if (plan.browser_provider === 'adspower') {
      plan.proxy = await savedProxy(env, plan);
      if (plan.proxy === undefined) {
        await fail(plan, 'O proxy salvo na Central não serve para o AdsPower. Salve o proxy desta conta de novo, em HTTP ou SOCKS5, antes de retomar.');
        continue;
      }
    }

    if (plan.status === 'pending' || !plan.started_at) {
      plan.day_current ||= 1;
      const updated = await env.DB.prepare(`UPDATE warmup_plans SET status = 'running',
        started_at = COALESCE(started_at, ?), day_current = ? WHERE id = ? AND status = ?`)
        .bind(now, plan.day_current, plan.id, plan.status).run();
      if (!updated.meta.changes) continue;
    }

    if (plan.phase === 'warm_page') plan.repair_page = await canRepairPage(env,plan);
    if (pagePhase(plan.phase)) plan.page_reserved = await reservedBy(env,plan.account_id,plan.id);
    plans.push(planPayload(plan));
  }

  // backward-compatible: also return single plan for older agents
  return json({ plan: plans[0] || null, plans });
}

async function agentUpdatePlan(request, env, supportsPages) {
  const body = await readJson(request);
  const id = parseId(body.plan_id);
  const sets = [];
  const vals = [];

  if (body.current_step !== undefined) {
    sets.push('current_step = ?', 'step_at = ?');
    vals.push(body.current_step, body.current_step === null ? null : Date.now());
  }
  if (body.status) { sets.push('status = ?'); vals.push(body.status); }
  if (body.error !== undefined) { sets.push('error = ?'); vals.push(body.error); }
  if (['phase','sessions_today','day_current','next_session_at','finished_at'].some(k=>k in body)
      || (body.status && !['running','failed'].includes(body.status)) || body.current_step === verifiedStep) {
    throw new HttpError(409, 'O progresso só pode ser alterado pelo registro da sessão.');
  }

  if (!sets.length) throw new HttpError(400, 'Nada para atualizar');
  // Um retorno atrasado do agente não pode reabrir um plano pausado ou encerrado.
  const result = await env.DB.prepare(`UPDATE warmup_plans SET ${sets.join(', ')} WHERE id = ? AND status = 'running'
    AND ((? = 1 AND (? = 0 OR current_step IS NULL)) OR phase NOT IN ('create_page','warm_page'))`)
    .bind(...vals, id, Number(supportsPages),Number(body.status === 'running')).run();
  if (!result.meta.changes && body.status === 'running') throw new HttpError(409, 'Plano interrompido.');
  return json({ updated: !!result.meta.changes });
}

const pagePlanQuery = `SELECT p.*, a.page AS binding, ${profileOf('a')} AS profile_id, a.page_name AS fallback_name
  FROM warmup_plans p JOIN accounts a ON a.id=p.account_id WHERE p.id=? AND a.platform='facebook'`;

function matchesProof(p, proof) {
  return proof?.managed === true && proof.admin === true && !!proof.id && pageId(proof.id) === proof.id &&
    sameName(proof.name, p.page_name || p.fallback_name) &&
    (!p.binding?.trim() || pageId(p.binding.trim()) === proof.id || sameName(legacyPageName(p.binding),proof.name));
}

async function agentPage(request, env) {
  const body = await readJson(request);
  const p = await env.DB.prepare(pagePlanQuery).bind(parseId(body.plan_id)).first();
  const publishing = body.action === 'publish';
  if (!p || !pagePhase(p.phase) || p.status !== 'running' || p.current_step !== (publishing ? verifiedStep : pageStep) ||
      !p.profile_id || p.profile_id !== body.profile || p.phase !== body.phase ||
      p.day_current !== body.day || p.sessions_today !== body.session ||
      !sameName(body.proof?.name, p.page_name || p.fallback_name)) {
    throw new HttpError(409, 'O plano ou o perfil mudou. Verifique a Página antes de retomar.');
  }
  if (publishing) {
    if (p.phase !== 'warm_page' || !matchesProof(p, body.proof) || p.binding !== pageLink(body.proof.id)) {
      throw new HttpError(409,'Publicação bloqueada. Confira o vínculo da Página.');
    }
    return json({verified:true,id:body.proof.id});
  }
  // Revalide o plano e o vínculo na escrita. Um retorno tardio não pode
  // substituir uma Página escolhida pelo operador enquanto a aba estava aberta.
  const guard = `EXISTS (SELECT 1 FROM warmup_plans p JOIN accounts a ON a.id=p.account_id
    WHERE p.id=? AND p.account_id=? AND p.status='running' AND p.phase=? AND p.day_current=?
      AND p.sessions_today=? AND p.current_step=? AND ${profileOf('a')}=? AND a.page IS ?
      AND COALESCE(NULLIF(p.page_name,''),a.page_name) IS ?)`;
  const guardArgs = binding => [p.id,p.account_id,p.phase,p.day_current,p.sessions_today,pageStep,p.profile_id,binding,p.page_name || p.fallback_name];
  const key = 'warmup_page_submit_' + p.account_id;
  if (body.action === 'reserve') {
    if ((p.phase !== 'create_page' && !await canRepairPage(env,p)) || p.sessions_today !== 0 || p.binding?.trim()) {
      throw new HttpError(409, 'Confira a Página existente antes de retomar.');
    }
    // Persistir ANTES do clique, inclusive se o navegador ou o agente cair.
    // Só um envio deste plano bloqueia outro. A reserva de um plano encerrado
    // é substituída: se aquela Página existir com este nome, o agente já a
    // encontra antes de chegar aqui e recusa adotá-la.
    const result = await env.DB.prepare(`INSERT INTO settings(key,value,updated_at)
      SELECT ?,?,? WHERE ${guard} AND NOT EXISTS (SELECT 1 FROM warmup_sessions
        WHERE plan_id=? AND phase='create_page' AND (activities LIKE '%Clicou em criar%' OR activities LIKE '%Página criada:%'))
        AND NOT EXISTS (SELECT 1 FROM settings WHERE key=? AND value=?)
      ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`)
      .bind(key,String(p.id),Date.now(),...guardArgs(p.binding),p.id,key,String(p.id)).run();
    if (!result.meta.changes) throw new HttpError(409,'Criação anterior sem confirmação. Confira as Páginas gerenciadas e vincule o ID antes de retomar.');
    return json({reserved:true});
  }
  if (body.action !== 'verify' || !matchesProof(p,body.proof)) throw new HttpError(409,'Identidade da Página não confirmada.');
  if (!p.binding?.trim() && !await reservedBy(env,p.account_id,p.id)) {
    throw new HttpError(409,`A Página “${body.proof.name}” (ID ${body.proof.id}) já existia no perfil e não foi criada por este plano. Use outro nome ou vincule o ID em Contas.`);
  }
  const link = pageLink(body.proof.id);
  const [saved, verified] = await env.DB.batch([
    env.DB.prepare(`UPDATE accounts SET page=?,updated_at=? WHERE id=? AND ${guard}`).bind(link,Date.now(),p.account_id,...guardArgs(p.binding)),
    env.DB.prepare(`UPDATE warmup_plans SET current_step=?, step_at=? WHERE id=? AND ${guard}`)
      .bind(verifiedStep,Date.now(),p.id,...guardArgs(link)),
    env.DB.prepare(`DELETE FROM settings WHERE key=? AND EXISTS(SELECT 1 FROM accounts WHERE id=? AND page=?)`)
      .bind(key,p.account_id,link)
  ]);
  if (!saved.meta.changes || !verified.meta.changes) throw new HttpError(409,'O vínculo da Página mudou. Atualize a Central.');
  return json({verified:true,id:body.proof.id});
}

async function agentLogSession(request, env) {
  const body = await readJson(request, 192 * 1024);
  const planId = parseId(body.plan_id);
  const p = await env.DB.prepare(pagePlanQuery).bind(planId).first();
  if (!p) throw new HttpError(404, 'Plano não encontrado');
  const now = Date.now();
  const started = body.started_at || now;
  const finished = body.finished_at || now;
  let error = body.error || null;
  const day = parseId(body.day ?? p.day_current);
  const phase = body.phase || p.phase;
  if (!error && pagePhase(phase)) {
    const proof = body.page_proof;
    if (p.current_step !== verifiedStep || !matchesProof(p,proof) || p.binding !== pageLink(proof.id)
        || proof.profile !== p.profile_id || proof.session !== p.sessions_today) {
      error = 'Página não confirmada. Verifique o nome, o ID e o acesso no navegador antes de retomar.';
    } else if (phase === 'warm_page' && !['search','publication'].includes(proof.activity)) {
      error = 'Nenhuma pesquisa ou publicação confirmada na Página. Confira o histórico antes de retomar.';
    }
  }
  const count = p.sessions_today + (error ? 0 : 1);
  const dayDone = !error && count >= p.sessions_per_day;
  const done = dayDone && day >= p.day_total;
  const nextDay = dayDone && !done ? day + 1 : day;
  const nextPhase = done ? 'done' : dayDone ? phaseForDay(nextDay, p.day_total) : phase;
  const nextAt = error || done ? null : now + (dayDone ? 12 : p.interval_hours) * 3600000;

  // Uma única transação guarda a tentativa e o progresso. A chave é a hora de
  // início enviada pelo agente para este plano, inclusive em reenvios.
  const unseen = 'NOT EXISTS (SELECT 1 FROM warmup_sessions WHERE plan_id = ? AND started_at = ?)';
  // No fim do plano, a conta passa a esperar o BM, na mesma transação. Uma conta
  // bloqueada, entregue ou inativada durante o plano continua como está.
  const finishedNow = `status IN ('config','aquecendo') AND ${unseen} AND EXISTS (SELECT 1 FROM warmup_plans p
    WHERE p.id = ? AND p.account_id = accounts.id AND p.status = 'done' AND p.finished_at = ?)`;
  const ready = done ? [
    env.DB.prepare(`INSERT INTO status_history (account_id, from_status, to_status, reason, actor, at)
      SELECT id, status, 'pronta_bm', 'Aquecimento concluído', 'Agente de aquecimento', ?
      FROM accounts WHERE id = ? AND ${finishedNow}`)
      .bind(now, p.account_id, planId, started, planId, finished),
    env.DB.prepare(`UPDATE accounts SET status = 'pronta_bm', updated_at = ?, last_check = ?
      WHERE id = ? AND ${finishedNow} RETURNING dolphin_profile_id, adspower_profile_id`)
      .bind(now, now, p.account_id, planId, started, planId, finished)
  ] : [];
  // Uma falha durante a pausa mantém o plano pausado: Retomar repete a sessão.
  const [updated, ...results] = await env.DB.batch([
    env.DB.prepare(`UPDATE warmup_plans SET
        status = CASE WHEN ? THEN 'done' WHEN ? AND status = 'running' THEN 'failed' ELSE status END,
        error = ?, current_step = NULL, step_at = NULL,
        finished_at = CASE WHEN ? OR (? AND status = 'running') THEN ? END, next_session_at = ?,
        day_current = ?, phase = ?, sessions_today = ?
      WHERE id = ? AND status IN ('running','paused') AND day_current = ? AND phase = ?
        AND (? = 0 OR (current_step = ? AND EXISTS (SELECT 1 FROM accounts a WHERE a.id = warmup_plans.account_id
          AND a.page = ? AND ${profileOf('a')} = ?)))
        AND sessions_today = ? AND ${unseen}`)
      .bind(Number(done), Number(!!error), error, Number(done), Number(!!error), finished, nextAt,
        nextDay, nextPhase, dayDone && !done ? 0 : count, planId, day, phase,
        Number(!error && pagePhase(phase)), verifiedStep, p.binding, p.profile_id, p.sessions_today, planId, started),
    ...ready,
    env.DB.prepare(`INSERT INTO warmup_sessions
        (plan_id, account_id, day, phase, duration_ms, activities, error, started_at, finished_at)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${unseen}`)
      .bind(planId, p.account_id, day, phase, body.duration_ms || 0,
        body.activities ? JSON.stringify(body.activities) : null, error, started, finished, planId, started),
    // Um plano cancelado ou encerrado durante a sessão não guarda a etapa:
    // ela bloquearia um plano novo da mesma conta.
    env.DB.prepare(`UPDATE warmup_plans SET current_step = NULL, step_at = NULL
      WHERE id = ? AND status IN ('cancelled','done','failed') AND current_step IS NOT NULL`).bind(planId)
  ]);
  const logged = results[ready.length];
  if (!logged.meta.changes) return json({ duplicate: true });
  if (!updated.meta.changes) return json({ recorded: true, advanced: false });
  if (error) return json({ failed: true, day, phase });
  if (done) {
    // O AdsPower recebe o status pelo agente. Sem ele, a conta ainda usa o Dolphin.
    const account = results[1].results[0];
    if (account?.dolphin_profile_id && !account.adspower_profile_id) {
      await syncDolphinStatus(env, 'pronta_bm', [account.dolphin_profile_id]);
    }
    return json({ done: true });
  }
  return json({ next_session_at: nextAt, day: nextDay, phase: nextPhase });
}

// Executada pelo agendamento. Se o agente cair durante a sessão, a etapa
// nunca é limpa e o plano some da fila sem falhar. Sessões de Página duram
// poucos minutos e as de perfil até uma hora. A etapa de Página vira falha
// para o operador conferir o Dolphin. As demais apenas voltam para a fila.
export async function expireStalledSessions(env, now = Date.now()) {
  const [pages, others] = await env.DB.batch([
    env.DB.prepare(`UPDATE warmup_plans SET status = 'failed', current_step = NULL, step_at = NULL,
        finished_at = ?, next_session_at = NULL,
        error = 'Sessão interrompida sem relatório do agente. Confira o perfil e as Páginas no navegador antes de retomar.'
      WHERE status = 'running' AND phase IN ('create_page','warm_page') AND current_step IS NOT NULL AND step_at < ?`)
      .bind(now, now - 2 * 3600000),
    env.DB.prepare(`UPDATE warmup_plans SET current_step = NULL, step_at = NULL
      WHERE current_step IS NOT NULL AND step_at < ?
        AND NOT (status = 'running' AND phase IN ('create_page','warm_page'))`)
      .bind(now - 3 * 3600000)
  ]);
  return { failed: pages.meta.changes, released: others.meta.changes };
}

// A API do AdsPower só responde na máquina do agente. É ele quem grava lá o
// status de cada conta, como etiqueta do perfil, e confirma na rota abaixo.
async function agentStatuses(env) {
  const { results } = await env.DB.prepare(
    `SELECT id AS account_id, code, adspower_profile_id AS profile_id, status FROM accounts
     WHERE NULLIF(adspower_profile_id,'') IS NOT NULL
       AND adspower_synced IS NOT (adspower_profile_id || ':' || status)
     ORDER BY adspower_error IS NOT NULL, updated_at LIMIT 20`
  ).all();
  return json({ accounts: results, statuses: STATUS.map(({ key, label, color }) => ({ key, name: label, color })) });
}

// Se o status ou o perfil mudou durante a gravação, a conta continua pendente.
async function agentConfirmStatus(request, env) {
  const body = await readJson(request);
  const id = parseId(body.account_id);
  if (!STATUS.some(s => s.key === body.status) || typeof body.profile_id !== 'string') throw new HttpError(400, 'Status inválido');
  const error = typeof body.error === 'string' && body.error.trim() ? body.error.trim().slice(0, 300) : null;
  await env.DB.prepare(`UPDATE accounts SET adspower_error = ?,
      adspower_synced = CASE WHEN ? THEN ? ELSE adspower_synced END WHERE id = ? AND adspower_profile_id = ?`)
    .bind(error, Number(!error), `${body.profile_id}:${body.status}`, id, body.profile_id).run();
  return json({ ok: true });
}

async function agentHeartbeat(env) {
  await env.DB.prepare(
    "INSERT INTO settings (key, value, updated_at) VALUES ('warmup_agent_heartbeat', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"
  ).bind(String(Date.now()), Date.now()).run();
  return json({ ok: true });
}

// ---- router ----

export async function handleWarmup(request, env, user, url) {
  const method = request.method;
  const path = url.pathname.replace(/\/+$/, '');

  // agent routes (token auth, not Cloudflare Access)
  if (path.startsWith('/api/warmup/agent/')) {
    await verifyAgent(request, env);
    const supportsPages = request.headers.get('X-Page-Check') === '1';
    if (path === '/api/warmup/agent/next' && method === 'GET') return agentNext(env, url, supportsPages);
    if (path === '/api/warmup/agent/update' && method === 'POST') return agentUpdatePlan(request, env, supportsPages);
    if (path === '/api/warmup/agent/page' && method === 'POST' && supportsPages) return agentPage(request, env);
    if (path === '/api/warmup/agent/session' && method === 'POST') return agentLogSession(request, env);
    if (path === '/api/warmup/agent/heartbeat' && method === 'POST') return agentHeartbeat(env);
    if (path === '/api/warmup/agent/statuses' && method === 'GET') return agentStatuses(env);
    if (path === '/api/warmup/agent/statuses' && method === 'POST') return agentConfirmStatus(request, env);
    throw new HttpError(404, 'Rota do agente não encontrada');
  }

  // user routes (Cloudflare Access auth)
  if (path === '/api/warmup/plans' && method === 'GET') return listPlans(env, url);
  if (path === '/api/warmup/plans' && method === 'POST') return createPlan(request, env, user);
  if (path === '/api/warmup/plans/batch' && method === 'POST') return createPlansBatch(request, env, user);
  if (path === '/api/warmup/agent-token' && method === 'POST') return generateAgentToken(env, user);
  if (path === '/api/warmup/agent-status' && method === 'GET') return agentStatus(env);

  const m = path.match(/^\/api\/warmup\/plans\/(\d+)(\/(?:cancel|pause|resume))?$/);
  if (m) {
    const id = parseId(m[1]);
    if (!m[2] && method === 'GET') return getPlan(env, id, url.searchParams);
    if (m[2] === '/cancel' && method === 'POST') return cancelPlan(env, id);
    if (m[2] === '/pause' && method === 'POST') return pausePlan(env, id);
    if (m[2] === '/resume' && method === 'POST') return resumePlan(request, env, id);
  }

  throw new HttpError(404, 'Rota de aquecimento não encontrada');
}
