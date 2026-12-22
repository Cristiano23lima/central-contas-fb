import puppeteer from 'puppeteer-core';
import { pathToFileURL } from 'node:url';
import { createReport } from './history.mjs';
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
const MAX_CONCURRENT = Math.max(1, Math.min(10, Number(process.env.MAX_CONCURRENT) || 3));
const POLL_INTERVAL = 30000;

const dolphinUrl = `http://localhost:${DOLPHIN_PORT}/v1.0`;

async function centralApi(method, path, body) {
  const url = `${CENTRAL_URL}${path}`;
  const headers = { 'Authorization': `Bearer ${AGENT_TOKEN}`, 'Content-Type': 'application/json' };
  if (CF_ACCESS_CLIENT_ID) headers['CF-Access-Client-Id'] = CF_ACCESS_CLIENT_ID;
  if (CF_ACCESS_CLIENT_SECRET) headers['CF-Access-Client-Secret'] = CF_ACCESS_CLIENT_SECRET;
  const init = { method, headers };
  headers['X-Page-Check'] = '1';
  if (path === '/api/warmup/agent/session') init.signal = AbortSignal.timeout(30000);
  if (path === '/api/warmup/agent/heartbeat') init.signal = AbortSignal.timeout(15000);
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
  if (path.endsWith('/stop')) init.signal = AbortSignal.timeout(90000);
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

// O relatório usa o mesmo started_at em cada envio. Uma falha de rede não
// deve fazer o agente abrir o perfil novamente para repetir a sessão.
const pendingReports = new Map();

async function sendSessionReport(payload, send = centralApi) {
  try {
    const result = await send('POST', '/api/warmup/agent/session', payload);
    if (!(result?.done || result?.failed || result?.duplicate || result?.recorded || result?.next_session_at)) {
      throw new Error('Resposta da Central sem confirmação do registro');
    }
    pendingReports.delete(payload.plan_id);
    return result;
  } catch (e) {
    pendingReports.set(payload.plan_id, payload);
    console.error(`Plano #${payload.plan_id} suspenso neste agente até a Central receber o relatório:`, e.message);
    return null;
  }
}

export async function flushPendingReports(send = centralApi) {
  await Promise.all([...pendingReports.values()].map(payload => sendSessionReport(payload, send)));
  return pendingReports.size;
}

// A Central informa o AdsPower nas contas migradas. Sem essa informação,
// inclusive numa Central antiga, o perfil continua sendo o do Dolphin.
// Este bloco é instalado sozinho na VPS: leia o ambiente aqui dentro.
export function browserProfile(plan) {
  return plan.browser_provider === 'adspower'
    ? { provider: 'adspower', id: plan.browser_profile_id, name: 'AdsPower' }
    : { provider: 'dolphin', id: plan.dolphin_profile_id, name: 'Dolphin' };
}

// A instalação guarda a chave num arquivo que só o root lê. Lida a cada
// chamada, uma troca de chave vale sem reiniciar o agente.
async function adsPowerKey() {
  if (process.env.ADSPOWER_API_KEY) return process.env.ADSPOWER_API_KEY;
  const { readFile } = await import('node:fs/promises');
  const text = await readFile(process.env.ADSPOWER_KEY_FILE || '/etc/adspower/chave', 'utf8').catch(() => '');
  return text.match(/^ADSPOWER_API_KEY='([^']+)'\r?$/m)?.[1];
}

// Recusas que o operador resolve, explicadas para ele. A original traz o
// e-mail de quem está com o perfil aberto.
function adsPowerRefusal(status, message) {
  if (/is being used by/i.test(message)) {
    return 'Perfil aberto em outro computador ou por outra pessoa no AdsPower. Feche lá antes de retomar.';
  }
  if (/api.?key/i.test(message)) {
    return 'O AdsPower da VPS recusou a chave. Se ela foi trocada, rode "node scripts/adspower-vps.mjs" no computador e digite a nova.';
  }
  return `AdsPower recusou o pedido (${status}): ${message.slice(0, 200)}`;
}

