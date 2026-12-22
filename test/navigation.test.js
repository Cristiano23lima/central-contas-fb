import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createReport } from '../agent/history.mjs';
import { safeGoto } from '../agent/human.mjs';
import { publicUrl, visitLink, visitPage, inspectDocument } from '../agent/navigation.mjs';
import { readEvents, summarizeVisits } from '../public/history.js';
import { handleWarmup } from '../src/warmup.js';
import { requireProfileVisit, runProfileStep } from '../agent/warm.mjs';
import browse from '../agent/routines/browse.mjs';

function fakePage(url, code = 200, properties = {}) {
  const page = new EventEmitter();
  const response = {
    url: () => url, status: () => code,
    request: () => ({ redirectChain: () => [] })
  };
  return Object.assign(page, {
    url: () => url,
    goto: async () => response,
    waitForNavigation: async () => response,
    evaluate: async () => ({ url, ready: true, title: 'Site', ...properties }),
    captures: 0,
    async screenshot() { this.captures++; return '/9j/AA=='; }
  });
}

test('only verified loads count, with at most one image and separate Facebook totals', async () => {
  const report = createReport();
  const fb = fakePage('https://www.facebook.com/');
  const article = fakePage('https://www.bbc.com/');
  for (const page of [fb, article, article]) {
    await safeGoto(page, page.url(), report, 'Visita', 0);
  }
  assert.equal(fb.captures, 0);
  assert.equal(article.captures, 1);
  const events = readEvents(JSON.stringify(report.serialize()));
  assert.equal(events[0].visit.http, 200);
  assert.equal(events[0].visit.title, 'Site');
  assert.equal(events.filter(e => e.image).length, 1);
  assert.deepEqual(summarizeVisits(events), { facebook: 1, sites: ['bbc.com'], failures: 0, inconclusive: 0 });
  assert.equal(summarizeVisits(readEvents(['Visitou perfil próprio','Google: "x"'])), null);
});

test('a publication notice takes precedence when already present', async () => {
  const report = createReport();
  report.push('Publicação publicada', 'confirmed', '/9j/AA==');
  const page = fakePage('https://www.bbc.com/');
  await safeGoto(page, page.url(), report, 'Site', 0);
  assert.equal(page.captures, 0);
  assert.equal(report.serialize()[0].image, '/9j/AA==');
});

test('HTTP errors, login, challenge, missing content and redirects never count as loaded', async () => {
  const report = createReport();
  const url = 'https://www.facebook.com/';
  const redirect = fakePage(url);
  redirect.goto = async () => ({ url: () => url, status: () => 200, request: () => ({ redirectChain: () => [{}] }) });
  const unavailable = fakePage(url);
  unavailable.goto = async () => { throw Error('net::ERR_NAME_NOT_RESOLVED https://example.org/?token=foo'); };
  const pages = [
    fakePage(url, 403), fakePage(url, 500), fakePage(url, 204), fakePage(url, 200, { ready: false }),
    fakePage(url, 200, { restricted: true }), fakePage('https://www.facebook.com/login/?next=secret'),
    fakePage('https://other.example/'), redirect, unavailable
  ];
  for (const page of pages) {
    const visit = safeGoto(page, url, report, 'Teste', 0);
    if (page === pages[4] || page === pages[5]) await assert.rejects(visit,/verificação do Facebook/);
    else assert.equal(await visit, false);
  }
  const events = report.serialize();
  assert.deepEqual(events.map(e => e.status), ['error','error','unverified','unverified','unverified','unverified','redirected','redirected','error']);
  assert.deepEqual(summarizeVisits(events), { facebook: 0, sites: [], failures: 3, inconclusive: 6 });
  assert.equal(events.at(-1).visit.final, undefined);
  assert.equal(events.at(-1).visit.reason, 'net::ERR_NAME_NOT_RESOLVED');
  assert.doesNotMatch(JSON.stringify(events), /secret|token=foo/);
});

test('a pergunta “Sair do site?” não trava a navegação, e as outras janelas do navegador são recusadas', async () => {
  const page = fakePage('https://www.facebook.com/pages/');
  const answers = [];
  const ask = type => page.emit('dialog', {
    type: () => type,
    accept: async () => { answers.push([type, 'aceita']); },
    dismiss: async () => { answers.push([type, 'recusada']); }
  });
  const { goto } = page;
  page.goto = () => {
    // Sem resposta, o Chrome segura a navegação até expirar.
    if (!ask('beforeunload')) throw Object.assign(Error('timeout'), { name: 'TimeoutError' });
    ask('confirm');
    return goto();
  };
  assert.equal(await visitPage(page, page.url(), createReport(), 'Páginas gerenciadas', 0), true);
  assert.deepEqual(answers, [['beforeunload', 'aceita'], ['confirm', 'recusada']]);
  page.goto = async () => { throw Error('net::ERR_CONNECTION_CLOSED'); };
  assert.equal(await visitPage(page, page.url(), createReport(), 'Páginas gerenciadas', 0), false);
  assert.equal(page.listenerCount('dialog'), 0);
});

