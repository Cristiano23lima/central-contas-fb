import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import worker from '../src/index.js';
import { STATUS } from '../public/statuses.js';
import { fixture } from './helpers/operations-db.js';
import { syncAdsPowerStatus } from '../agent/warm.mjs';

const tags = '/api/v2/browser-tags/list', create = '/api/v2/browser-tags/create';
const list = '/api/v2/browser-profile/list', update = '/api/v2/browser-profile/update';
const statuses = STATUS.map(({ key, label, color }) => ({ key, name: label, color }));

async function central(t) {
  const { api, sql, env } = fixture();
  t.after(() => sql.close());
  const { token } = await api('warmup/agent-token', {});
  const agent = async (method, path, body) => {
    const response = await worker.fetch(new Request('http://localhost' + path, {
      method, body: body && JSON.stringify(body),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'X-Page-Check': '1' }
    }), env);
    const data = await response.json();
    if (response.status !== 200) throw Object.assign(Error(data.error), { status: response.status });
    return data;
  };
  const account = async (id = 1) => (await api('accounts/' + id)).account;
  const pending = async () => (await agent('GET', '/api/warmup/agent/statuses')).accounts.map(a => a.code + ':' + a.status);
  // Leva o plano até a última sessão, sem passar pelos dias anteriores.
  const finish = async (planId, started_at, extra = {}) => {
    sql.prepare("UPDATE warmup_plans SET status='running',phase='warm_profile',day_current=7,sessions_today=1,started_at=1 WHERE id=?").run(planId);
    return agent('POST', '/api/warmup/agent/session', { plan_id: planId, day: 7, phase: 'warm_profile', started_at, finished_at: started_at + 1, ...extra });
  };
  return { api, sql, agent, account, pending, finish };
}

// AdsPower em memória: guarda as etiquetas da equipe e as de cada perfil.
function fakeAds({ team = [], profiles = { k1a2b3c: [] }, show = tag => tag, hide = false } = {}) {
  let all = team.map((name, i) => ({ id: String(i + 1), name, color: 'blue' }));
  const calls = [];
  const view = id => hide ? {} : { profile_tags: profiles[id].map(tag => show(all.find(t => t.id === tag))) };
  const ads = async (path, body) => {
    calls.push([path, body]);
    if (path === tags) return { code: 0, data: { list: all.slice((body.page - 1) * body.limit, body.page * body.limit) } };
    if (path === create) all = [...all, ...body.tags.map((tag, i) => ({ id: String(all.length + i + 1), ...tag }))];
    if (path === update) {
      const old = body.tags_update_type === '1' ? [] : profiles[body.profile_id];
      profiles[body.profile_id] = [...new Set([...old, ...body.profile_tag_ids])];
    }
    if (path === list) return { code: 0, data: { list: body.profile_id.filter(id => profiles[id]).map(id => ({ profile_id: id, ...view(id) })) } };
    return { code: 0, data: {} };
  };
  const names = id => profiles[id].map(tag => all.find(t => t.id === tag).name).sort();
  return { ads, calls, names, paths: () => calls.splice(0).map(([path]) => path), color: name => all.find(t => t.name === name)?.color };
}

const quiet = t => { t.mock.method(console, 'log', () => {}); return t.mock.method(console, 'warn', () => {}); };

