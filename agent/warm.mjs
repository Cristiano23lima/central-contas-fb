import puppeteer from 'puppeteer-core';
import browse from './routines/browse.mjs';
import facebook from './routines/facebook.mjs';
import createPage from './routines/create-page.mjs';
import warmPage from './routines/warm-page.mjs';
import createBM from './routines/create-bm.mjs';
import { rand, sleep } from './human.mjs';

const CENTRAL_URL = process.env.CENTRAL_URL;
const AGENT_TOKEN = process.env.AGENT_TOKEN;
const DOLPHIN_PORT = process.env.DOLPHIN_PORT || '3001';
const DOLPHIN_TOKEN = process.env.DOLPHIN_TOKEN;
const CF_ACCESS_CLIENT_ID = process.env.CF_ACCESS_CLIENT_ID;
const CF_ACCESS_CLIENT_SECRET = process.env.CF_ACCESS_CLIENT_SECRET;
const POLL_INTERVAL = 30000;

if (!CENTRAL_URL || !AGENT_TOKEN) {
  console.error('Defina CENTRAL_URL e AGENT_TOKEN no .env');
  process.exit(1);
}

const dolphinUrl = `http://localhost:${DOLPHIN_PORT}/v1.0`;

async function centralApi(method, path, body) {
  const url = `${CENTRAL_URL}${path}`;
  const headers = { 'Authorization': `Bearer ${AGENT_TOKEN}`, 'Content-Type': 'application/json' };
  if (CF_ACCESS_CLIENT_ID) headers['CF-Access-Client-Id'] = CF_ACCESS_CLIENT_ID;
  if (CF_ACCESS_CLIENT_SECRET) headers['CF-Access-Client-Secret'] = CF_ACCESS_CLIENT_SECRET;
  const init = { method, headers };
  if (body) init.body = JSON.stringify(body);
  const res = await fetch(url, init);
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Central ${res.status}: ${text.slice(0, 200)}`);
  }
  return res.json();
}

async function dolphinApi(method, path, body) {
  const url = `${dolphinUrl}${path}`;
  const init = { method, headers: { 'Content-Type': 'application/json' } };
  if (body) init.body = JSON.stringify(body);
  const res = await fetch(url, init);
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Dolphin ${res.status}: ${text.slice(0, 200)}`);
  }
  return res.json();
}

async function loginDolphin() {
  if (!DOLPHIN_TOKEN) {
    console.warn('DOLPHIN_TOKEN não definido, pulando login local');
    return;
  }
  try {
    await dolphinApi('POST', '/auth/login-with-token', { token: DOLPHIN_TOKEN });
    console.log('Dolphin login OK');
  } catch (e) {
    console.warn('Dolphin login falhou (pode já estar autenticado):', e.message);
  }
}

async function startProfile(profileId) {
  const data = await dolphinApi('GET', `/browser_profiles/${profileId}/start?automation=1`);
  const auto = data.automation;
  if (!auto || !auto.port) throw new Error('Resposta sem porta de automação');
  return { port: auto.port, wsEndpoint: auto.wsEndpoint };
}

async function stopProfile(profileId) {
  try {
    await dolphinApi('GET', `/browser_profiles/${profileId}/stop`);
  } catch (e) {
    console.warn(`Erro ao parar perfil ${profileId}:`, e.message);
  }
}

