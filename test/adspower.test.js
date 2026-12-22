import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import worker from '../src/index.js';
import { fixture } from './helpers/operations-db.js';
import { createReport } from '../agent/history.mjs';
import { adsPowerApi, adsPowerRequest, browserProfile, closeBrowserProfile, finishSession, openBrowserProfile } from '../agent/warm.mjs';

const adsPlan = { id: 1, code: 'FB-020', browser_provider: 'adspower', browser_profile_id: 'k1a2b3c', dolphin_profile_id: null };
const dolphinPlan = { id: 2, code: 'FB-001', dolphin_profile_id: '71' };
const never = name => async () => { throw Error(name + ' não deve ser chamado'); };
const proxy = { type: 'socks5', host: 'proxy.exemplo.ca', port: 1080, login: 'usuario-proxy', password: 'SENHA-PROXY' };
const saved = { proxy_soft: 'other', proxy_type: 'socks5', proxy_host: 'proxy.exemplo.ca', proxy_port: '1080', proxy_user: 'usuario-proxy', proxy_password: 'SENHA-PROXY' };
const list = '/api/v2/browser-profile/list', update = '/api/v1/user/update', start = '/api/v2/browser-profile/start';
const download = '/api/v2/browser-profile/download-kernel';
const secret = /proxy\.exemplo|usuario-proxy|SENHA-PROXY/;

// Um AdsPower em memória, com um perfil só. "view" é o que ele devolve do
// proxy, e "extra" são os outros campos do perfil.
function fakeAds(config, { extra = {}, view = value => value, ignore = false, refuse = {} } = {}) {
  const calls = [];
  const ads = async (path, body) => {
    calls.push([path, body]);
    if (refuse[path]) throw Error(refuse[path]);
    if (path === list) return { code: 0, data: { list: [{ profile_id: 'k1a2b3c', ...extra, user_proxy_config: view(config) }] } };
    if (path === update && !ignore) config = body.user_proxy_config;
    return { code: 0, data: path === start ? { ws: { puppeteer: 'ws://127.0.0.1:9222/devtools/browser/abc' } } : {} };
  };
  return { ads, calls, paths: () => calls.splice(0).map(([path]) => path) };
}
const open = (fake, plan = {}) => openBrowserProfile({ ...adsPlan, ...plan }, never('Dolphin'), fake.ads);

test('perfil do AdsPower abre pela API local, sem a página de teste do proxy nem as abas antigas', async () => {
  const { ads, calls } = fakeAds(saved);
  const opened = await openBrowserProfile(adsPlan, never('Dolphin'), ads);
  assert.deepEqual(calls, [[list, { profile_id: ['k1a2b3c'] }], [start, { profile_id: 'k1a2b3c', last_opened_tabs: '0', proxy_detection: '0' }]]);
  assert.deepEqual([opened.opened, opened.ws, opened.name, opened.note], [true, 'ws://127.0.0.1:9222/devtools/browser/abc', 'AdsPower', null]);
  // O perfil abriu, mas o endereço não é desta máquina: o agente só o fecha.
  const remote = await openBrowserProfile(adsPlan, never('Dolphin'), async (path, body) => path === start
    ? { code: 0, data: { ws: { puppeteer: 'ws://10.0.0.5:9222/devtools/browser/abc' } } } : ads(path, body));
  assert.deepEqual([remote.opened, remote.ws], [true, null]);
  await closeBrowserProfile(adsPlan, never('Dolphin'), async (path, body) => { calls.push([path, body]); return { code: 0 }; });
  assert.deepEqual(calls.at(-1), ['/api/v2/browser-profile/stop', { profile_id: 'k1a2b3c' }]);
  await assert.rejects(openBrowserProfile({ id: 3, browser_provider: 'adspower', browser_profile_id: null }, never('Dolphin'), never('AdsPower')),
    /Conta sem perfil no AdsPower/);
});