export async function adsPowerRequest(path, body, wait = sleep) {
  const address = (process.env.ADSPOWER_URL || 'http://127.0.0.1:50325').replace(/\/+$/, '');
  const headers = { 'Content-Type': 'application/json' };
  // Com a verificação de segurança da API local ligada, toda chamada exige a chave.
  const key = await adsPowerKey();
  if (key) headers.Authorization = `Bearer ${key}`;
  let res;
  for (let attempt = 1; !res; attempt++) {
    try {
      res = await fetch(address + path, {
        method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(180000)
      });
    } catch (e) {
      // Ao se atualizar, ou quando a VPS liga, o AdsPower recusa conexões por
      // alguns segundos. O pedido nem chegou a ele, então pode ser repetido.
      if (e?.cause?.code === 'ECONNREFUSED' && attempt <= 24) {
        await wait(5000);
        continue;
      }
      const reason = e?.name === 'TimeoutError' ? 'não respondeu em 3 minutos' : 'não respondeu';
      throw new Error(`AdsPower ${reason} em ${address}. Confira se o aplicativo está aberto e conectado na VPS.`, { cause: e });
    }
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || data?.code !== 0) throw new Error(adsPowerRefusal(res.status, String(data?.msg ?? 'sem resposta')));
  return data;
}

// A API local aceita poucas chamadas por segundo. Sessões simultâneas
// entram em fila, com um segundo entre uma chamada e a seguinte.
let adsPowerQueue = Promise.resolve();
export function adsPowerApi(path, body, request = adsPowerRequest) {
  const call = adsPowerQueue.then(() => request(path, body));
  adsPowerQueue = call.catch(() => {}).then(() => new Promise(resolve => setTimeout(resolve, 1000)));
  return call;
}

// A recusa do AdsPower pode citar o proxy. Nada dele vai para o histórico nem
// para o log da VPS.
function withoutProxy(ads, proxy) {
  const values = [proxy?.host, proxy?.login, proxy?.password].filter(value => value?.length > 2);
  return async (path, body) => {
    try { return await ads(path, body); } catch (e) {
      const message = values.reduce((text, value) => text.replaceAll(value, '…'), e.message);
      throw message === e.message ? e : new Error(message);
    }
  };
}

// Uma conta nunca abre com o IP da VPS. O proxy salvo na Central vale sobre o
// do AdsPower e entra no perfil antes da abertura. Devolve se houve troca.
async function prepareProxy(id, proxy, ads) {
  const read = async () => {
    const { data } = await ads('/api/v2/browser-profile/list', { profile_id: [id] });
    const found = data?.list?.find(row => row.profile_id === id);
    if (!found) throw new Error('Perfil não encontrado no AdsPower. Confira o ID do perfil na Central.');
    return found;
  };
  const found = await read();
  const current = found.user_proxy_config;
  if (!proxy) {
    // Um proxy da lista do AdsPower pode aparecer só pelo número dele.
    const listed = !['', '0'].includes(String(found.fbcc_proxy_acc_id ?? ''));
    const provider = !['', 'no_proxy', 'other'].includes(current?.proxy_soft || '');
    if (current?.proxy_host || listed || provider) return false;
    throw new Error('Perfil sem proxy no AdsPower. Salve o proxy desta conta na Central antes de retomar.');
  }
  const wanted = {
    proxy_soft: 'other', proxy_type: proxy.type, proxy_host: proxy.host, proxy_port: String(proxy.port),
    proxy_user: proxy.login || '', proxy_password: proxy.password || ''
  };
  // Só o endereço vem sempre. Compare os outros campos quando vierem.
  const address = config => [config?.proxy_type ?? wanted.proxy_type, config?.proxy_host, config?.proxy_port].join(' ').toLowerCase();
  const same = (config, ...fields) => address(config) === address(wanted) &&
    fields.every(field => config[field] == null || String(config[field]) === wanted[field]);
  if (same(current, 'proxy_user', 'proxy_password')) return false;
  // A rota nova exige a configuração inteira do navegador. Esta troca só o proxy.
  await ads('/api/v1/user/update', { user_id: id, user_proxy_config: wanted });
  // A senha pode voltar escondida. Confira o endereço e o usuário.
  if (!same((await read()).user_proxy_config, 'proxy_user')) {
    throw new Error('O AdsPower não gravou o proxy salvo na Central. Confira o perfil no AdsPower antes de retomar.');
  }
  return true;
}