test('HTTP 200 sem conteúdo não autoriza rolagem, coleta de links ou captura', async t => {
  const report = createReport();
  const page = fakePage('https://www.youtube.com/results',200,{ready:false});
  assert.equal(await safeGoto(page,page.url(),report,'YouTube',0),false);
  assert.equal(report.serialize()[0].visit.reason,'Conteúdo da página não confirmado.');
  t.mock.method(globalThis,'setTimeout',fn=>{ fn(); });
  let current,inspections=0;
  page.goto = async url=>{
    current=url;
    return {url:()=>url,status:()=>200,request:()=>({redirectChain:()=>[]})};
  };
  page.evaluate = async fn=>{
    if(fn!==inspectDocument) throw Error('Runtime.callFunctionOn timed out.');
    inspections++;
    return {url:current,ready:false,title:''};
  };
  page.$$ = async ()=>assert.fail('tentou coletar links');
  await browse(page,{language:'pt'},report);
  assert.ok(inspections>=2);
  assert.equal(report.length,inspections+1);
  assert.ok(report.serialize().every(e=>e.status==='unverified' && e.visit.http===200));
  assert.equal(page.captures,0);
  assert.throws(()=>requireProfileVisit(report),/não confirmou/);
});

test('travamento do protocolo ao inspecionar ou abrir é registrado uma vez com a etapa e sem dados da URL',async()=>{
  for (const method of ['evaluate','goto']) {
    const page=fakePage('https://example.org/?token=sigilo');
    const report=createReport();
    page[method]=async()=>{ throw Error('Runtime.callFunctionOn timed out. '+page.url()); };
    await assert.rejects(safeGoto(page,page.url(),report,'Página',0),/parou de responder/);
    assert.equal(report.length,1);
    const [event]=report.serialize();
    assert.equal(event.status,'error');
    assert.match(event.visit.reason,method==='evaluate'?/verificar o conteúdo/:/durante a navegação/);
    assert.doesNotMatch(JSON.stringify(event),/sigilo/);
  }
});

// Mantém a ordem Google, YouTube, notícias e substitui toda a navegação.
function simulatedBrowsing(t) {
  t.mock.method(Math,'random',()=>0.5);
  t.mock.method(globalThis,'setTimeout',fn=>{fn();});
  const sites=[];
  const page=fakePage('about:blank');
  let current;
  page.url=()=>current;
  page.goto=async url=>{
    current=url;
    sites.push(new URL(url).hostname);
    return {url:()=>url,status:()=>200,request:()=>({redirectChain:()=>[]})};
  };
  page.evaluate=async fn=>fn===inspectDocument ? {url:current,ready:true,title:'Teste'} : undefined;
  page.$$=async()=>[];
  return {page,sites,report:createReport()};
}

test('HTTP 200 seguido de timeout na rolagem do Google ignora só essa etapa e mantém a próxima',async t=>{
  const {page,sites,report}=simulatedBrowsing(t);
  const evaluate=page.evaluate;
  let scrolls=0;
  page.evaluate=async fn=>{
    if(fn!==inspectDocument && sites.length===1){
      scrolls++;
      throw Error('Runtime.callFunctionOn timed out. https://example.org/?token=sigilo');
    }
    return evaluate(fn);
  };
  await browse(page,{},report);
  assert.equal(scrolls,1);
  assert.deepEqual(sites,['www.google.com','www.youtube.com','www.bbc.com']);
  const events=readEvents(report.serialize());
  assert.deepEqual(events.map(e=>e.status),['loaded','failed_recovery','loaded','loaded']);
  assert.match(events[1].message,/Google · rolagem dos resultados .*Tempo de resposta excedido/);
  assert.doesNotMatch(JSON.stringify(events),/sigilo|Runtime.callFunctionOn/);
  assert.equal(summarizeVisits(events).failures,0);
  assert.throws(()=>requireProfileVisit(report),/não confirmou/);
});