test('o proxy da Central entra no perfil antes da abertura, e só quando muda', async () => {
  const fake = fakeAds({ proxy_soft: 'no_proxy' });
  const first = await open(fake, { proxy });
  // Só o proxy vai no pedido: o resto do perfil não é tocado.
  assert.deepEqual(fake.calls[1], [update, { user_id: 'k1a2b3c', user_proxy_config: saved }]);
  assert.deepEqual(fake.paths(), [list, update, list, start]);
  assert.match(first.note, /^Proxy salvo na Central colocado no AdsPower/);
  assert.doesNotMatch(first.note, secret);
  const again = await open(fake, { proxy });
  assert.deepEqual([again.note, fake.paths()], [null, [list, start]]);
  // Outra senha, outro usuário, outro endereço ou outro tipo pedem a troca.
  for (const change of [{ password: 'OUTRA-SENHA' }, { login: 'outro' }, { host: 'novo.exemplo.ca' }, { port: 1081 }, { type: 'http' }]) {
    await open(fake, { proxy: { ...proxy, ...change } });
    assert.deepEqual(fake.paths(), [list, update, list, start], JSON.stringify(change));
  }
  // Sem usuário na Central, o antigo sai do perfil.
  await open(fake, { proxy: { type: 'http', host: 'aberto.exemplo.ca', port: 8080 } });
  assert.deepEqual(fake.calls[1][1].user_proxy_config, { proxy_soft: 'other', proxy_type: 'http', proxy_host: 'aberto.exemplo.ca', proxy_port: '8080', proxy_user: '', proxy_password: '' });

  // O AdsPower pode devolver só o endereço, ou a senha escondida.
  const partial = fakeAds(saved, { view: ({ proxy_soft, proxy_host, proxy_port }) => ({ proxy_soft, proxy_host, proxy_port: Number(proxy_port) }) });
  await open(partial, { proxy });
  assert.deepEqual(partial.paths(), [list, start]);
  const masked = fakeAds(saved, { view: config => ({ ...config, proxy_password: '******' }) });
  await open(masked, { proxy });
  assert.deepEqual(masked.paths(), [list, update, list, start]);
});

test('perfil do AdsPower sem proxy não abre', async () => {
  for (const config of [undefined, null, {}, { proxy_soft: 'no_proxy' }, { proxy_soft: 'other', proxy_host: '' }]) {
    // Uma Central antiga não envia o campo.
    for (const plan of [{}, { proxy: null }]) {
      const fake = fakeAds(config, { extra: { fbcc_proxy_acc_id: '' } });
      await assert.rejects(open(fake, plan), /^Error: Perfil sem proxy no AdsPower\. Salve o proxy desta conta na Central antes de retomar\.$/);
      assert.deepEqual(fake.paths(), [list]);
    }
  }
  // Colocado à mão no AdsPower, escolhido na lista dele ou de um provedor integrado.
  for (const [config, extra] of [[saved], [{ proxy_soft: 'other' }, { fbcc_proxy_acc_id: '12' }], [{ proxy_soft: 'brightauto' }]]) {
    const fake = fakeAds(config, { extra });
    assert.equal((await open(fake, { proxy: null })).opened, true);
    assert.deepEqual(fake.paths(), [list, start]);
  }
});

test('proxy não gravado, perfil inexistente e recusas do AdsPower param antes da abertura, sem citar o proxy', async () => {
  const ignored = fakeAds({ proxy_soft: 'no_proxy' }, { ignore: true });
  await assert.rejects(open(ignored, { proxy }), e => /não gravou o proxy/.test(e.message) && !secret.test(e.message));
  assert.deepEqual(ignored.paths(), [list, update, list]);
  const missing = fakeAds(saved);
  await assert.rejects(open(missing, { browser_profile_id: 'k9z9z9z', proxy }), /Perfil não encontrado no AdsPower/);
  assert.deepEqual(missing.paths(), [list]);
  const quote = 'AdsPower recusou o pedido (200): proxy proxy.exemplo.ca:1080:usuario-proxy:SENHA-PROXY failed';
  for (const path of [update, start]) {
    const refused = fakeAds({ proxy_soft: 'no_proxy' }, { refuse: { [path]: quote } });
    await assert.rejects(open(refused, { proxy }), e => {
      assert.equal(e.message, 'AdsPower recusou o pedido (200): proxy …:1080:…:… failed');
      assert.doesNotMatch(String(e.stack) + String(e.cause), secret);
      return true;
    });
    assert.equal(refused.paths().at(-1), path);
  }
});