// O AdsPower baixa e atualiza o navegador dele sozinho, e enquanto isso recusa
// a abertura. O perfil está bem: peça o download e espere, sem falhar o plano.
async function startAdsProfile(id, ads, wait) {
  // Sem a página de teste do proxy e sem as abas da sessão anterior.
  const body = { profile_id: id, last_opened_tabs: '0', proxy_detection: '0' };
  for (let attempt = 1; ; attempt++) {
    try { return await ads('/api/v2/browser-profile/start', body); } catch (e) {
      const version = /SunBrowser (\d+) (?:is (?:updating|being installed|not ready)|automatic update failed)/i.exec(e.message)?.[1];
      if (!version) throw e;
      if (attempt >= 40) {
        throw new Error(`O AdsPower não terminou de baixar o navegador dele (versão ${version}) em 10 minutos. Confira a VPS antes de retomar.`, { cause: e });
      }
      // Com o download em andamento, este pedido só informa o progresso.
      await ads('/api/v2/browser-profile/download-kernel', { kernel_type: 'Chrome', kernel_version: version }).catch(() => {});
      await wait(15000);
    }
  }
}

// "opened" indica um perfil que precisa ser fechado, mesmo se a conexão falhar.
export async function openBrowserProfile(plan, local = dolphinApi, ads = adsPowerApi, wait = sleep) {
  const profile = browserProfile(plan);
  if (!profile.id) throw new Error(`Conta sem perfil no ${profile.name}. Vincule o perfil na Central.`);
  if (profile.provider === 'adspower') {
    const request = withoutProxy(ads, plan.proxy);
    const note = await prepareProxy(profile.id, plan.proxy, request) ? 'Proxy salvo na Central colocado no AdsPower antes da abertura.' : null;
    const { data } = await startAdsProfile(profile.id, request, wait);
    const ws = data?.ws?.puppeteer;
    return { ...profile, opened: true, note, ws: /^wss?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(ws || '') ? ws : null };
  }
  const data = await local('GET', `/browser_profiles/${profile.id}/start?automation=1`);
  const { port, wsEndpoint } = data?.automation || {};
  const opened = data?.success === true || (data?.success !== false && !!port);
  return { ...profile, opened, ws: opened && port ? `ws://127.0.0.1:${port}${wsEndpoint}` : null };
}

export async function closeBrowserProfile(plan, local = dolphinApi, ads = adsPowerApi) {
  const { provider, id } = browserProfile(plan);
  if (provider === 'adspower') return ads('/api/v2/browser-profile/stop', { profile_id: id });
  const result = await local('GET', `/browser_profiles/${id}/stop`);
  if (result?.success !== true) throw new Error('Resposta sem confirmação de fechamento');
  return result;
}

// A API do AdsPower não documenta como devolve as etiquetas. A gravação troca a
// lista inteira do perfil: sem reconhecer as atuais, não grave nada.
function readTag(entry, known = []) {
  const id = entry?.id ?? entry?.tag_id;
  const name = entry?.name ?? entry?.tag_name;
  if (id != null && typeof name === 'string') return { id: String(id), name };
  const tag = known.find(t => t.id === String(id ?? entry) || t.name === (name ?? entry));
  if (tag) return tag;
  const format = entry && typeof entry === 'object' ? Object.keys(entry).join(', ') : typeof entry;
  throw new Error(`O AdsPower devolveu as etiquetas em formato desconhecido (${format.slice(0, 120)}). O perfil não foi alterado.`);
}

const sameTag = (a, b) => a.name.trim().toLowerCase() === b.name.trim().toLowerCase();

