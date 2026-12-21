import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import worker from '../src/index.js';
import { fixture } from './helpers/operations-db.js';
import { createReport } from '../agent/history.mjs';
import { adsPowerApi, browserProfile, closeBrowserProfile, finishSession, openBrowserProfile } from '../agent/warm.mjs';

const adsPlan = { id: 1, code: 'FB-020', browser_provider: 'adspower', browser_profile_id: 'k1a2b3c', dolphin_profile_id: null };
const dolphinPlan = { id: 2, code: 'FB-001', dolphin_profile_id: '71' };
const never = name => async () => { throw Error(name + ' não deve ser chamado'); };

test('perfil do AdsPower abre pela API local, sem a página de teste do proxy nem as abas antigas', async () => {
  const calls = [];
  const ads = async (path, body) => {
    calls.push([path, body]);
    return { code: 0, data: { ws: { puppeteer: 'ws://127.0.0.1:9222/devtools/browser/abc' } } };
  };
  const start = await openBrowserProfile(adsPlan, never('Dolphin'), ads);
  assert.deepEqual(calls, [['/api/v2/browser-profile/start', { profile_id: 'k1a2b3c', last_opened_tabs: '0', proxy_detection: '0' }]]);
  assert.deepEqual([start.opened, start.ws, start.name], [true, 'ws://127.0.0.1:9222/devtools/browser/abc', 'AdsPower']);
  // O perfil abriu, mas o endereço não é desta máquina: o agente só o fecha.
  const remote = await openBrowserProfile(adsPlan, never('Dolphin'),
    async () => ({ code: 0, data: { ws: { puppeteer: 'ws://10.0.0.5:9222/devtools/browser/abc' } } }));
  assert.deepEqual([remote.opened, remote.ws], [true, null]);
  await closeBrowserProfile(adsPlan, never('Dolphin'), async (path, body) => { calls.push([path, body]); return { code: 0 }; });
  assert.deepEqual(calls.at(-1), ['/api/v2/browser-profile/stop', { profile_id: 'k1a2b3c' }]);
  await assert.rejects(openBrowserProfile({ id: 3, browser_provider: 'adspower', browser_profile_id: null }, never('Dolphin'), never('AdsPower')),
    /Conta sem perfil no AdsPower/);
});

test('sem a indicação do AdsPower, inclusive vinda de uma Central antiga, o perfil é o do Dolphin', async () => {
  const calls = [];
  const local = async (method, path) => {
    calls.push([method, path]);
    return path.endsWith('/stop') ? { success: true } : { success: true, automation: { port: 5555, wsEndpoint: '/devtools/browser/x' } };
  };
  const start = await openBrowserProfile(dolphinPlan, local, never('AdsPower'));
  assert.deepEqual([start.opened, start.ws, start.name], [true, 'ws://127.0.0.1:5555/devtools/browser/x', 'Dolphin']);
  await closeBrowserProfile(dolphinPlan, local, never('AdsPower'));
  assert.deepEqual(calls, [['GET', '/browser_profiles/71/start?automation=1'], ['GET', '/browser_profiles/71/stop']]);
  assert.deepEqual(browserProfile({ ...dolphinPlan, browser_provider: 'dolphin', browser_profile_id: '71' }),
    { provider: 'dolphin', id: '71', name: 'Dolphin' });
  const refused = await openBrowserProfile(dolphinPlan, async () => ({ success: false }), never('AdsPower'));
  assert.deepEqual([refused.opened, refused.ws], [false, null]);
});

test('fechamento pelo AdsPower entra no relatório e a falha vira erro da sessão', async t => {
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'error', () => {});
  const sent = [];
  const send = async (method, path, body) => { sent.push(body); return { next_session_at: 1 }; };
  const session = (id, opened) => ({ plan: { ...adsPlan, id }, report: createReport(), sessionStart: 1000 + id, error: null, browser: null, opened });
  const ok = session(11, true);
  await finishSession(ok, never('Dolphin'), send, async () => ({ code: 0 }));
  assert.equal(sent[0].error, null);
  assert.match(ok.report.serialize().at(-1).message, /^AdsPower confirmou o fechamento/);
  await finishSession(session(12, true), never('Dolphin'), send,
    async () => { throw Error('AdsPower recusou o pedido (200): Profile is not open'); });
  assert.match(sent[1].error, /^Fechamento não confirmado pelo AdsPower/);
  await finishSession(session(13, false), never('Dolphin'), send, never('AdsPower'));
  assert.equal(sent[2].error, 'Abertura do perfil não confirmada. Confira o AdsPower na VPS.');
});