test('a mesma sessão tolera timeout encapsulado na inspeção e perda do contexto de leitura',async t=>{
  const {page,sites,report}=simulatedBrowsing(t);
  const evaluate=page.evaluate;
  page.evaluate=async fn=>{
    if (fn===inspectDocument && sites.length===1) throw Error('Runtime.callFunctionOn timed out.');
    return evaluate(fn);
  };
  page.$$=async()=>{
    if(sites.length===2) throw Error('Execution context was destroyed, most likely because of a navigation.');
    return [];
  };
  await browse(page,{},report);
  const events=readEvents(report.serialize());
  assert.deepEqual(events.map(e=>e.status),['error','failed_recovery','loaded','failed_recovery','loaded']);
  assert.match(events[1].message,/Google · abertura da página .*verificar o conteúdo/);
  assert.match(events[3].message,/YouTube · leitura dos resultados .*mudou/);
  assert.equal(summarizeVisits(events).failures,1);
  assert.equal(sites.length,3);
});

test('timeout nativo ao abrir o feed após uma visita confirmada pula o resto da etapa',async t=>{
  const {page,sites,report}=simulatedBrowsing(t);
  const open=page.goto;
  page.goto=async url=>{
    if(sites.length) throw Object.assign(Error('Navigation timeout of 10000 ms exceeded'),{name:'TimeoutError'});
    return open(url);
  };
  page.$$=async()=>assert.fail('tentou interagir com a página depois do timeout');
  await runProfileStep(page,{},report);
  assert.deepEqual(report.serialize().map(e=>e.status),['loaded','error','failed_recovery']);
  assert.doesNotThrow(()=>requireProfileVisit(report));
});

test('a recuperação de perfil não encobre falha de acesso, desconexão ou falta de confirmação',async()=>{
  const profile='https://www.facebook.com/';
  const timeout=Error('Runtime.callFunctionOn timed out.');
  for(const problem of ['sem visita','verificação','desconexão','fechada','erro de código']){
    const report=createReport();
    report.visit('Google','loaded',{final:'https://www.google.com/search'});
    const page={browser:()=>({connected:problem!=='desconexão'}),isClosed:()=>problem==='fechada'};
    const run=async()=>{
      if(problem!=='sem visita') report.visit('Facebook','loaded',{final:profile});
      if(problem==='verificação') throw Error('Possível tela de acesso ou verificação do Facebook.');
      if(problem==='erro de código') throw new TypeError('erro inesperado');
      throw timeout;
    };
    await assert.rejects(runProfileStep(page,{},report,run),/timed out|verificação|desconectou|fechada|erro inesperado/);
    assert.equal(report.serialize().some(event=>event.status==='failed_recovery'),false);
  }
});

test('se todos os sites falham não há repetição infinita nem sucesso inventado',async t=>{
  const {page,sites,report}=simulatedBrowsing(t);
  page.goto=async url=>{
    sites.push(url);
    throw Error('net::ERR_NAME_NOT_RESOLVED https://example.org/?token=sigilo');
  };
  await browse(page,{},report);
  assert.equal(sites.length,3);
  const events=readEvents(report.serialize());
  assert.equal(events.filter(x=>x.status==='failed_recovery').length,3);
  assert.equal(summarizeVisits(events).failures,3);
  assert.doesNotMatch(JSON.stringify(events),/sigilo/);
  assert.throws(()=>requireProfileVisit(report),/não confirmou/);
});

test('timeout na leitura de um link impede o clique e libera a próxima atividade',async t=>{
  const {page,sites,report}=simulatedBrowsing(t);
  let clicks=0;
  page.$$=async()=>sites.length===1?[{
    evaluate:async()=>{throw Error('Runtime.callFunctionOn timed out. ?token=privado');},
    click:async()=>{clicks++;}
  }]:[];
  await browse(page,{},report);
  assert.equal(clicks,0);
  assert.equal(sites.length,3);
  assert.equal(page.listenerCount('popup'),0);
  const events=report.serialize();
  assert.equal(events.filter(e=>e.status==='failed_recovery').length,1);
  assert.match(events.find(e=>e.status==='failed_recovery').message,/Google · abertura do resultado .*verificar o link/);
  assert.doesNotMatch(JSON.stringify(events),/privado/);
});

test('fechamento da aba, queda da conexão, verificação e erros de implementação continuam interrompendo',async t=>{
  const {page}=simulatedBrowsing(t);
  for(const fail of ['aba','desconexão','verificação','código']){
    const report=createReport();
    let attempts=0;
    page.isClosed=()=>fail==='aba';
    page.browser=()=>({connected:fail!=='desconexão'});
    page.evaluate=async fn=>{
      if(fn===inspectDocument){
        attempts++;
        if(fail==='verificação') return {url:'https://www.facebook.com/checkpoint/',title:'',ready:true,restricted:true};
        return {url:page.url(),title:'',ready:true};
      }
      if(fail==='código') throw new TypeError('erro inesperado');
      throw Error('Runtime.callFunctionOn timed out.');
    };
    const reason=fail==='verificação'?/verificação do Facebook/:fail==='código'?/erro inesperado/:/fechada|desconectou/;
    await assert.rejects(browse(page,{},report),reason);
    assert.equal(attempts,1);
    assert.equal(report.serialize().some(event=>event.status==='failed_recovery'),false);
  }
});