test('enquanto o AdsPower baixa ou instala o navegador dele, a abertura espera em vez de falhar', async () => {
  // As recusas são as do AdsPower 8.11.17.
  const refusals = ['SunBrowser 143 is not ready,please to download!', 'SunBrowser 143 is updating, waiting for download.',
    'SunBrowser 143 automatic update failed ', 'SunBrowser 143 is being installed'];
  const waits = [];
  const wait = async ms => { waits.push(ms); };
  const busy = messages => {
    const fake = fakeAds(saved);
    return { ...fake, ads: async (path, body) => {
      const reply = await fake.ads(path, body);
      if (path === start && messages.length) throw Error('AdsPower recusou o pedido (200): ' + messages.shift());
      if (path === download) throw Error('AdsPower recusou o pedido (200): Operation failed, please try again.');
      return reply;
    } };
  };
  const fake = busy([...refusals]);
  const opened = await openBrowserProfile(adsPlan, never('Dolphin'), fake.ads, wait);
  assert.equal(opened.opened, true);
  assert.deepEqual(fake.calls.filter(([path]) => path === download).map(([, body]) => body),
    refusals.map(() => ({ kernel_type: 'Chrome', kernel_version: '143' })));
  assert.deepEqual(waits, refusals.map(() => 15000));
  // Outra recusa não é repetida, e a espera tem fim.
  waits.length = 0;
  const other = busy(['Profile does not exist']);
  await assert.rejects(openBrowserProfile(adsPlan, never('Dolphin'), other.ads, wait), /Profile does not exist/);
  assert.deepEqual([other.paths(), waits.length], [[list, start], 0]);
  const stuck = busy(Array(100).fill(refusals[1]));
  await assert.rejects(openBrowserProfile(adsPlan, never('Dolphin'), stuck.ads, wait), /não terminou de baixar o navegador dele \(versão 143\) em 10 minutos/);
  assert.equal(waits.reduce((sum, ms) => sum + ms, 0), 585000);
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

  // Um aviso para conferir no Dolphin abriria o mesmo login em dois navegadores.
  const failed = plan => {
    const report = createReport();
    report.push('A aba do Dolphin não está sendo exibida.', 'diagnostic');
    return { plan, report, sessionStart: 1000 + plan.id, error: 'Confira “Suas Páginas” no Dolphin antes de retomar.', browser: null, opened: true };
  };
  await finishSession(failed({ ...adsPlan, id: 14 }), never('Dolphin'), send, async () => ({ code: 0 }));
  assert.equal(sent[3].error, 'Confira “Suas Páginas” no AdsPower antes de retomar.');
  assert.equal(sent[3].activities[0].message, 'A aba do AdsPower não está sendo exibida.');
  await finishSession(failed({ id: 15, code: 'FB-021', dolphin_profile_id: '71' }), async () => ({ success: true }), send, never('AdsPower'));
  assert.equal(sent[4].error, 'Confira “Suas Páginas” no Dolphin antes de retomar.');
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
});

test('AdsPower reiniciando: o pedido espera ele voltar, por até 2 minutos', async t => {
  const reply = (req, res) => { req.resume(); res.end(JSON.stringify({ code: 0, data: { voltou: true } })); };
  let server = createServer(reply);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  server.close();
  await once(server, 'close');
  const saved = process.env.ADSPOWER_URL;
  t.after(() => {
    server.close();
    if (saved === undefined) delete process.env.ADSPOWER_URL; else process.env.ADSPOWER_URL = saved;
  });
  process.env.ADSPOWER_URL = `http://127.0.0.1:${port}`;
  const waits = [];
  await assert.rejects(adsPowerRequest('/api/v2/browser-profile/stop', { profile_id: 'k1a2b3c' }, async ms => { waits.push(ms); }),
    new RegExp(`^Error: AdsPower não respondeu em http://127\\.0\\.0\\.1:${port}\\. Confira se o aplicativo está aberto`));
  assert.equal(waits.reduce((sum, ms) => sum + ms, 0), 120000);
  waits.length = 0;
  const { data } = await adsPowerRequest('/api/v2/browser-profile/start', { profile_id: 'k1a2b3c' }, async ms => {
    if (waits.push(ms) !== 3) return;
    server = createServer(reply);
    server.listen(port, '127.0.0.1');
    await once(server, 'listening');
  });
  assert.deepEqual([data.voltou, waits.length], [true, 3]);
});