// Troca só as etiquetas com nome de status. As criadas pela equipe continuam.
async function setStatusTag(id, wanted, statuses, ads) {
  const listTags = async () => {
    const tags = [];
    for (let page = 1; page <= 20; page++) {
      const { data } = await ads('/api/v2/browser-tags/list', { limit: 200, page });
      const rows = [data?.list ?? data ?? []].flat();
      tags.push(...rows.map(row => readTag(row)));
      if (rows.length < 200) break;
    }
    return tags;
  };
  let known = await listTags();
  if (!known.some(tag => sameTag(tag, wanted))) {
    await ads('/api/v2/browser-tags/create', { tags: [{ name: wanted.name, color: wanted.color }] });
    known = await listTags();
  }
  const tag = known.find(t => sameTag(t, wanted));
  if (!tag) throw new Error(`O AdsPower não criou a etiqueta “${wanted.name}”.`);

  // Devolve null quando a resposta não traz o campo de etiquetas.
  const read = async () => {
    const { data } = await ads('/api/v2/browser-profile/list', { profile_id: [id] });
    const found = data?.list?.find(row => row.profile_id === id);
    if (!found) throw new Error('Perfil não encontrado no AdsPower. Confira o ID do perfil na Central.');
    let tags = found.profile_tags;
    if (tags === undefined) return null;
    if (typeof tags === 'string') {
      try { tags = JSON.parse(tags); } catch { tags = tags.split(',').map(text => text.trim()).filter(Boolean); }
    }
    return [tags ?? []].flat().map(entry => readTag(entry, known));
  };
  const current = await read();
  const others = (current ?? []).filter(t => !statuses.some(status => sameTag(t, status)));
  if (current?.some(t => t.id === tag.id) && current.length === others.length + 1) return;
  await ads('/api/v2/browser-profile/update', {
    profile_id: id, profile_tag_ids: [...others, tag].map(t => t.id),
    // 1 troca a lista e 2 acrescenta. Sem ver as atuais, só acrescente.
    tags_update_type: current ? '1' : '2'
  });
  if (!(await read())?.some(t => t.id === tag.id)) throw new Error('O AdsPower não confirmou a etiqueta no perfil.');
}

// Leva ao AdsPower o status que mudou na Central. Uma falha fica visível na
// conta e espera dez minutos, para não atrasar a fila de sessões a cada volta.
const statusRetry = new Map();
export async function syncAdsPowerStatus(send = centralApi, ads = adsPowerApi, now = Date.now()) {
  if (statusRetry.get('adspower') > now) return;
  // Uma Central antiga não tem esta rota. As outras falhas aparecem no loop.
  const pending = await send('GET', '/api/warmup/agent/statuses').catch(() => null);
  for (const { account_id, code, profile_id, status } of pending?.accounts ?? []) {
    const key = `${profile_id}:${status}`;
    if (statusRetry.get(key) > now) continue;
    let error = null, offline = false;
    try {
      await setStatusTag(profile_id, pending.statuses.find(s => s.key === status), pending.statuses, ads);
      statusRetry.delete(key);
      console.log(`${code}: status "${status}" gravado no AdsPower`);
    } catch (e) {
      error = e.message;
      // Só a falta de resposta do aplicativo traz a causa. Ela vale para todas as contas.
      offline = !!e.cause;
      statusRetry.set(offline ? 'adspower' : key, now + 600000);
      console.warn(`${code}: status não gravado no AdsPower:`, error);
    }
    await send('POST', '/api/warmup/agent/statuses', { account_id, profile_id, status, error })
      .catch(e => console.warn('Status do AdsPower não confirmado na Central:', e.message));
    if (offline) return;
  }
}

// As rotinas citam o Dolphin. Numa conta do AdsPower, seguir esse aviso
// deixaria o mesmo login aberto em dois navegadores.
function forBrowser(texts, name) {
  return name === 'Dolphin' ? texts : JSON.parse(JSON.stringify(texts).replaceAll('Dolphin', name));
}

export async function finishSession({ plan, report, sessionStart, error, browser, opened },
  local = dolphinApi, send = centralApi, ads = adsPowerApi) {
  if (browser) {
    try { await browser.disconnect(); } catch { /* o fechamento é feito pela API local */ }
  }
  const { name } = browserProfile(plan);
  if (opened) {
    try {
      await closeBrowserProfile(plan, local, ads);
      report.push(`${name} confirmou o fechamento. Confira a sincronização antes de trocar de dispositivo.`);
    } catch (e) {
      console.error(`Plano #${plan.id}, falha ao encerrar o perfil:`, e.message);
      error = `Fechamento não confirmado pelo ${name}. Confira o perfil na VPS e a sincronização antes de retomar.`;
      report.push(error, 'error');
    }
  } else {
    error ||= `Abertura do perfil não confirmada. Confira o ${name} na VPS.`;
  }

  const finished = Date.now();
  const result = await sendSessionReport({
    plan_id: plan.id, day: plan.day_current, phase: plan.phase,
    page_proof: plan.page_proof,
    duration_ms: finished - sessionStart, ...forBrowser({ activities: report.serialize(), error }, name),
    started_at: sessionStart, finished_at: finished
  }, send);
  if (result) {
    const state = error || result.failed ? 'Sessão com falha' : result.done ? 'Plano concluído' : 'Sessão registrada';
    console.log(`== ${plan.code} · ${state} · ${Math.round((finished - sessionStart) / 60000)} min ==`);
  }
  return result;
}