test('API local do AdsPower: chave no cabeçalho, recusa explicada e um segundo entre as chamadas', async t => {
  const requests = [];
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    requests.push({ at: Date.now(), url: req.url, auth: req.headers.authorization, body });
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(body.profile_id === 'ocupado'
      ? { code: -1, data: {}, msg: 'The profile is opened on another device' }
      : { code: 0, data: { ws: { puppeteer: 'ws://127.0.0.1:9333/devtools/browser/x' } }, msg: 'success' }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const saved = { url: process.env.ADSPOWER_URL, key: process.env.ADSPOWER_API_KEY };
  t.after(() => {
    server.close();
    for (const [name, value] of [['ADSPOWER_URL', saved.url], ['ADSPOWER_API_KEY', saved.key]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  });
  process.env.ADSPOWER_URL = `http://127.0.0.1:${server.address().port}/`;
  process.env.ADSPOWER_API_KEY = 'chave-de-teste';
  const [first, second] = await Promise.all([
    adsPowerApi('/api/v2/browser-profile/start', { profile_id: 'k1a2b3c' }),
    adsPowerApi('/api/v2/browser-profile/start', { profile_id: 'ocupado' }).catch(error => error)
  ]);
  assert.equal(first.data.ws.puppeteer, 'ws://127.0.0.1:9333/devtools/browser/x');
  assert.match(second.message, /^AdsPower recusou o pedido \(200\): The profile is opened on another device$/);
  assert.deepEqual(requests.map(r => [r.url, r.auth]), [
    ['/api/v2/browser-profile/start', 'Bearer chave-de-teste'], ['/api/v2/browser-profile/start', 'Bearer chave-de-teste']]);
  assert.ok(requests[1].at - requests[0].at >= 900, 'as chamadas não respeitaram o intervalo');
  // Sem a verificação de segurança ligada, nenhuma chave é enviada.
  delete process.env.ADSPOWER_API_KEY;
  await adsPowerApi('/api/v2/browser-profile/stop', { profile_id: 'k1a2b3c' });
  assert.equal(requests.at(-1).auth, undefined);
  assert.deepEqual(requests.at(-1).body, { profile_id: 'k1a2b3c' });
  const closed = createServer();
  closed.listen(0, '127.0.0.1');
  await once(closed, 'listening');
  const port = closed.address().port;
  closed.close();
  await once(closed, 'close');
  process.env.ADSPOWER_URL = `http://127.0.0.1:${port}`;
  await assert.rejects(adsPowerApi('/api/v2/browser-profile/stop', { profile_id: 'k1a2b3c' }),
    new RegExp(`^Error: AdsPower não respondeu em http://127\\.0\\.0\\.1:${port}\\. Confira se o aplicativo está aberto`));
});

async function central(t) {
  const { api, sql, env } = fixture();
  t.after(() => sql.close());
  const { token } = await api('warmup/agent-token', {});
  const agent = async (path, body) => {
    const response = await worker.fetch(new Request('http://localhost/api/warmup/agent/' + path, {
      method: body ? 'POST' : 'GET', body: JSON.stringify(body),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'X-Page-Check': '1' }
    }), env);
    return { status: response.status, data: await response.json() };
  };
  return { api, sql, agent };
}

test('conta migrada vai ao agente com o perfil do AdsPower, sem o ID antigo do Dolphin, e a Página só aceita esse perfil', async t => {
  const { api, sql, agent } = await central(t);
  await api('accounts', { name: 'Migrada', code: 'FB-020', adspower_profile_id: ' k1a2b3c ' });
  await api('accounts', { name: 'Dolphin', code: 'FB-021' });
  sql.exec("UPDATE accounts SET dolphin_profile_id='70' WHERE id=1");
  sql.exec("UPDATE accounts SET dolphin_profile_id='71' WHERE id=2");
  await api('warmup/plans', { account_ids: [1, 2], page_name: 'Página Teste' });
  const { data } = await agent('next?limit=5');
  const [ads, dolphin] = [1, 2].map(id => data.plans.find(p => p.account_id === id));
  assert.deepEqual([ads.browser_provider, ads.browser_profile_id, ads.dolphin_profile_id], ['adspower', 'k1a2b3c', null]);
  assert.deepEqual([dolphin.browser_provider, dolphin.browser_profile_id, dolphin.dolphin_profile_id], ['dolphin', '71', '71']);

  sql.prepare(`UPDATE warmup_plans SET phase='create_page', day_current=5, sessions_today=0,
    current_step='Verificando Página' WHERE id=?`).run(ads.id);
  const request = (action, profile, extra = {}) => ({ action, plan_id: ads.id, profile, session: 0, phase: 'create_page', day: 5,
    proof: { name: 'Página Teste' }, ...extra });
  assert.equal((await agent('page', request('reserve', '70'))).status, 409);
  const reserved = await agent('page', request('reserve', 'k1a2b3c'));
  assert.deepEqual([reserved.status, reserved.data.reserved], [200, true]);
  const proof = { id: '100064422337771', name: 'Página Teste', managed: true, admin: true };
  const verified = await agent('page', request('verify', 'k1a2b3c', { proof }));
  assert.deepEqual([verified.status, verified.data.verified], [200, true]);
  const logged = await agent('session', { plan_id: ads.id, day: 5, phase: 'create_page', activities: [],
    page_proof: { ...proof, profile: 'k1a2b3c', session: 0 }, started_at: 1000, finished_at: 2000 });
  assert.equal(logged.status, 200);
  assert.equal(typeof logged.data.next_session_at, 'number');
  const plan = (await api('warmup/plans/' + ads.id)).plan;
  assert.deepEqual([plan.sessions_today, plan.error, plan.browser_profile_id], [1, null, 'k1a2b3c']);
});

test('ID do AdsPower: formato do perfil, uma conta por perfil e retomada só com perfil vinculado', async t => {
  const { api } = await central(t);
  const first = (await api('accounts', { name: 'Um', code: 'FB-030', adspower_profile_id: 'k1a2b3c' })).account;
  assert.equal(first.adspower_profile_id, 'k1a2b3c');
  await assert.rejects(api('accounts', { name: 'Dois', code: 'FB-031', adspower_profile_id: 'k1a2b3c' }), /já está vinculado a outra conta/);
  for (const invalid of ['1234', 'k1a2 b3c', 'k1/b3c']) {
    await assert.rejects(api('accounts', { name: 'Dois', code: 'FB-031', adspower_profile_id: invalid }), /não o número da lista/);
  }
  const second = (await api('accounts', { name: 'Dois', code: 'FB-031' })).account;
  await assert.rejects(api('accounts/' + second.id, { adspower_profile_id: 'K1A2B3C2' }, 'PATCH').then(() =>
    api('accounts/' + second.id, { adspower_profile_id: 'k1a2b3c' }, 'PATCH')), /já está vinculado a outra conta/);

  await api('warmup/plans', { account_ids: [first.id] });
  await api('accounts/' + second.id, { adspower_profile_id: null }, 'PATCH');
  await api('warmup/plans', { account_ids: [second.id] });
  const plans = (await api('warmup/plans')).plans;
  const planOf = id => plans.find(p => p.account_id === id).id;
  for (const id of [first.id, second.id]) await api('warmup/plans/' + planOf(id) + '/pause', {});
  assert.equal((await api('warmup/plans/' + planOf(first.id) + '/resume', {})).resumed, true);
  await assert.rejects(api('warmup/plans/' + planOf(second.id) + '/resume', {}), /Vincule o perfil do AdsPower ou do Dolphin/);
});