async function runSession(plan) {
  const sessionStart = Date.now();
  const report = [];
  let error = null;

  console.log(`\n== Sessão: ${plan.code} · Fase: ${plan.phase} · Dia ${plan.day_current}/${plan.day_total} ==`);

  await centralApi('POST', '/api/warmup/agent/update', {
    plan_id: plan.id,
    current_step: `Iniciando perfil (${plan.phase})`,
    status: 'running'
  });

  let browser;
  try {
    const { port, wsEndpoint } = await startProfile(plan.dolphin_profile_id);
    const wsUrl = `ws://127.0.0.1:${port}${wsEndpoint}`;
    console.log(`Conectando: ${wsUrl}`);

    browser = await puppeteer.connect({ browserWSEndpoint: wsUrl, defaultViewport: null });
    const pages = await browser.pages();
    const page = pages[0] || await browser.newPage();

    const duration = rand(plan.session_min_ms, plan.session_max_ms);
    const deadline = Date.now() + duration;
    console.log(`Duração alvo: ${Math.round(duration / 60000)} min`);

    // execute routine based on phase
    if (plan.phase === 'warm_profile') {
      await centralApi('POST', '/api/warmup/agent/update', { plan_id: plan.id, current_step: 'Navegando sites' });
      await browse(page, plan, report);
      if (Date.now() < deadline) {
        await centralApi('POST', '/api/warmup/agent/update', { plan_id: plan.id, current_step: 'Facebook' });
        await facebook(page, plan, report);
      }
    } else if (plan.phase === 'create_page') {
      await centralApi('POST', '/api/warmup/agent/update', { plan_id: plan.id, current_step: 'Criando página' });
      const pageUrl = await createPage(page, plan, report);
      if (pageUrl) {
        report.push(`Página criada: ${pageUrl}`);
      }
      if (Date.now() < deadline) {
        await browse(page, plan, report);
      }
    } else if (plan.phase === 'warm_page') {
      await centralApi('POST', '/api/warmup/agent/update', { plan_id: plan.id, current_step: 'Aquecendo página' });
      await warmPage(page, plan, report);
      if (Date.now() < deadline) {
        await browse(page, plan, report);
      }
    } else if (plan.phase === 'create_bm') {
      await centralApi('POST', '/api/warmup/agent/update', { plan_id: plan.id, current_step: 'Criando BM' });
      const bmUrl = await createBM(page, plan, report);
      if (bmUrl) {
        report.push(`BM criado: ${bmUrl}`);
      }
      if (Date.now() < deadline) {
        await browse(page, plan, report);
      }
    }

    // fill remaining time with browsing
    while (Date.now() < deadline) {
      await centralApi('POST', '/api/warmup/agent/update', { plan_id: plan.id, current_step: 'Navegando' });
      await browse(page, plan, report);
      await sleep(rand(5000, 15000));
    }

  } catch (e) {
    error = e.message;
    report.push(`ERRO: ${error}`);
    console.error('Sessão falhou:', e);
  } finally {
    if (browser) {
      try { await browser.disconnect(); } catch { /* ok */ }
    }
    await stopProfile(plan.dolphin_profile_id);
  }

  const sessionEnd = Date.now();

  // log session to central
  try {
    await centralApi('POST', '/api/warmup/agent/session', {
      plan_id: plan.id,
      day: plan.day_current,
      phase: plan.phase,
      duration_ms: sessionEnd - sessionStart,
      activities: report,
      error,
      started_at: sessionStart,
      finished_at: sessionEnd
    });
  } catch (e) {
    console.error('Erro ao registrar sessão:', e.message);
  }

  if (error) {
    await centralApi('POST', '/api/warmup/agent/update', {
      plan_id: plan.id,
      status: 'failed',
      error,
      current_step: null
    }).catch(() => {});
  } else {
    await centralApi('POST', '/api/warmup/agent/update', {
      plan_id: plan.id,
      current_step: null
    }).catch(() => {});
  }

  console.log(`== Sessão concluída: ${report.length} atividades, ${Math.round((sessionEnd - sessionStart) / 60000)} min ==`);
}

async function heartbeat() {
  try {
    await centralApi('POST', '/api/warmup/agent/heartbeat', {});
  } catch (e) {
    console.warn('Heartbeat falhou:', e.message);
  }
}

async function main() {
  console.log('Agente de aquecimento iniciando...');
  console.log(`Central: ${CENTRAL_URL}`);
  console.log(`Dolphin: localhost:${DOLPHIN_PORT}`);

  await loginDolphin();
  await heartbeat();

  let running = true;
  process.on('SIGINT', () => { running = false; console.log('\nParando...'); });
  process.on('SIGTERM', () => { running = false; });

  while (running) {
    try {
      await heartbeat();
      const { plan } = await centralApi('GET', '/api/warmup/agent/next');
      if (plan) {
        await runSession(plan);
      } else {
        console.log(`[${new Date().toLocaleTimeString()}] Nenhuma sessão pendente. Esperando ${POLL_INTERVAL / 1000}s...`);
      }
    } catch (e) {
      console.error('Erro no loop:', e.message);
    }
    if (running) await sleep(POLL_INTERVAL);
  }

  console.log('Agente parado.');
}

main().catch((e) => { console.error('Fatal:', e); process.exit(1); });