export async function runPageStage(page, plan, report, send = centralApi) {
  if (plan.page_check !== 1) throw Error('Atualize a Central antes de executar a etapa de Página.');
  const profile = browserProfile(plan).id;
  const session = plan.sessions_today;
  const check = await send('POST','/api/warmup/agent/update',{plan_id:plan.id,current_step:'Verificando Página'});
  if (!check?.updated) throw Error('Plano interrompido antes da verificação da Página.');
  const authorize = async (action, evidence) => {
    const result = await send('POST','/api/warmup/agent/page',{
      action, proof:evidence, plan_id:plan.id, profile, session, phase:plan.phase, day:plan.day_current
    });
    if (action === 'reserve' ? !result?.reserved : !result?.verified || result.id !== evidence.id) {
      throw Error('A Central não confirmou a etapa de Página.');
    }
  };
  const proof = await createPage(page,plan,report,authorize);
  plan.page_proof = {...proof,profile,session};
  if (plan.phase === 'warm_page') plan.page_proof.activity = await warmPage(page,plan,report,proof,authorize);
}

async function runSession(plan) {
  const sessionStart = Date.now();
  const report = createReport();
  let error = null;

  console.log(`\n== Sessão: ${plan.code} · Fase: ${plan.phase} · Dia ${plan.day_current}/${plan.day_total} ==`);

  await centralApi('POST', '/api/warmup/agent/update', {
    plan_id: plan.id,
    current_step: `Iniciando perfil (${plan.phase})`,
    status: 'running'
  });

  let browser, opened = false;
  try {
    const start = await openBrowserProfile(plan);
    opened = start.opened;
    if (start.note) report.push(start.note);
    if (!opened || !start.ws) throw new Error(`Abertura sem endereço de automação. Confira o perfil no ${start.name}.`);
    const wsUrl = start.ws;

    const protocolTimeout = plan.phase === 'warm_profile' ? 10000 : 45000;
    browser = await puppeteer.connect({ browserWSEndpoint: wsUrl, defaultViewport: null, protocolTimeout });
    const pages = await browser.pages();
    const page = pages[0] || await browser.newPage();
    if (plan.phase === 'warm_profile') page.setDefaultNavigationTimeout(protocolTimeout);

    const duration = rand(plan.session_min_ms, plan.session_max_ms);
    const deadline = Date.now() + duration;
    console.log(`Duração alvo: ${Math.round(duration / 60000)} min`);

    // execute routine based on phase
    if (plan.phase === 'warm_profile') {
      await centralApi('POST', '/api/warmup/agent/update', { plan_id: plan.id, current_step: 'Navegando sites' });
      await browse(page, plan, report);
      if (Date.now() < deadline) {
        await centralApi('POST', '/api/warmup/agent/update', { plan_id: plan.id, current_step: 'Facebook' });
        await runProfileStep(page, plan, report);
      }
      requireProfileVisit(report);
    } else if (plan.phase === 'create_page') {
      await runPageStage(page, plan, report);
      return;
    } else if (plan.phase === 'warm_page') {
      await runPageStage(page, plan, report);
      return;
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
    await finishSession({ plan, report, sessionStart, error, browser, opened });
  }
}

// O modo individual aguarda a sessão inteira. O sinal não pode depender da fila.
export function startHeartbeat(send = centralApi) {
  let sending = false;
  async function beat() {
    if (sending) return;
    sending = true;
    try {
      await send('POST', '/api/warmup/agent/heartbeat', {});
    } catch (e) {
      console.warn('Heartbeat falhou:', e.message);
    } finally {
      sending = false;
    }
  }
  const timer = setInterval(beat, 30000);
  timer.unref?.();
  void beat();
  return () => clearInterval(timer);
}

// Visitas a outros sites, sozinhas, não comprovam a etapa de perfil.
function isProfileLoad(event) {
  if (event.status !== 'loaded' || !event.visit?.final) return false;
  try {
    const url = new URL(event.visit.final);
    return /^https?:$/.test(url.protocol) && /(^|\.)facebook\.com$/i.test(url.hostname);
  } catch { return false; }
}

export function requireProfileVisit(report) {
  if (!report.serialize().some(isProfileLoad)) {
    throw new Error('A sessão de perfil não confirmou a abertura do Facebook. Confira o histórico antes de retomar.');
  }
}

// Um timeout depois da abertura não invalida o que já foi confirmado.
// Saia da rotina inteira para não repetir um comando de resultado incerto.
export async function runProfileStep(page, plan, report, visit = facebook) {
  const start = report.length;
  let timeout;
  try {
    await visit(page, plan, report);
  } catch (error) {
    const expired = [error, error?.cause].some(cause =>
      cause?.name === 'TimeoutError' || /\b\w+\.\w+ timed out\b/i.test(cause?.message || ''));
    if (!expired) throw error;
    timeout = error;
  }
  if (page.isClosed?.() || page.browser?.()?.connected === false) {
    throw new Error('A aba foi fechada ou o navegador desconectou durante a sessão.');
  }
  if (!timeout) return;
  const events = report.serialize().slice(start);
  if (!events.some(isProfileLoad)) throw timeout;
  const last = events.at(-1);
  const step = last?.message === 'Feed do Facebook' ? 'Feed do Facebook' : 'Facebook';
  report.push(`${step} · Tempo de resposta excedido. Restante da etapa ignorado. Aberturas confirmadas preservadas.`, 'failed_recovery');
}

async function main() {
  if (!CENTRAL_URL || !AGENT_TOKEN) throw new Error('Defina CENTRAL_URL e AGENT_TOKEN no .env');
  console.log('Agente de aquecimento iniciando...');
  console.log(`Central: ${CENTRAL_URL}`);
  console.log(`Dolphin: localhost:${DOLPHIN_PORT}`);
  console.log(`Slots simultâneos: ${MAX_CONCURRENT}`);

  await loginDolphin();
  const stopHeartbeat = startHeartbeat();

  let running = true;
  const activeSessions = new Map();
  process.on('SIGINT', () => { running = false; console.log('\nParando (aguardando sessões ativas)...'); });
  process.on('SIGTERM', () => { running = false; });

  while (running) {
    try {
      await syncAdsPowerStatus();
      await flushPendingReports();

      // fill available slots
      const freeSlots = MAX_CONCURRENT - activeSessions.size;
      if (freeSlots > 0) {
        const { plans } = await centralApi('GET', `/api/warmup/agent/next?limit=${freeSlots}`);
        if (plans && plans.length > 0) {
          for (const plan of plans) {
            if (!running || activeSessions.has(plan.id) || pendingReports.has(plan.id)) continue;
            console.log(`[slot ${activeSessions.size + 1}/${MAX_CONCURRENT}] Iniciando: ${plan.code}`);
            const promise = runSession(plan)
              .catch(e => console.error(`Sessão ${plan.code} falhou:`, e.message))
              .finally(() => activeSessions.delete(plan.id));
            activeSessions.set(plan.id, promise);
          }
        } else if (activeSessions.size === 0) {
          console.log(`[${new Date().toLocaleTimeString()}] Nenhuma sessão pendente. Esperando ${POLL_INTERVAL / 1000}s...`);
        }
      } else {
        console.log(`[${new Date().toLocaleTimeString()}] Todos os ${MAX_CONCURRENT} slots ocupados. Esperando...`);
      }
    } catch (e) {
      console.error('Erro no loop:', e.message);
    }
    if (running) await sleep(POLL_INTERVAL);
  }

  if (activeSessions.size > 0) {
    console.log(`Aguardando ${activeSessions.size} sessão(ões) ativa(s)...`);
    await Promise.allSettled(activeSessions.values());
  }
  stopHeartbeat();
  if (await flushPendingReports()) throw new Error('Há relatórios pendentes. Confira os planos na Central.');
  console.log('Agente parado.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error('Fatal:', e); process.exit(1); });
}