test('a migração troca só a regra do status: histórico, planos e sessões continuam', () => {
  const sql = new DatabaseSync(':memory:');
  const files = readdirSync('migrations').filter(f => f.endsWith('.sql')).sort();
  const apply = file => sql.exec(readFileSync('migrations/' + file, 'utf8'));
  files.filter(f => f < '0013').forEach(apply);
  const old = ['config', 'aquecendo', 'pronta', 'anunciando', 'bloqueada', 'inativa'];
  for (const status of old) sql.prepare('INSERT INTO accounts(name,status,created_at,updated_at) VALUES(?,?,1,1)').run(status, status);
  sql.exec(`INSERT INTO status_history(account_id,to_status,actor,at) SELECT id,status,'x',1 FROM accounts;
    INSERT INTO warmup_plans(account_id,status,phase,day_current,created_by,created_at) VALUES
      (1,'paused','create_bm',7,'x',1),(2,'running','warm_page',6,'x',1),(3,'cancelled','create_bm',7,'x',1);
    INSERT INTO warmup_sessions(plan_id,account_id,day,phase,started_at) VALUES(1,1,7,'create_bm',1);`);
  assert.throws(() => sql.exec("UPDATE accounts SET status='pronta_bm' WHERE id=1"), /CHECK/);
  apply(files.find(f => f.startsWith('0013')));
  const rows = query => sql.prepare(query).all().map(row => Object.values(row).join(' '));
  assert.deepEqual(rows('SELECT name, status FROM accounts ORDER BY id'), old.map(s => s + ' ' + s));
  assert.equal(rows('SELECT id FROM status_history').length, 6);
  assert.deepEqual(rows('SELECT status, phase FROM warmup_plans ORDER BY id'), ['paused warm_profile', 'running warm_page', 'cancelled create_bm']);
  assert.deepEqual(rows('SELECT phase FROM warmup_sessions'), ['create_bm']);
  for (const { key } of STATUS) sql.prepare('UPDATE accounts SET status=? WHERE id=1').run(key);
  assert.throws(() => sql.exec("UPDATE accounts SET status='outro' WHERE id=1"), /CHECK/);
  assert.deepEqual(rows('PRAGMA foreign_key_check'), []);
  sql.close();
});

test('ao terminar o aquecimento, a conta fica “Pronta para criar BM” e o histórico explica', async t => {
  const { api, account, finish, agent, sql } = await central(t);
  await api('accounts', { name: 'Conta', code: 'FB-020', adspower_profile_id: 'k1a2b3c', status: 'aquecendo' });
  await api('warmup/plans', { account_id: 1 });
  // Uma falha na última sessão não libera a conta.
  assert.equal((await finish(1, 10, { error: 'Falhou' })).failed, true);
  assert.equal((await account()).status, 'aquecendo');
  assert.deepEqual(await finish(1, 20), { done: true });
  assert.equal((await account()).status, 'pronta_bm');
  const { history } = await api('accounts/1');
  assert.deepEqual([history[0].from_status, history[0].to_status, history[0].reason, history[0].actor],
    ['aquecendo', 'pronta_bm', 'Aquecimento concluído', 'Agente de aquecimento']);

  // O operador seguiu com a conta. O mesmo relatório, repetido, não a traz de volta.
  await api('accounts/1/status', { to: 'aquecendo' });
  const again = await agent('POST', '/api/warmup/agent/session', { plan_id: 1, day: 7, phase: 'warm_profile', started_at: 20, finished_at: 21 });
  assert.deepEqual(again, { duplicate: true });
  assert.equal((await account()).status, 'aquecendo');
  assert.equal(sql.prepare("SELECT count(*) n FROM status_history WHERE to_status='pronta_bm'").get().n, 1);
});

test('conta bloqueada, entregue ou inativada durante o plano mantém o status', async t => {
  const { api, account, finish } = await central(t);
  for (const [i, status] of ['bloqueada', 'anunciando', 'pronta', 'inativa', 'config'].entries()) {
    const id = i + 1;
    await api('accounts', { name: 'Conta', code: 'FB-03' + i, status });
    await api('warmup/plans', { account_id: id });
    assert.deepEqual(await finish(id, 100 + i), { done: true });
    assert.equal((await account(id)).status, status === 'config' ? 'pronta_bm' : status);
  }
});

test('a conta que ainda usa o Dolphin recebe o status novo lá', async t => {
  const { api, sql, finish } = await central(t);
  await api('accounts', { name: 'Conta', code: 'FB-040', status: 'aquecendo' });
  sql.exec("UPDATE accounts SET dolphin_profile_id='71' WHERE id=1");
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push([init.method, new URL(url).pathname, init.body && JSON.parse(init.body)]);
    if (init.method === 'GET' && url.includes('/statuses')) return Response.json({ data: [{ id: 5, name: 'Pronta para criar BM' }], last_page: 1 });
    return Response.json({ success: true, data: [] });
  });
  await api('integrations/dolphin', { token: 'token-de-teste-123' });
  await api('warmup/plans', { account_id: 1 });
  requests.length = 0;
  assert.deepEqual(await finish(1, 10), { done: true });
  assert.deepEqual(requests, [['GET', '/browser_profiles/statuses', undefined],
    ['PUT', '/browser_profiles/statuses/bulk', { ids: [71], status: { id: 5 } }]]);
});