test('somente uma abertura confirmada do domínio esperado comprova a etapa de perfil',async()=>{
  const report=createReport();
  for (const url of ['https://www.youtube.com/results','https://notfacebook.com','https://facebook.com.example.org']) {
    assert.equal(await safeGoto(fakePage(url),url,report,'Visita',0),true);
  }
  const fb='https://www.facebook.com/';
  await assert.rejects(safeGoto(fakePage(fb,200,{restricted:true}),fb,report,'Teste',0),/verificação do Facebook/);
  assert.throws(()=>requireProfileVisit(report),/não confirmou/);
  assert.equal(await safeGoto(fakePage(fb),fb,report,'Teste',0),true);
  assert.doesNotThrow(()=>requireProfileVisit(report));
});

test('click tracks destination on main tab, missing navigation and popup without reusing the old response', async () => {
  const report = createReport();
  const source = 'https://www.google.com/search?q=test';
  const target = 'https://example.com/story?session=private';
  const page = fakePage(target);
  let current = source;
  page.url = () => current;
  const el = { evaluate: async () => target, click: async () => { current = target; } };
  assert.equal(await visitLink(page, el, report, 'Resultado'),true);
  page.waitForNavigation = async () => null;
  assert.equal(await visitLink(page, el, report, 'Sem navegação'),false);
  const popup = fakePage('https://example.com/tab');
  popup.waitForFunction = async () => ({ dispose() {} });
  page.waitForNavigation = ({ signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(Error('cancelled'))));
  assert.equal(await visitLink(page, { evaluate: async () => popup.url(), click: async () => page.emit('popup', popup) }, report, 'Aba'),false);
  const [first, second, third] = report.serialize();
  assert.equal(first.status, 'loaded');
  assert.equal(first.visit.final, 'https://example.com/story');
  assert.equal(second.status, 'unverified');
  assert.equal(second.visit.final, undefined);
  assert.equal(third.status, 'unverified');
  assert.equal(third.visit.final, popup.url());
  assert.equal(third.visit.http, undefined);
  assert.equal(page.listenerCount('popup'), 0);
});

test('URL privacy and page checks apply even to a 200 login page', t => {
  assert.equal(publicUrl('https://name:pw@example.org/a?token=abc#secret'), 'https://example.org/a');
  assert.equal(publicUrl('https://example.org/reset/private'), 'https://example.org/…');
  assert.equal(publicUrl('data:text/plain,hello'), '');
  const env = {
    document: { title: 'Facebook', querySelector: () => null, readyState: 'complete', body: { innerText: 'Access denied' } },
    location: { href: 'https://www.facebook.com/' }, scrollX: 0, scrollY: 0, innerWidth: 900, innerHeight: 600
  };
  Object.assign(globalThis, env);
  t.after(() => { for (const key of Object.keys(env)) delete globalThis[key]; });
  assert.equal(inspectDocument().restricted, true);
  document.body.innerText = 'Conteúdo principal';
  assert.equal(inspectDocument().restricted, false);
  document.querySelector = () => ({});
  assert.equal(inspectDocument().restricted, true);
});

test('a failed screenshot keeps the verified text and long sessions stay within budget', async () => {
  const report = createReport();
  const page = fakePage('https://www.bbc.com/');
  page.screenshot = async () => { throw Error('capture failed'); };
  await safeGoto(page, page.url(), report, 'Site', 0);
  assert.equal(report.serialize()[0].status, 'loaded');
  for (let i = 0; i < 500; i++) report.push('á'.repeat(300));
  const rows = report.serialize();
  assert.ok(Buffer.byteLength(JSON.stringify(rows)) < 176 * 1024);
  assert.match(rows.at(-1).message, /parcial/);
});

test('history pagination scopes sessions to the selected plan and uses a stable cursor', async () => {
  const env = { DB: { prepare(sql) {
    return { bind(...args) {
      if (sql.includes('warmup_plans')) return { first: () => ({ id: 8 }) };
      assert.match(sql, /WHERE plan_id = \? AND id < \? ORDER BY id DESC/);
      assert.deepEqual(args, [8, 11, 3]);
      return { all: () => ({ results: [{ id: 10 }, { id: 9 }, { id: 8 }] }) };
    } };
  } } };
  const url = new URL('https://central.test/api/warmup/plans/8?limit=2&before=11');
  const response = await handleWarmup(new Request(url), env, {}, url);
  assert.deepEqual(await response.json(), { plan: { id: 8 }, sessions: [{id: 10}, {id: 9}], next: 9 });
});
