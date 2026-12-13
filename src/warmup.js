import { encryptSecret, decryptSecret } from './crypto.js';

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

async function readJson(request) {
  const text = await request.text();
  if (text.length > 64 * 1024) throw new HttpError(413, 'Pedido grande demais');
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

function phaseForDay(day, dayTotal) {
  if (dayTotal <= 7) {
    if (day <= 4) return 'warm_profile';
    if (day <= 5) return 'create_page';
    if (day <= 6) return 'warm_page';
    return 'create_bm';
  }
  if (dayTotal <= 14) {
    if (day <= 7) return 'warm_profile';
    if (day <= 8) return 'create_page';
    if (day <= 12) return 'warm_page';
    return 'create_bm';
  }
  // 21
  if (day <= 10) return 'warm_profile';
  if (day <= 11) return 'create_page';
  if (day <= 18) return 'warm_page';
  return 'create_bm';
}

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

async function listPlans(env, url) {
  const status = url.searchParams.get('status');
  const accountId = url.searchParams.get('account_id');
  let sql = `SELECT p.*, a.code AS account_code, a.name AS account_name
             FROM warmup_plans p JOIN accounts a ON a.id = p.account_id WHERE 1=1`;
  const params = [];
  if (status) { sql += ' AND p.status = ?'; params.push(status); }
  if (accountId) { sql += ' AND p.account_id = ?'; params.push(Number(accountId)); }
  sql += ' ORDER BY p.created_at DESC';
  const { results } = await env.DB.prepare(sql).bind(...params).all();
  return json({ plans: results });
}

async function createPlan(request, env, user) {
  const body = await readJson(request);
  const ids = Array.isArray(body.account_ids) ? body.account_ids.map(Number).filter(Number.isFinite) : [parseId(body.account_id)];
  if (!ids.length) throw new HttpError(400, 'Selecione ao menos uma conta');

  const dayTotal = [7, 14, 21].includes(body.day_total) ? body.day_total : 7;
  const sessionsPerDay = Math.min(3, Math.max(1, Number(body.sessions_per_day) || 2));
  const sessionMinMs = body.session_min_ms || 1800000;
  const sessionMaxMs = body.session_max_ms || 2700000;
  const intervalHours = Math.min(12, Math.max(1, Number(body.interval_hours) || 4));
  const pageName = body.page_name || null;
  const pageCategory = body.page_category || null;
  const bmName = body.bm_name || null;
  const now = Date.now();

  const created = [];
  for (const id of ids) {
    const account = await env.DB.prepare('SELECT id, dolphin_profile_id FROM accounts WHERE id = ?').bind(id).first();
    if (!account) continue;
    const existing = await env.DB.prepare("SELECT id FROM warmup_plans WHERE account_id = ? AND status IN ('pending','running','paused')").bind(id).first();
    if (existing) continue;

    const pn = pageName || (await env.DB.prepare('SELECT page_name FROM accounts WHERE id = ?').bind(id).first())?.page_name || null;
    const pc = pageCategory || (await env.DB.prepare('SELECT page_category FROM accounts WHERE id = ?').bind(id).first())?.page_category || null;
    const bn = bmName || (await env.DB.prepare('SELECT bm_name FROM accounts WHERE id = ?').bind(id).first())?.bm_name || null;

    const row = await env.DB.prepare(
      `INSERT INTO warmup_plans (account_id, day_total, sessions_per_day, session_min_ms, session_max_ms,
       interval_hours, page_name, page_category, bm_name, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`
    ).bind(id, dayTotal, sessionsPerDay, sessionMinMs, sessionMaxMs, intervalHours, pn, pc, bn, user, now).first();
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
    const account = await env.DB.prepare('SELECT id FROM accounts WHERE code = ?').bind(code).first();
    if (!account) { skipped.push({ code, reason: 'Conta não encontrada' }); continue; }
    const existing = await env.DB.prepare("SELECT id FROM warmup_plans WHERE account_id = ? AND status IN ('pending','running','paused')").bind(account.id).first();
    if (existing) { skipped.push({ code, reason: 'Já tem plano ativo' }); continue; }

    const pn = String(r.page_name || '').trim() || null;
    const pc = String(r.page_category || '').trim() || null;

    if (pn) await env.DB.prepare('UPDATE accounts SET page_name = ? WHERE id = ?').bind(pn, account.id).run();
    if (pc) await env.DB.prepare('UPDATE accounts SET page_category = ? WHERE id = ?').bind(pc, account.id).run();

    const row = await env.DB.prepare(
      `INSERT INTO warmup_plans (account_id, day_total, page_name, page_category, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?) RETURNING id`
    ).bind(account.id, dayTotal, pn, pc, user, now).first();
    created.push({ id: row.id, account_id: account.id, code });
  }
  return json({ created, skipped });
}

async function getPlan(env, id) {
  const plan = await env.DB.prepare(
    `SELECT p.*, a.code AS account_code, a.name AS account_name, a.dolphin_profile_id
     FROM warmup_plans p JOIN accounts a ON a.id = p.account_id WHERE p.id = ?`
  ).bind(id).first();
  if (!plan) throw new HttpError(404, 'Plano não encontrado');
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

async function resumePlan(env, id) {
  const res = await env.DB.prepare(
    "UPDATE warmup_plans SET status = 'pending', next_session_at = NULL WHERE id = ? AND status = 'paused'"
  ).bind(id).run();
  if (!res.meta.changes) throw new HttpError(404, 'Plano não encontrado ou não está pausado');
  return json({ resumed: true });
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

async function agentNext(env) {
  const now = Date.now();
  const startOfDay = now - (now % 86400000);

  const plan = await env.DB.prepare(
    `SELECT p.*, a.code, a.name AS account_name, a.dolphin_profile_id, a.proxy,
            a.page_name AS acct_page_name, a.page_category AS acct_page_category,
            a.bm_name AS acct_bm_name, a.fb_email, a.page
     FROM warmup_plans p
     JOIN accounts a ON a.id = p.account_id
     WHERE p.status IN ('pending', 'running')
       AND (p.next_session_at IS NULL OR p.next_session_at <= ?)
     ORDER BY p.next_session_at ASC, p.created_at ASC
     LIMIT 1`
  ).bind(now).first();

  if (!plan) return json({ plan: null });

  if (!plan.dolphin_profile_id) {
    await env.DB.prepare("UPDATE warmup_plans SET status = 'failed', error = 'Conta sem perfil no Dolphin' WHERE id = ?").bind(plan.id).run();
    return json({ plan: null });
  }

  // new day check
  if (plan.started_at && plan.started_at < startOfDay && plan.sessions_today > 0) {
    const newDay = plan.day_current + 1;
    const phase = phaseForDay(newDay, plan.day_total);
    if (newDay > plan.day_total) {
      await env.DB.prepare("UPDATE warmup_plans SET status = 'done', phase = 'done', finished_at = ? WHERE id = ?").bind(now, plan.id).run();
      return json({ plan: null });
    }
    await env.DB.prepare('UPDATE warmup_plans SET day_current = ?, phase = ?, sessions_today = 0 WHERE id = ?').bind(newDay, phase, plan.id).run();
    plan.day_current = newDay;
    plan.phase = phase;
    plan.sessions_today = 0;
  }

  if (plan.sessions_today >= plan.sessions_per_day) return json({ plan: null });

  // first session ever
  if (!plan.started_at) {
    await env.DB.prepare("UPDATE warmup_plans SET status = 'running', started_at = ?, day_current = 1 WHERE id = ?").bind(now, plan.id).run();
    plan.day_current = 1;
    plan.phase = phaseForDay(1, plan.day_total);
    await env.DB.prepare('UPDATE warmup_plans SET phase = ? WHERE id = ?').bind(plan.phase, plan.id).run();
  }

  return json({
    plan: {
      id: plan.id,
      account_id: plan.account_id,
      code: plan.code,
      account_name: plan.account_name,
      dolphin_profile_id: plan.dolphin_profile_id,
      proxy: plan.proxy,
      phase: plan.phase,
      day_current: plan.day_current,
      day_total: plan.day_total,
      sessions_today: plan.sessions_today,
      sessions_per_day: plan.sessions_per_day,
      session_min_ms: plan.session_min_ms,
      session_max_ms: plan.session_max_ms,
      interval_hours: plan.interval_hours,
      page_name: plan.page_name || plan.acct_page_name,
      page_category: plan.page_category || plan.acct_page_category,
      bm_name: plan.bm_name || plan.acct_bm_name,
      fb_email: plan.fb_email,
      page_url: plan.page
    }
  });
}

async function agentUpdatePlan(request, env) {
  const body = await readJson(request);
  const id = parseId(body.plan_id);
  const sets = [];
  const vals = [];

  if (body.current_step !== undefined) { sets.push('current_step = ?'); vals.push(body.current_step); }
  if (body.status) { sets.push('status = ?'); vals.push(body.status); }
  if (body.error !== undefined) { sets.push('error = ?'); vals.push(body.error); }
  if (body.phase) { sets.push('phase = ?'); vals.push(body.phase); }
  if (body.sessions_today !== undefined) { sets.push('sessions_today = ?'); vals.push(body.sessions_today); }
  if (body.day_current !== undefined) { sets.push('day_current = ?'); vals.push(body.day_current); }
  if (body.next_session_at !== undefined) { sets.push('next_session_at = ?'); vals.push(body.next_session_at); }
  if (body.finished_at) { sets.push('finished_at = ?'); vals.push(body.finished_at); }

  if (!sets.length) throw new HttpError(400, 'Nada para atualizar');
  await env.DB.prepare(`UPDATE warmup_plans SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, id).run();
  return json({ updated: true });
}

async function agentLogSession(request, env) {
  const body = await readJson(request);
  const planId = parseId(body.plan_id);
  const plan = await env.DB.prepare('SELECT account_id FROM warmup_plans WHERE id = ?').bind(planId).first();
  if (!plan) throw new HttpError(404, 'Plano não encontrado');

  await env.DB.prepare(
    `INSERT INTO warmup_sessions (plan_id, account_id, day, phase, duration_ms, activities, error, started_at, finished_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    planId, plan.account_id,
    body.day || 0, body.phase || 'warm_profile',
    body.duration_ms || 0,
    body.activities ? JSON.stringify(body.activities) : null,
    body.error || null,
    body.started_at || Date.now(),
    body.finished_at || Date.now()
  ).run();

  // advance plan
  const now = Date.now();
  const p = await env.DB.prepare('SELECT * FROM warmup_plans WHERE id = ?').bind(planId).first();
  const newSessionsToday = (p.sessions_today || 0) + 1;
  const dayDone = newSessionsToday >= p.sessions_per_day;
  let newDay = p.day_current;
  let newPhase = p.phase;
  let nextSessionAt = null;

  if (dayDone) {
    newDay = p.day_current + 1;
    if (newDay > p.day_total) {
      await env.DB.prepare("UPDATE warmup_plans SET status = 'done', phase = 'done', sessions_today = ?, finished_at = ? WHERE id = ?")
        .bind(newSessionsToday, now, planId).run();
      return json({ done: true });
    }
    newPhase = phaseForDay(newDay, p.day_total);
    nextSessionAt = now + 12 * 3600000;
  } else {
    nextSessionAt = now + p.interval_hours * 3600000;
  }

  await env.DB.prepare(
    'UPDATE warmup_plans SET sessions_today = ?, day_current = ?, phase = ?, next_session_at = ? WHERE id = ?'
  ).bind(dayDone ? 0 : newSessionsToday, newDay, newPhase, nextSessionAt, planId).run();

  return json({ next_session_at: nextSessionAt, day: newDay, phase: newPhase });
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
    if (path === '/api/warmup/agent/next' && method === 'GET') return agentNext(env);
    if (path === '/api/warmup/agent/update' && method === 'POST') return agentUpdatePlan(request, env);
    if (path === '/api/warmup/agent/session' && method === 'POST') return agentLogSession(request, env);
    if (path === '/api/warmup/agent/heartbeat' && method === 'POST') return agentHeartbeat(env);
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
    if (!m[2] && method === 'GET') return getPlan(env, id);
    if (m[2] === '/cancel' && method === 'POST') return cancelPlan(env, id);
    if (m[2] === '/pause' && method === 'POST') return pausePlan(env, id);
    if (m[2] === '/resume' && method === 'POST') return resumePlan(env, id);
  }

  throw new HttpError(404, 'Rota de aquecimento não encontrada');
}