test('a etiqueta segue o status da Central e as da equipe continuam no perfil', async t => {
  quiet(t);
  const { api, agent, account, pending, finish } = await central(t);
  await api('accounts', { name: 'Conta', code: 'FB-020', adspower_profile_id: 'k1a2b3c', status: 'aquecendo' });
  await api('accounts', { name: 'Só Dolphin', code: 'FB-021', status: 'aquecendo' });
  await api('warmup/plans', { account_id: 1 });
  assert.deepEqual(await pending(), ['FB-020:aquecendo']);
  assert.ok(!(await account()).adspower_synced);

  const fake = fakeAds({ team: ['Cliente A', 'Canadá'], profiles: { k1a2b3c: ['1', '2'] } });
  await syncAdsPowerStatus(agent, fake.ads);
  assert.deepEqual(fake.names('k1a2b3c'), ['Aquecendo', 'Canadá', 'Cliente A']);
  assert.equal(fake.color('Aquecendo'), 'purple');
  assert.deepEqual(fake.paths(), [tags, create, tags, list, update, list]);
  assert.ok((await account()).adspower_synced);
  assert.deepEqual(await pending(), []);
  // Sem mudança na Central, o AdsPower não é consultado.
  await syncAdsPowerStatus(agent, fake.ads);
  assert.deepEqual(fake.calls, []);

  await finish(1, 10);
  await syncAdsPowerStatus(agent, fake.ads);
  assert.deepEqual(fake.names('k1a2b3c'), ['Canadá', 'Cliente A', 'Pronta para criar BM']);
  await api('accounts/1/status', { to: 'pronta', reason: 'BM criado' });
  await syncAdsPowerStatus(agent, fake.ads);
  assert.deepEqual(fake.names('k1a2b3c'), ['Canadá', 'Cliente A', 'Pronta para entrega']);

  // Outro perfil na mesma conta recebe a etiqueta, mesmo sem mudar o status.
  await api('accounts/1', { adspower_profile_id: 'k1zzzzz' }, 'PATCH');
  assert.deepEqual(await pending(), ['FB-020:pronta']);
});

test('confirmação atrasada não esconde um status que mudou durante a gravação', async t => {
  const { api, agent, pending } = await central(t);
  await api('accounts', { name: 'Conta', code: 'FB-020', adspower_profile_id: 'k1a2b3c', status: 'aquecendo' });
  await api('accounts/1/status', { to: 'pronta_bm' });
  const confirm = body => agent('POST', '/api/warmup/agent/statuses', { account_id: 1, profile_id: 'k1a2b3c', ...body });
  await confirm({ status: 'aquecendo' });
  assert.deepEqual(await pending(), ['FB-020:pronta_bm']);
  await confirm({ status: 'pronta_bm' });
  assert.deepEqual(await pending(), []);
  await assert.rejects(confirm({ status: 'inventado' }), { status: 400 });
});

const one = (extra = {}) => {
  const sent = [];
  const accounts = [{ account_id: 1, code: 'FB-020', profile_id: 'k1a2b3c', status: 'pronta_bm', ...extra }];
  return { sent, send: async (method, path, body) => { if (method === 'POST') sent.push(body); return method === 'GET' ? { accounts, statuses } : { ok: true }; } };
};

