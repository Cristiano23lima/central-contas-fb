import test from 'node:test';
import assert from 'node:assert/strict';
import { createReport, recordPublication, findPublicationNotice } from '../agent/history.mjs';
import { readEvents, showHistory } from '../public/history.js';

test('legacy actions do not assert publication or invent timestamps', () => {
  const rows = readEvents('["Post publicado","Erro no post: timeout","Feed: scroll"]');
  assert.equal(rows[0].status, 'unverified');
  assert.equal(rows[0].at, undefined);
  assert.equal(rows[1].status, 'error');
  assert.equal(rows[2].message, 'Feed: scroll');
  assert.deepEqual(readEvents(null), []);
  assert.equal(readEvents('plain text')[0].message, 'plain text');
});

test('publication needs a new, visible Facebook notice', async t => {
  const node = {
    innerText: 'Publicação publicada',
    getBoundingClientRect: () => ({ width: 230, height: 50, left: 0, right: 230, y: 0, bottom: 50 }),
    querySelector: () => null, checkVisibility: () => true
  };
  Object.assign(globalThis, { innerWidth: 800, innerHeight: 600, location: { hostname: 'www.facebook.com' }, document: { querySelectorAll: () => [node] } });
  t.after(() => { for (const key of ['innerWidth','innerHeight','location','document']) delete globalThis[key]; });
  const report = createReport();
  const page = { async waitForFunction(fn, options, previous) {
    const data = fn(previous);
    if (!data) throw Error('timeout');
    const el = { evaluate: fn => fn(node), asElement: () => el, screenshot: async () => '/9j/AA==', dispose: async () => {} };
    return { evaluate: fn => fn(data), getProperty: async () => el, dispose: async () => {} };
  } };
  await recordPublication(page, report, [node.innerText]);
  await recordPublication(page, report, []);
  node.innerText = 'Não foi possível publicar';
  await recordPublication(page, report, []);
  node.innerText = 'Outra notificação';
  assert.equal(findPublicationNotice(), null);
  const events = readEvents(JSON.stringify(report.serialize()));
  assert.deepEqual(events.map(e => e.status), ['unverified','confirmed','error']);
  assert.equal(events[1].image, '/9j/AA==');
  assert.ok(events.every(e => e.at > 0));
});

test('oversized evidence is dropped before events', () => {
  const report = createReport();
  report.push('Teste', 'confirmed', 'a'.repeat(60000));
  assert.equal(report.serialize()[0].image, undefined);
  assert.equal(report.serialize()[0].message, 'Teste');
});

test('dialog renders sessions, refresh, empty and error states', async t => {
  const parts = { select: { value: '1' }, '.log-body': {}, '.ib': {}, '.btn': {} };
  const dialog = { setAttribute() {}, querySelector: key => parts[key], showModal() { this.open = true; } };
  globalThis.document = { createElement: () => dialog, body: { append() {} } };
  t.after(() => { delete globalThis.document; });
  const plan = { id: 1, account_id: 2, status: 'running', current_step: 'Navegando' };
  let response = { plan, sessions: [{ day: 2, phase: 'warm_page', activities: '["Post publicado","<script>"]', duration_ms: 66000 }] };
  showHistory(1, { plans: [plan], api: async () => {
    if (!response) throw Error('offline');
    return response;
  }, esc: v => String(v).replaceAll('<', '&lt;'), fmtDT: () => '12:00', phases: {warm_page:'Página'}, icons: {} });
  const body = parts['.log-body'];
  await parts['.btn'].onclick();
  for (const value of ['Navegando','Dia 2','Página','1min 6s','Sem confirmação','&lt;script>']) assert.ok(body.innerHTML.includes(value));
  assert.match(body.innerHTML,/Página não confirmada/);
  assert.match(body.innerHTML, /Sem dados de verificação/);
  response.sessions[0].activities = JSON.stringify([
    { status: 'loaded', message: 'Notícias', visit: { http: 200, final: 'https://www.bbc.com/', title: '<script>teste' } },
    { status: 'error', message: 'Facebook', visit: { http: 403, requested: 'https://www.facebook.com/' } }
  ]);
  await parts['.btn'].onclick();
  for (const value of ['Nenhum carregamento do Facebook', 'Sites carregados · bbc.com', 'HTTP 403', 'Detalhes da visita', '&lt;script>teste']) {
    assert.ok(body.innerHTML.includes(value));
  }
  assert.doesNotMatch(body.innerHTML, /<script>/);
  const timeout = 'Runtime.callFunctionOn timed out. Increase the protocolTimeout setting.';
  response.sessions[0].error = timeout;
  response.sessions[0].activities = [
    {status:'unverified',message:'Facebook',visit:{http:200,final:'https://www.facebook.com/',reason:'Possível tela de acesso, verificação ou bloqueio.'}},
    {status:'unverified',message:'YouTube',visit:{http:200,final:'https://www.youtube.com/results',reason:'Conteúdo da página não confirmado.'}},
    {message:'ERRO: '+timeout}
  ];
  await parts['.btn'].onclick();
  for (const text of ['Falhas de visita','O navegador demorou','Detalhes técnicos',timeout,'Confira o perfil no Dolphin antes de retomar']) {
    assert.ok(body.innerHTML.includes(text),text);
  }
  response.sessions[0].error=null;
  response.sessions[0].phase='warm_profile';
  response.sessions[0].activities=[
    {status:'loaded',message:'Google',visit:{http:200,final:'https://www.google.com/search'}},
    {status:'failed_recovery',message:'Google · rolagem dos resultados · Tempo de resposta excedido. Etapa ignorada.'}
  ];
  await parts['.btn'].onclick();
  assert.match(body.innerHTML,/Encerrada com avisos/);
  assert.match(body.innerHTML,/1 etapa opcional ignorada/);
  assert.match(body.innerHTML,/Falha recuperável/);
  assert.doesNotMatch(body.innerHTML,/Falhou|sessão foi interrompida/);
  response.sessions[0].phase='create_page';
  await parts['.btn'].onclick();
  assert.match(body.innerHTML,/Página não confirmada/);
  assert.doesNotMatch(body.innerHTML,/Encerrada com avisos/);
  response.sessions[0].activities=[{status:'page_verified',message:'Loja · ID 123456'}];
  await parts['.btn'].onclick();
  assert.match(body.innerHTML,/Página verificada/);
  assert.doesNotMatch(body.innerHTML,/Página não confirmada/);
  response.sessions[0].error='Fechamento não confirmado pelo Dolphin.';
  await parts['.btn'].onclick();
  assert.match(body.innerHTML,/Falhou/);
  assert.match(body.innerHTML,/Fechamento não confirmado/);
  response.sessions = [];
  await parts.select.onchange();
  assert.match(body.innerHTML, /Nenhuma sessão/);
  response = null;
  await parts['.btn'].onclick();
  assert.match(body.innerHTML, /offline/);
})