test('a chave vem do arquivo da VPS a cada chamada, e as recusas comuns são explicadas sem o e-mail de quem usa o perfil', async t => {
  const auth = [];
  let refusal;
  const server = createServer((req, res) => {
    req.resume();
    auth.push(req.headers.authorization);
    res.end(JSON.stringify(refusal ? { code: -1, msg: refusal } : { code: 0, data: {} }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const folder = mkdtempSync(join(tmpdir(), 'central-chave-'));
  const names = ['ADSPOWER_URL', 'ADSPOWER_API_KEY', 'ADSPOWER_KEY_FILE'];
  const saved = names.map(name => process.env[name]);
  t.after(() => {
    server.close();
    rmSync(folder, { recursive: true });
    names.forEach((name, i) => { if (saved[i] === undefined) delete process.env[name]; else process.env[name] = saved[i]; });
  });
  process.env.ADSPOWER_URL = `http://127.0.0.1:${server.address().port}`;
  delete process.env.ADSPOWER_API_KEY;
  const file = process.env.ADSPOWER_KEY_FILE = join(folder, 'chave');
  const ask = () => adsPowerRequest('/api/v2/browser-profile/start', { profile_id: 'k1a2b3c' });
  await ask();
  for (const key of ['primeira-chave', 'segunda/chave+$1=']) {
    writeFileSync(file, `ADSPOWER_API_KEY='${key}'\n`);
    await ask();
  }
  process.env.ADSPOWER_API_KEY = 'chave-do-ambiente';
  await ask();
  assert.deepEqual(auth, [undefined, 'Bearer primeira-chave', 'Bearer segunda/chave+$1=', 'Bearer chave-do-ambiente']);
  refusal = '[k1a2b3c] is being used by [socio@exemplo.com] and is not allowed to open';
  await assert.rejects(ask(), { message: 'Perfil aberto em outro computador ou por outra pessoa no AdsPower. Feche lá antes de retomar.' });
  for (refusal of ['Require api-key', 'API Key mismatch. Please replace it']) await assert.rejects(ask(), /recusou a chave.*adspower-vps\.mjs/);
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

test('a Central envia ao agente o proxy das contas do AdsPower, e só delas', async t => {
  const { api, sql, agent } = await central(t);
  const raw = host => `socks5://${host}:1080:usuario-proxy:SENHA-PROXY`;
  const accounts = [
    { code: 'FB-040', adspower_profile_id: 'k1a2b3c', proxy: raw('proxy.exemplo.ca') },
    { code: 'FB-041', adspower_profile_id: 'k1a2b3d' },
    { code: 'FB-042', adspower_profile_id: 'k1a2b3e', proxy: 'socks:' + raw('antigo.exemplo.ca').slice(7) },
    { code: 'FB-043', proxy: raw('dolphin.exemplo.ca') },
    { code: 'FB-044', adspower_profile_id: 'k1a2b3f' }
  ];
  for (const account of accounts) await api('accounts', { name: 'Conta', ...account });
  sql.exec("UPDATE accounts SET dolphin_profile_id='71' WHERE id=4");
  // Cadastro anterior à cifra dos proxies.
  sql.exec("UPDATE accounts SET proxy='legado.exemplo.ca:8080' WHERE id=5");
  await api('warmup/plans', { account_ids: [1, 2, 3, 4, 5] });
  const { plans } = (await agent('next?limit=10')).data;
  const sent = id => plans.find(p => p.account_id === id);
  assert.deepEqual(sent(1).proxy, proxy);
  assert.equal(sent(2).proxy, null);
  assert.deepEqual([sent(3).proxy.type, sent(3).proxy.host], ['socks5', 'antigo.exemplo.ca']);
  assert.deepEqual([sent(4).browser_provider, 'proxy' in sent(4)], ['dolphin', false]);
  assert.deepEqual(sent(5).proxy, { type: 'http', host: 'legado.exemplo.ca', port: 8080 });
  // Fora da entrega ao agente, o proxy continua escondido.
  for (const path of ['warmup/plans', 'warmup/plans/' + sent(1).id, 'accounts', 'accounts/1']) {
    assert.doesNotMatch(JSON.stringify(await api(path)), /SENHA-PROXY|usuario-proxy|proxy_enc|legacy_proxy/, path);
  }
});

test('proxy ilegível ou de tipo que o AdsPower não aceita para o plano com explicação', async t => {
  const { api, sql, agent } = await central(t);
  await api('accounts', { name: 'Cifra', code: 'FB-050', adspower_profile_id: 'k1a2b3c', proxy: 'proxy.exemplo.ca:8080' });
  await api('accounts', { name: 'Tipo', code: 'FB-051', adspower_profile_id: 'k1a2b3d', proxy: 'socks4://outro.exemplo.ca:1080' });
  await api('accounts', { name: 'Boa', code: 'FB-052', adspower_profile_id: 'k1a2b3e', proxy: 'https://bom.exemplo.ca:443' });
  sql.exec("UPDATE accounts SET proxy_enc='v1:AAAAAAAAAAAAAAAA:AAAA' WHERE id=1");
  await api('warmup/plans', { account_ids: [1, 2, 3] });
  const { plans } = (await agent('next?limit=10')).data;
  assert.deepEqual(plans.map(p => [p.account_id, p.proxy.type]), [[3, 'https']]);
  const saved = (await api('warmup/plans')).plans;
  for (const id of [1, 2]) {
    const plan = saved.find(p => p.account_id === id);
    assert.deepEqual([plan.status, /Salve o proxy desta conta de novo, em HTTP ou SOCKS5/.test(plan.error)], ['failed', true]);
  }
  // Depois de salvar outro proxy, o plano volta a ser entregue.
  await api('accounts/2', { proxy: 'socks5://outro.exemplo.ca:1080' }, 'PATCH');
  await api('warmup/plans/' + saved.find(p => p.account_id === 2).id + '/resume', {});
  const next = (await agent('next?limit=10')).data.plans.find(p => p.account_id === 2);
  assert.deepEqual(next.proxy, { type: 'socks5', host: 'outro.exemplo.ca', port: 1080 });
});