test('formatos possíveis das etiquetas são lidos. Um formato desconhecido não altera o perfil', async t => {
  const warn = quiet(t);
  const id = tag => tag.id, name = tag => tag.name;
  for (const [i, show] of [id, name, tag => Number(tag.id), tag => ({ tag_id: Number(tag.id), tag_name: tag.name }), tag => ({ id: Number(tag.id) })].entries()) {
    const profile = 'k1formato' + i;
    const fake = fakeAds({ team: ['Cliente A', 'Aquecendo'], profiles: { [profile]: ['1', '2'] }, show });
    const { send, sent } = one({ profile_id: profile });
    await syncAdsPowerStatus(send, fake.ads);
    assert.deepEqual([fake.names(profile), sent[0].error], [['Cliente A', 'Pronta para criar BM'], null], String(show));
  }
  const fake = fakeAds({ team: ['Cliente A'], profiles: { k1estranho: ['1'] }, show: () => ({ codigo: 'x', segredo: 'VALOR-PRIVADO' }) });
  const { send, sent } = one({ profile_id: 'k1estranho' });
  await syncAdsPowerStatus(send, fake.ads);
  assert.match(sent[0].error, /formato desconhecido \(codigo, segredo\)\. O perfil não foi alterado/);
  assert.doesNotMatch(sent[0].error + warn.mock.calls.flatMap(c => c.arguments).join(), /VALOR-PRIVADO/);
  assert.ok(!fake.paths().includes(update));

  // Sem o campo na resposta, a lista não é trocada: a etiqueta só é acrescentada.
  const hidden = fakeAds({ team: ['Cliente A'], profiles: { k1oculto: ['1'] }, hide: true });
  const other = one({ profile_id: 'k1oculto' });
  await syncAdsPowerStatus(other.send, hidden.ads);
  assert.deepEqual(hidden.names('k1oculto'), ['Cliente A', 'Pronta para criar BM']);
  assert.match(other.sent[0].error, /não confirmou a etiqueta/);
});

test('falha aparece na conta e só é repetida depois de dez minutos', async t => {
  quiet(t);
  const { api, agent, account } = await central(t);
  await api('accounts', { name: 'Conta', code: 'FB-020', adspower_profile_id: 'k1ausente', status: 'aquecendo' });
  await api('accounts', { name: 'Outra', code: 'FB-022', adspower_profile_id: 'k1presente', status: 'aquecendo' });
  const fake = fakeAds({ profiles: { k1presente: [] } });
  const now = Date.now();
  await syncAdsPowerStatus(agent, fake.ads, now);
  assert.match((await account(1)).adspower_error, /Perfil não encontrado no AdsPower/);
  // A falha de uma conta não impede a outra.
  assert.ok((await account(2)).adspower_synced);
  fake.paths();
  await syncAdsPowerStatus(agent, fake.ads, now + 599000);
  assert.deepEqual(fake.calls, []);
  const fixed = fakeAds({ profiles: { k1ausente: [] } });
  await syncAdsPowerStatus(agent, fixed.ads, now + 600000);
  assert.deepEqual([(await account(1)).adspower_error, !!(await account(1)).adspower_synced], [null, true]);

  // Uma Central antiga não tem a rota. O agente segue sem parar o loop.
  await syncAdsPowerStatus(async () => { throw Error('Central 404'); }, async () => { throw Error('não deve ser chamado'); }, now + 700000);
});

test('AdsPower fora do ar pausa todas as contas, em vez de esperar por cada uma', async t => {
  quiet(t);
  const calls = [];
  const down = async path => { calls.push(path); throw new Error('AdsPower não respondeu', { cause: new Error('ECONNREFUSED') }); };
  const sent = [];
  const send = async (method, path, body) => {
    if (method === 'POST') { sent.push(body); return { ok: true }; }
    return { accounts: ['k1um', 'k1dois', 'k1tres'].map((profile_id, i) => ({ account_id: i + 1, code: 'FB-' + i, profile_id, status: 'pronta_bm' })), statuses };
  };
  const now = Date.now() + 3600000;
  await syncAdsPowerStatus(send, down, now);
  assert.deepEqual([calls.length, sent.length], [1, 1]);
  await syncAdsPowerStatus(send, down, now + 300000);
  assert.equal(calls.length, 1);
  const fake = fakeAds({ profiles: { k1um: [], k1dois: [], k1tres: [] } });
  await syncAdsPowerStatus(send, fake.ads, now + 600000);
  assert.deepEqual(['k1um', 'k1dois', 'k1tres'].map(fake.names), Array(3).fill(['Pronta para criar BM']));
});
