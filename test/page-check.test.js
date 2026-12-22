import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { fixture } from './helpers/operations-db.js';
import { createReport } from '../agent/history.mjs';
import { finishSession, runPageStage } from '../agent/warm.mjs';
import { inspectDocument } from '../agent/navigation.mjs';
import { adminPage, choosePage, creationGate, formControl, legacyPageName, managedList, pageId, pageLink } from '../agent/routines/create-page.mjs';
import { pageControl } from '../agent/routines/warm-page.mjs';

const name = 'Loja Teste';
const id = '100064422337771';
const url = pageLink(id);
const proof = {id,name,managed:true,admin:true};
async function setup(t, phase='create_page') {
  const {api,sql,env} = fixture();
  t.after(()=>sql.close());
  t.mock.method(console,'log',()=>{});
  await api('accounts',{name:'Conta',code:'FB-001'});
  sql.exec("UPDATE accounts SET dolphin_profile_id='71' WHERE id=1");
  await api('warmup/plans',{account_id:1,page_name:name,page_category:'shopping'});
  sql.prepare("UPDATE warmup_plans SET status='running',day_current=?,phase=?,started_at=1").run(phase==='warm_page'?6:5,phase);
  const {token}=await api('warmup/agent-token',{});
  async function agent(path,body,support=true) {
    const response=await worker.fetch(new Request('http://localhost/api/warmup/agent/'+path,{
      method:body?'POST':'GET',body:JSON.stringify(body),
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...(support?{'X-Page-Check':'1'}:{})}
    }),env);
    const data=await response.json();
    if(response.status!==200)throw Object.assign(Error(data.error),{status:response.status});
    return data;
  }
  const send = (method,path,body)=>agent(path.split('/').at(-1),body);
  const get = async()=> (await api('warmup/plans/1')).plan;
  const next = async()=> (await agent('next')).plan;
  const addLegacy = text=>sql.prepare("INSERT INTO warmup_sessions(plan_id,account_id,day,phase,started_at,activities) VALUES(1,1,5,'create_page',?,?)").run(
    sql.prepare('SELECT count(*) AS n FROM warmup_sessions').get().n+1, JSON.stringify([{message:text}]));
  async function stage(page,time=100) {
    const plan=await next();
    const report=createReport();
    let error=null;
    const clock=t.mock.method(globalThis,'setTimeout',fn=>fn());
    try { await runPageStage(page,plan,report,send); }
    catch(e) {error=e.message;}
    finally {clock.mock.restore();}
    const response=await finishSession({plan,sessionStart:time,opened:true,error,report},async()=>({success:true}),send);
    return {response,events:report.serialize(),saved:await get(),plan,error};
  }
  return {api,sql,agent,get,next,stage,addLegacy};
}

function browser({exists=true, actor=true, noName=false, noAdmin=false, noResult=false, post=false,
  gate=null, reads=[], documents=[], adminTimeouts=0}={}) {
  const calls=[];
  const contentWaits=[];
  const submitWaits=[];
  const timeout=()=>Object.assign(Error('timeout'),{name:'TimeoutError'});
  let current, created=false;
  return {
    calls, contentWaits, submitWaits, url:()=>current,
    async waitForNetworkIdle() {submitWaits.push(calls.at(-1));},
    async goto(target) {
      assert.equal(new URL(target).hostname,'www.facebook.com');
      current=target;
      calls.push(target);
      return {status:()=>200,request:()=>({redirectChain:()=>[]}),url:()=>current};
    },
    async evaluate(fn,action) {
      // A aba está visível: clique e digitação reais.
      if(fn.name==='pageRenders') return true;
      if(fn===inspectDocument) return {url:current,title:'Teste',ready:true,...documents.shift()};
      if(fn===managedList) return {reason:reads.shift()};
      if(fn===creationGate) return gate;
      if(fn===adminPage) return !noAdmin;
      if(fn===pageControl) {calls.push(action);return action==='actor'?actor:post;}
      // Contagem de posts com o texto antes de abrir o editor. Depois de
      // Postar (com a contagem anterior), o post novo aparece na Página.
      if(fn.name==='pagePosts') return arguments[2]==null?0:true;
      return [];
    },
    async waitForFunction(fn,opts,kind) {
      if(kind===current) {
        contentWaits.push({url:current,...opts});
        if(documents[0]?.ready===false) throw timeout();
        return {dispose:async()=>{}};
      }
      if(fn===managedList) {
        if(typeof reads[0]==='string') throw Object.assign(Error('timeout'),{name:'TimeoutError'});
        const list=reads.shift() ?? {matches:exists || created?[url]:[]};
        return {jsonValue:async()=>list,dispose:async()=>{}};
      }
      // A identificação do perfil ativo devolve 'direct', 'self' ou 'conflict'.
      // Sem nenhuma dessas evidências, o waitForFunction real expira.
      if(fn===pageControl && kind==='identify') {
        calls.push('identify');
        const mode=actor===true?'direct':actor;
        if(!mode) throw timeout();
        return {jsonValue:async()=>mode,dispose:async()=>{}};
      }
      if(fn===formControl && noName && kind==='name') throw Object.assign(Error('timeout'),{name:'TimeoutError'});
      if(fn===adminPage) {
        if(noAdmin || adminTimeouts-- > 0) throw timeout();
        return {dispose:async()=>{}};
      }
      if(fn===pageControl && (kind==='post' && !post || noResult && kind==='results')) throw Error('sem controle');
      if(fn.name==='findPublicationNotice') return {evaluate:async()=> 'Publicação publicada',dispose:async()=>{}};
      // Depois de Postar, o editor fecha e o post novo aparece na Página.
      if(fn.name==='publishState') return {jsonValue:async()=>'done',dispose:async()=>{}};
      if(fn.name==='pagePosts') return {dispose:async()=>{}};
      // A Página já é o perfil ativo, e o Postar fica na primeira tela do editor.
      if(fn===pageControl && ['switch','next'].includes(kind)) return {asElement:()=>null};
      return {asElement:()=>({
        click:async()=>{calls.push(kind);if(kind==='submit'&&!noResult)created=true;},
        type:async text=>calls.push('type '+text), press:async()=>{},evaluate:async()=>name
      })};
    }
  };
}

test('identificação recusa atalhos, domínios falsos, homônimos e links conflitantes',()=>{
  for (const bad of ['https://www.facebook.com/me','https://www.facebook.com/','https://www.facebook.com/pages/creation/',
    url+'&id='+id,url+'&modal=composer',url.replace('www.','www.fake.'),url.replace('https','http'), 'https://www.facebook.com.evil.org/'+id,
    'https://user@www.facebook.com/'+id, 'https://www.facebook.com/login?next='+id, 123456]) assert.equal(pageId(bad),null);
  assert.equal(pageId(url+'&ref=blue'),id);
  assert.equal(pageId('https://facebook.com/people/test/'+id+'/'),id);
  assert.equal(choosePage({matches:[url,url]}),id);
  assert.throws(()=>choosePage({matches:[url,pageLink('12345678')]}),/uma única/);
  assert.throws(()=>choosePage({matches:[url]},'12345678'),/vinculada/);
  assert.throws(()=>choosePage({matches:[]},'https://www.facebook.com/me'),/ID/);
  assert.throws(()=>choosePage({matches:[],incomplete:true}),/uma única/);
});

test('nome visível por label ou aria-labelledby é válido. Campos duplicados, ocultos ou em outro site são recusados',t=>{
  const field = (label,hidden=false)=>({getClientRects:()=>[1],checkVisibility:()=>!hidden,
    closest:()=>null,labels:[{innerText:label}],getAttribute:k=>k==='aria-labelledby'&&!label?'page-label':null});
  let nodes=[field('Nome da Página (obrigatório)'),field('Nome da Página',true),field('Pesquisar')];
  globalThis.document={querySelectorAll:()=>nodes,getElementById:()=>({innerText:'Page name (required)'})};
  globalThis.location=new URL('https://www.facebook.com/pages/creation/');
  t.after(()=>{delete globalThis.location;delete globalThis.document;});
  assert.equal(formControl('name'),nodes[0]);
  nodes.push(field(null));
  assert.equal(formControl('name'),false);
  nodes=[nodes.at(-1)];
  assert.equal(formControl('name'),nodes[0]);
  globalThis.location=new URL('https://example.org/pages/creation/');
  assert.equal(formControl('name'),false);
});

test('agente antigo não recebe a fase nem avança com HTTP 200, um clique ou aviso de criação',async t=>{
  const {agent,get}=await setup(t);
  assert.equal((await agent('next',undefined,false)).plan,null);
  await assert.rejects(agent('update',{plan_id:1,status:'running'},false),{status:409});
  await assert.rejects(agent('update',{plan_id:1,day_current:6,phase:'warm_page'}),{status:409});
  const body={plan_id:1,started_at:12,activities:[{message:'Página criada: '+url,status:'loaded',visit:{http:200}},'Clicou em criar']};
  assert.equal((await agent('session',body,false)).failed,true);
  assert.equal((await agent('session',body,false)).duplicate,true);
  const p=await get();
  assert.equal(p.sessions_today,0);
  assert.equal(p.day_current,5);
  assert.match(p.error,/Página não confirmada/);
});

test('FB-001 distingue a escolha do tipo de Página e a revisão dos termos, sem aceitar ou enviar',async t=>{
  const dialog={getClientRects:()=>[1],checkVisibility:()=>true};
  globalThis.document={querySelectorAll:()=>[dialog]};
  globalThis.location=new URL('https://www.facebook.com/');
  t.after(()=>{delete globalThis.location;delete globalThis.document;});
  for(const [expected,screen,reason] of [
    ['choice','Criar\nQual opção é a melhor para você?\nPágina pública\nAtualize seu perfil existente\nAvançar',/Página pública/],
    ['terms','Criar nova Página\nAo selecionar "Começar", você concorda com os Termos da Página do Facebook.\nComeçar',/Termos da Página/]
  ]){
    dialog.innerText=screen;
    assert.equal(creationGate(),expected);
    const {stage,sql}=await setup(t);
    const page=browser({exists:false,gate:creationGate()});
    const {saved,error}=await stage(page);
    assert.match(error,reason);
    assert.equal(saved.sessions_today,0);
    assert.equal(saved.status,'failed');
    assert.deepEqual(page.calls,['https://www.facebook.com/pages/?category=your_pages','https://www.facebook.com/pages/creation/']);
    assert.equal(sql.prepare("SELECT count(*) AS n FROM settings WHERE key LIKE 'warmup_page_submit_%'").get().n,0);
  }
  dialog.checkVisibility=()=>false;
  assert.equal(creationGate(),null);
});

test('campo de nome ausente é falha obrigatória, sem clique nem contagem. Retomar mantém o dia',async t=>{
  const {stage,api}=await setup(t);
  const page=browser({exists:false,noName:true});
  const {saved,error}=await stage(page);
  assert.match(error,/campo de nome/);
  assert.equal(saved.status,'failed');
  assert.equal(saved.sessions_today,0);
  assert.equal(saved.day_current,5);
  assert.ok(!page.calls.includes('submit'));
  await api('warmup/plans/1/resume',{});
  const retry=await stage(browser({exists:false}),200);
  assert.equal(retry.error,null);
  assert.equal(retry.saved.page_url,url);
  assert.equal(retry.saved.sessions_today,1);
});

test('criação incerta bloqueia um segundo envio inclusive após retomada. Página já existente é reconciliada',async t=>{
  const {stage,api}=await setup(t);
  const page=browser({exists:false,noResult:true});
  const first=await stage(page);
  assert.equal(first.saved.status,'failed');
  assert.equal(first.saved.sessions_today,0);
  assert.equal(first.saved.page_url,null);
  await api('warmup/plans/1/resume',{});
  const second=await stage(page,200);
  assert.match(second.error,/anterior sem confirmação/);
  assert.equal(page.calls.filter(x=>x==='submit').length,1);
  await api('warmup/plans/1/resume',{});
  const found=await stage(browser(),300);
  assert.equal(found.saved.page_url,url);
  assert.equal(found.saved.sessions_today,1);
});

test('HTTP 200 com leitura lenta consulta a lista uma vez mais sem recriar a Página',async t=>{
  const {stage,sql}=await setup(t);
  sql.prepare('UPDATE accounts SET page=?').run(url);
  const page=browser({reads:['loading']});
  const {saved,events,error}=await stage(page);
  assert.equal(error,null);
  assert.equal(saved.page_url,url);
  assert.equal(saved.sessions_today,1);
  assert.equal(page.calls.filter(x=>x.includes('category=your_pages')).length,2);
  assert.equal(page.calls.includes('submit'),false);
  assert.equal(events.filter(e=>e.status==='failed_recovery').length,1);
});

test('dia 5 não adota Página que o perfil já tinha com o mesmo nome. Sem vínculo nem reserva, nada é criado',async t=>{
  const {stage,sql}=await setup(t);
  const page=browser();
  const {saved,error,plan}=await stage(page);
  assert.equal(plan.page_reserved,false);
  assert.match(error,/já administra uma Página chamada “Loja Teste” \(ID 100064422337771\), que não foi criada por este plano/);
  assert.equal(saved.status,'failed');
  assert.equal(saved.page_url,null);
  assert.equal(saved.sessions_today,0);
  assert.equal(saved.day_current,5);
  assert.ok(!page.calls.includes('submit'));
  assert.ok(!page.calls.includes(url));
  assert.equal(sql.prepare("SELECT count(*) n FROM settings WHERE key LIKE 'warmup_page_submit_%'").get().n,0);
});

test('Central recusa confirmar Página pré-existente mesmo vinda de um agente antigo. Vínculo do operador ou reserva do plano liberam',async t=>{
  for (const allow of [null,'link','reserve']) {
    const {agent,sql}=await setup(t);
    if (allow==='link') sql.prepare('UPDATE accounts SET page=?').run(url);
    if (allow==='reserve') sql.prepare("INSERT INTO settings(key,value,updated_at) VALUES('warmup_page_submit_1','1',1)").run();
    await agent('update',{plan_id:1,current_step:'Verificando Página'});
    const verify=()=>agent('page',{plan_id:1,day:5,profile:'71',phase:'create_page',session:0,proof,action:'verify'});
    if (!allow) {
      await assert.rejects(verify(),{status:409,message:/já existia no perfil e não foi criada por este plano/});
      assert.equal(sql.prepare('SELECT page FROM accounts').get().page,null);
      continue;
    }
    assert.equal((await verify()).verified,true);
    assert.equal(sql.prepare('SELECT page FROM accounts').get().page,url);
  }
  // A reserva de outro plano da mesma conta não serve como prova.
  const {agent,sql}=await setup(t);
  sql.prepare("INSERT INTO settings(key,value,updated_at) VALUES('warmup_page_submit_1','99',1)").run();
  await agent('update',{plan_id:1,current_step:'Verificando Página'});
  await assert.rejects(agent('page',{plan_id:1,day:5,profile:'71',phase:'create_page',session:0,proof,action:'verify'}),{status:409});
});

test('dia 6 com HTTP 200 e tela vazia aguarda o conteúdo na aba antes de ler a lista e validar o ID',async t=>{
  const {stage,sql}=await setup(t,'warm_page');
  sql.prepare('UPDATE accounts SET page=?').run(url);
  const list='https://www.facebook.com/pages/?category=your_pages';
  const page=browser({documents:[{ready:false},{ready:true},{ready:false},{ready:true},{ready:false},{ready:true}]});
  const {events,saved,error}=await stage(page);
  assert.equal(error,null);
  assert.deepEqual(page.contentWaits.map(w=>w.url),[list,url,url]);
  assert.ok(page.contentWaits.every(w=>w.timeout===6000 && w.polling===250));
  assert.equal(page.calls.filter(x=>x===list).length,1);
  assert.equal(page.calls.filter(x=>x===url).length,2);
  assert.deepEqual(events.filter(e=>e.visit).map(e=>[e.message,e.status]),[
    ['Páginas gerenciadas','loaded'],['Verificar acesso à Página','loaded'],['Conferir Página antes da publicação','loaded']
  ]);
  assert.equal(saved.day_current,6);
  assert.equal(saved.sessions_today,1);
  assert.equal(saved.page_url,url);
  assert.ok(!page.calls.includes('submit'));
});

test('segunda abertura recupera lista que permaneceu vazia na primeira tentativa, sem duplicar a sessão',async t=>{
  const {stage,sql}=await setup(t,'warm_page');
  sql.prepare('UPDATE accounts SET page=?').run(url);
  const page=browser({documents:[{ready:false},{ready:false},{ready:true}]});
  const {events,saved,error}=await stage(page);
  assert.equal(error,null);
  assert.equal(page.calls.filter(x=>x.includes('category=your_pages')).length,2);
  assert.equal(events[0].status,'unverified');
  assert.equal(events[0].visit.http,200);
  assert.equal(events[1].status,'failed_recovery');
  assert.equal(events[2].status,'loaded');
  assert.equal(saved.sessions_today,1);
  assert.equal(saved.day_current,6);
});

test('lista sem conteúdo nas duas tentativas não serve como prova de ausência nem autoriza criar',async t=>{
  const {stage,sql}=await setup(t);
  const page=browser({exists:false,documents:Array(4).fill({ready:false})});
  const {events,saved,error}=await stage(page);
  assert.match(error,/sem conteúdo após duas tentativas/);
  assert.equal(page.calls.length,2);
  assert.equal(events.filter(e=>e.status==='unverified').length,2);
  assert.equal(saved.sessions_today,0);
  assert.equal(saved.page_url,null);
  assert.equal(sql.prepare("SELECT count(*) n FROM settings WHERE key LIKE 'warmup_page_submit_%'").get().n,0);
});

test('ao aguardar o conteúdo, login, desafio ou redirecionamento interrompem a leitura sem nova tentativa',async t=>{
  for (const final of [{url:'https://www.facebook.com/login/?next=privado'}, {restricted:true},
    {url:'https://www.facebook.com/pages/?category=liked'}]) {
    const {stage}=await setup(t,'warm_page');
    const page=browser({documents:[{ready:false},final]});
    const {events,saved,error}=await stage(page);
    assert.ok(error);
    assert.equal(page.calls.length,1);
    assert.equal(saved.sessions_today,0);
    assert.equal(saved.day_current,6);
    assert.ok(!events.some(e=>e.status==='loaded'||e.status==='failed_recovery'));
    assert.doesNotMatch(JSON.stringify(events),/privado/);
  }
});

test('dia 5 com controle de administração lento verifica o mesmo ID mais uma vez antes de vincular',async t=>{
  const {stage,sql}=await setup(t);
  sql.prepare('UPDATE accounts SET page=?').run(name);
  const page=browser({adminTimeouts:1});
  const {events,saved,error}=await stage(page);
  assert.equal(error,null);
  assert.equal(page.calls.filter(x=>x===url).length,2);
  assert.equal(page.calls.filter(x=>x.includes('category=your_pages')).length,1);
  assert.equal(events.filter(e=>e.status==='page_verified').length,1);
  assert.ok(!page.calls.includes('submit'));
  assert.equal(saved.page_url,url);
  assert.equal(saved.sessions_today,1);
});

test('indisponibilidade persistente informa o motivo sem enviar, reservar ou consumir sessão',async t=>{
  const {stage,sql}=await setup(t);
  const page=browser({reads:['loading','heading']});
  const {saved,error}=await stage(page);
  assert.match(error,/seção de Páginas gerenciadas/);
  assert.equal(saved.day_current,5);
  assert.equal(saved.sessions_today,0);
  assert.equal(page.calls.length,2);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM settings WHERE key LIKE 'warmup_page_submit_%'").get().n,0);
});

test('após um envio, aguarda a atualização da lista sem reenviar o formulário',async t=>{
  const {stage}=await setup(t);
  const page=browser({reads:[{matches:[]},{matches:[]},{matches:[url]}]});
  const {saved,error}=await stage(page);
  assert.equal(error,null);
  assert.equal(saved.page_url,url);
  assert.equal(page.calls.filter(x=>x==='submit').length,1);
  assert.equal(page.calls.filter(x=>x.includes('category=your_pages')).length,3);
  // Sair antes da resposta do envio pode cancelar a criação.
  assert.deepEqual(page.submitWaits,['submit']);
});

test('vínculo antigo por nome exige correspondência única e gestão antes de gravar o link',async t=>{
  assert.equal(legacyPageName('  Loja   Teste '),name);
  for(const bad of ['https://example.org/teste','facebook.com/pagina','/me',url,id,'@loja','Nenhuma']) {
    assert.equal(legacyPageName(bad),'');
  }
  for(const [options,success] of [[{exists:false},false],[{noAdmin:true},false],
    [{reads:[{matches:[url,pageLink('123456789')]}]},false],[{},true]]) {
    const {stage,sql}=await setup(t);
    sql.prepare('UPDATE accounts SET page=?').run(name.toLowerCase());
    const page=browser(options);
    const {saved,error}=await stage(page);
    assert.equal(!error,success);
    assert.equal(saved.sessions_today,success?1:0);
    assert.equal(saved.page_url,success?url:name.toLowerCase());
    assert.ok(!page.calls.includes('submit'));
    assert.ok(!page.calls.some(x=>x.includes('creation')));
  }
});

test('retomada permite corrigir um nome desatualizado para o ID já vinculado, mantendo dia 6',async t=>{
  const {api,sql,stage}=await setup(t,'warm_page');
  sql.prepare('UPDATE accounts SET page=?').run(url);
  sql.exec("UPDATE warmup_plans SET status='failed', page_name='Nome anterior'");
  const [plan]=(await api('warmup/plans')).plans;
  assert.equal(plan.page_id,id);
  const resume=body=>api('warmup/plans/1/resume',body);
  const body={previous_name:plan.page_name,page_name:name,page_url:url};
  await assert.rejects(resume({...body,page_url:'123456789'}),{status:409});
  await assert.rejects(resume({...body,previous_name:'Outro'}),{status:409});
  await assert.rejects(resume({...body,page_name:'   '}),{status:400});
  await resume(body);
  const page=browser();
  const {saved,error}=await stage(page);
  assert.equal(error,null);
  assert.equal(saved.page_name,name);
  assert.equal(saved.day_current,6);
  assert.equal(saved.sessions_today,1);
  assert.equal(saved.page_url,url);
  assert.equal(page.calls.includes('submit'),false);
});

test('retomada dos planos com nome no campo de vínculo só aceita o nome cadastrado',async t=>{
  const {api,sql,stage}=await setup(t);
  sql.prepare('UPDATE accounts SET page=?').run(name);
  sql.exec("UPDATE warmup_plans SET status='failed',page_name='Antigo'");
  const [plan]=(await api('warmup/plans')).plans;
  assert.equal(plan.page_lookup,name);
  const body={previous_name:'Antigo',page_name:name,page_url:name};
  await assert.rejects(api('warmup/plans/1/resume',{...body,page_name:'Outra'}),{status:400});
  await api('warmup/plans/1/resume',body);
  const page=browser();
  const {saved,error}=await stage(page);
  assert.equal(error,null);
  assert.equal(saved.day_current,5);
  assert.equal(saved.page_url,url);
  assert.equal(saved.sessions_today,1);
  assert.equal(page.calls.includes('submit'),false);
});

test('duas sessões verificadas vinculam a Página uma vez e avançam para o dia 6 sem recriar',async t=>{
  const {stage,sql}=await setup(t);
  const page=browser({exists:false});
  const first=await stage(page);
  assert.equal(first.saved.page_url,url);
  assert.ok(first.events.some(e=>e.status==='page_verified'));
  sql.exec('UPDATE warmup_plans SET next_session_at=0');
  const second=await stage(page,200);
  assert.equal(page.calls.filter(x=>x==='submit').length,1);
  assert.equal(second.saved.day_current,6);
  assert.equal(second.saved.phase,'warm_page');
  assert.equal(second.saved.sessions_today,0);
});

test('dia 6 legado com duas falhas no nome recupera o vínculo sem voltar ao perfil',async t=>{
  const {stage,addLegacy}=await setup(t,'warm_page');
  for(let n=0;n<2;n++)addLegacy('Erro ao preencher nome: Waiting for selector');
  const page=browser({exists:false});
  const {saved,plan,error}=await stage(page);
  assert.equal(error,null);
  assert.equal(plan.repair_page,true);
  assert.equal(plan.page_proof.activity,'search');
  assert.equal(saved.day_current,6);
  assert.equal(saved.sessions_today,1);
  assert.equal(saved.page_url,url);
  assert.ok(page.calls.includes('submit'));
  assert.ok(!page.calls.includes('publish'));
  assert.ok(!page.calls.some(x=>x.endsWith('/me')));
});

test('dia 6 com um clique antigo ou falta de evidência não cria automaticamente',async t=>{
  const {stage,addLegacy,next}=await setup(t,'warm_page');
  assert.equal((await next()).repair_page,false);
  addLegacy('Erro ao preencher nome: x');
  addLegacy('Clicou em criar');
  const page=browser({exists:false});
  const {saved}=await stage(page);
  assert.equal(saved.status,'failed');
  assert.equal(saved.sessions_today,0);
  assert.ok(!page.calls.includes('submit'));
  assert.ok(!page.calls.includes('search'));
});

test('ausência de administrador ou perfil ativo errado bloqueia buscas e post',async t=>{
  for (const [params,reason] of [[{noAdmin:true},/controles de administração/],[{actor:false},/confirmar o perfil ativo/],
    [{actor:'conflict'},/perfil ativo não corresponde/]]) {
    const {stage,sql}=await setup(t,'warm_page');
    sql.prepare('UPDATE accounts SET page=?').run(url);
    const page=browser(params);
    const {saved,error}=await stage(page);
    assert.match(error,reason);
    assert.equal(saved.sessions_today,0);
    assert.equal(saved.status,'failed');
    assert.ok(!page.calls.includes('search'));
    assert.ok(!page.calls.includes('publish'));
  }
});

test('uma busca inconclusiva permite publicação confirmada na Página. Zero atividades não consome sessão',async t=>{
  for(const post of [true,false]) {
    const {stage,sql}=await setup(t,'warm_page');
    sql.prepare('UPDATE accounts SET page=?').run(url);
    const page=browser({noResult:true,post});
    const {saved,plan}=await stage(page);
    assert.equal(saved.sessions_today,post?1:0);
    assert.equal(plan.page_proof.activity,post?'publication':undefined);
    assert.equal(page.calls.filter(x=>x==='publish').length,post?1:0);
  }
});

test('Central recusa troca de conta, nome ou ID, repetição da reserva e confirmação após pausa',async t=>{
  const {agent,sql,api}=await setup(t);
  await agent('update',{plan_id:1,current_step:'Verificando Página'});
  const body={plan_id:1,day:5,profile:'71',phase:'create_page',session:0,proof};
  await agent('page',{...body,action:'reserve'});
  await assert.rejects(agent('page',{...body,action:'reserve'}),{status:409});
  const verify=(data)=>agent('page',{...body,action:'verify',...data});
  for(const invalid of [{profile:'9'},{proof:{...proof,name:'Outra'}},{proof:{...proof,id:'me'}},{proof:{...proof,admin:false}}]){
    await assert.rejects(verify(invalid),{status:409});
  }
  sql.exec("UPDATE accounts SET page='12345678'");
  await assert.rejects(verify(),{status:409});
  sql.exec("UPDATE accounts SET page=NULL");
  await api('warmup/plans/1/pause',{});
  await assert.rejects(verify(),{status:409});
  assert.equal(sql.prepare('SELECT page FROM accounts').get().page,null);
});

test('lista em carregamento ou sugestões com o mesmo nome não comprovam acesso nem ausência',t=>{
  const item=(innerText,index,href)=>({innerText,textContent:innerText,index,href,checkVisibility:()=>true,getClientRects:()=>[1],
    getAttribute:()=>null,closest:s=>s.startsWith('main')?root:null,compareDocumentPosition(other){return other.index>index?4:2;}});
  const headings=[item('Páginas que você gerencia',1),item('Páginas sugeridas',4)];
  const links=[item('Criar uma página',2,'https://www.facebook.com/pages/creation/'),item(name,5,url)];
  const busy=[];
  const root={innerText:'',querySelectorAll:s=>s.startsWith('[aria-busy')?busy:s==='a[href]'?links:[]};
  globalThis.document={querySelectorAll:s=>s.startsWith('h1')?headings:[]};
  globalThis.location=new URL('https://www.facebook.com/pages/?category=your_pages');
  t.after(()=>{delete globalThis.document;delete globalThis.location;});
  assert.equal(managedList(name),false);
  root.innerText='Você ainda não tem nenhuma Página';
  assert.equal(choosePage(managedList(name),null),null);
  root.innerText='';
  links.push(item(name,3,url));
  assert.equal(choosePage(managedList(name),null),id);
  busy.push({...item('Oculto',2),checkVisibility:()=>false});
  assert.equal(choosePage(managedList(name),null),id);
  busy.push(item('Carregando',2));
  assert.equal(managedList(name),false);
});

test('lista da FB-001 com texto comum e sem contador cruza Suas Páginas com os cartões antes de indicar ausência',t=>{
  const item=(innerText,index,href)=>({innerText,textContent:innerText,index,href,checkVisibility:()=>true,getClientRects:()=>[1],
    getAttribute:()=>null,closest:s=>s.startsWith('main')?root:null,compareDocumentPosition(other){return other.index>index?4:2;}});
  const title=item('Páginas que você gerencia',1);
  const links=[item('',2,url+'&__tn__=%3C'),item('Loja anterior',3,url),
    item('Mensagens',4,'https://www.facebook.com/latest/inbox/all?asset_id=123456')];
  const buttons=[item('Criar post',5)];
  const menu=[item('Suas Páginas',0,'https://www.facebook.com/pages/?category=your_pages&ref=bookmarks'),
    item('Loja anterior',1,'https://www.facebook.com/'+id)];
  const nav={...item('Páginas',0),querySelectorAll:()=>menu};
  const root={innerText:'Páginas que você gerencia',querySelectorAll:s=>s==='a[href]'?links:s.startsWith('button')?buttons:[]};
  globalThis.document={querySelectorAll:s=>s.includes('span')?[title]:s.startsWith('nav')?[nav]:[]};
  globalThis.location=new URL('https://www.facebook.com/pages/?category=your_pages');
  t.after(()=>{delete globalThis.document;delete globalThis.location;});
  assert.equal(choosePage(managedList('Loja anterior'),null),id);
  assert.equal(choosePage(managedList(name),null),null);
  menu[1].href='https://www.facebook.com/1234567';
  assert.equal(managedList(name),false);
  menu[1].href=url;
  buttons.push(item('Ver mais',6));
  assert.throws(()=>choosePage(managedList(name),null),/uma única/);
  buttons.length=0;
  assert.equal(managedList(name),false);
  // Layout com dois cartões. O ID comercial do compositor não é o ID da Página.
  title.innerText=title.textContent='Páginas que Maria D’Ávila gerencia';
  const otherId='123456789';
  menu.push(item(name,2,pageLink(otherId)));
  links.push(item('Foto do perfil da página '+name,5,pageLink(otherId)),item(name,6,pageLink(otherId)),
    item('Criar post',7,'https://www.facebook.com/123456789001/?modal=composer'));
  buttons.push(item('Criar post',8));
  assert.equal(choosePage(managedList(name),pageLink(otherId)),otherId);
  assert.equal(choosePage(managedList('Página nova'),null),null);
  title.innerText=title.textContent='Páginas que Maria D’Ávila segue';
  assert.equal(managedList(name),false);
  assert.deepEqual(managedList(name,true),{reason:'heading'});
});

test('lista sem cabeçalho exige aviso explícito de ausência dentro da área gerenciada',t=>{
  const root={querySelector:()=>null,querySelectorAll:()=>[]};
  const item={innerText:'Você ainda não tem nenhuma Página.',getClientRects:()=>[1],
    get textContent(){return this.innerText;},closest:s=>s.startsWith('main')?root:null,getAttribute:()=>null};
  globalThis.document={querySelectorAll:()=>[item]};
  globalThis.location=new URL('https://www.facebook.com/pages/?category=your_pages');
  t.after(()=>{delete globalThis.document;delete globalThis.location;});
  assert.equal(choosePage(managedList(name),null),null);
  item.innerText='Criar uma Página';
  assert.equal(managedList(name),false);
  item.innerText='Nenhuma página encontrada';
  assert.equal(managedList(name),false);
  item.innerText='Você não gerencia nenhuma Página';
  globalThis.location.search='?category=liked';
  assert.equal(managedList(name),false);
});

test('a gestão pode exibir o nome no menu e como botão, mas exige a mesma Página e o autor correto',t=>{
  const node=(innerText,href)=>({innerText,href,getClientRects:()=>[1],checkVisibility:()=>true,
    closest:()=>null,getAttribute:()=>null});
  const headings=[node('Gerenciar Página'),node(name)];
  const nav={...node('Navegação na Página'),querySelectorAll:()=>headings};
  const root={querySelectorAll:s=>s.startsWith('button')?[node(name)]:[]};
  const actor=node('Seu perfil',url);
  const banner={querySelectorAll:()=>[actor]};
  globalThis.document={querySelector:s=>s.startsWith('main')?root:banner,querySelectorAll:s=>s.startsWith('nav')?[nav]:[]};
  globalThis.location=new URL(url);
  t.after(()=>{delete globalThis.document;delete globalThis.location;});
  assert.ok(adminPage(name));
  assert.ok(pageControl('actor',id,name));
  actor.href=pageLink('987654321');
  assert.equal(pageControl('actor',id,name),false);
  headings[1].innerText='Outra Página';
  assert.equal(adminPage(name),false);
  actor.href=url;
  assert.equal(pageControl('actor',id,name),false);
});

test('identificação do perfil ativo: link direto, conferência via /me/ e perfil ou Central de Anúncios de outra conta',t=>{
  const node=(innerText,href,label=null)=>({innerText,href,getClientRects:()=>[1],checkVisibility:()=>true,
    closest:()=>null,getAttribute:k=>k==='aria-label'?label:null});
  const main={querySelectorAll:s=>s.startsWith('h1')?[node(name)]:[]};
  let links=[], buttons=[];
  const banner={querySelectorAll:s=>s==='a[href]'?links:buttons};
  globalThis.location=new URL(url);
  globalThis.document={querySelector:s=>s.startsWith('main')?main:banner,querySelectorAll:()=>[]};
  t.after(()=>{delete globalThis.location;delete globalThis.document;});
  links=[node('Seu perfil',url)];
  assert.equal(pageControl('identify',id,name),'direct');
  assert.equal(pageControl('actor',id,name),true);
  links=[node('Seu perfil',pageLink('987654321'))];
  assert.equal(pageControl('identify',id,name),'conflict');
  assert.equal(pageControl('actor',id,name),false);
  // Sem o link direto, o botão da conta e a Central de Anúncios só liberam a consulta a /me/.
  links=[node('Central de Anúncios','https://www.facebook.com/'+id+'/ad_center/')];
  buttons=[node('','', 'Conta, seu perfil')];
  assert.equal(pageControl('identify',id,name),'self');
  assert.equal(pageControl('actor',id,name),false);
  assert.equal(pageControl('actor',id,name,null,'987654321'),false);
  assert.equal(pageControl('actor',id,name,null,id),true);
  links=[node('Central de Anúncios','https://www.facebook.com/987654321/ad_center/')];
  assert.equal(pageControl('identify',id,name),'conflict');
  buttons=[];
  links=[node('Central de Anúncios','https://www.facebook.com/'+id+'/ad_center/')];
  assert.equal(pageControl('identify',id,name),false);
});

test('formulário do Dolphin distingue caixa de pesquisa, prévia e categoria efetivamente adicionada',t=>{
  const form={};
  const node=(innerText,label,preview=false)=>({innerText,getAttribute:k=>k==='aria-label'?label:null,
    getClientRects:()=>[1],checkVisibility:()=>true,
    closest:s=>s.startsWith('form')?form:preview&&s.includes('complementary')?{}:null});
  const category='Compras e varejo';
  const inputs=[node('','Pesquisar no Facebook'),node('','Pesquisar categoria'),node('','Pesquisar categoria',true)];
  const buttons=[node(category),node('Criar uma Página')];
  globalThis.document={querySelectorAll:s=>s.startsWith('input')?inputs:buttons};
  globalThis.location=new URL('https://www.facebook.com/pages/creation/?ref_type=profile_switcher_unified_creation');
  t.after(()=>{delete globalThis.document;delete globalThis.location;});
  assert.equal(formControl('category'),inputs[1]);
  assert.equal(formControl('submit',category),false);
  buttons.push(node('','Remover '+category));
  assert.equal(formControl('submit',category),buttons[1]);
  assert.equal(formControl('submit','Restaurante'),false);
  buttons[1].disabled=true;
  assert.equal(formControl('submit',category),false);
});

test('autor homônimo com outro ID, caixa genérica e perfil pessoal não autorizam Publicar',t=>{
  const element=(innerText,href)=>({innerText,href,getClientRects:()=>[1],checkVisibility:()=>true,
    getAttribute:()=>null,closest:()=>null});
  let clicks=0;
  const actor=element('Seu perfil',url);
  const author=element(name,pageLink('12345678'));
  const editors=[element('Texto simples')];
  const button={...element('Publicar'),click:()=>{clicks++;}};
  const main={querySelectorAll:()=>[element(name)]};
  const banner={querySelectorAll:()=>[actor]};
  const dialog={...element(''),querySelectorAll:s=>s.startsWith('h1')?[element('Criar publicação')]:s==='a[href]'?[author]:
    s.startsWith('button')?[button]:editors};
  globalThis.location=new URL(url);
  globalThis.document={querySelector:s=>s.startsWith('main')?main:banner,querySelectorAll:()=>[dialog]};
  t.after(()=>{delete globalThis.location;delete globalThis.document;});
  const publish=()=>pageControl('publish',id,name,'Texto simples');
  assert.equal(publish(),false);
  author.href=url;
  actor.href='https://www.facebook.com/me';
  assert.equal(publish(),false);
  actor.href=url;
  editors.push(element('Texto simples'));
  assert.equal(publish(),false);
  editors.pop();
  assert.equal(clicks,0);
  assert.equal(publish(),true);
  assert.equal(clicks,1);
});

test('bloqueia outra execução da mesma Página e revalida o plano antes de publicar',async t=>{
  const {agent,api,next,sql}=await setup(t,'warm_page');
  sql.prepare('UPDATE accounts SET page=?').run(url);
  const start={plan_id:1,current_step:'Iniciando perfil',status:'running'};
  await agent('update',start);
  assert.equal(await next(),null);
  await assert.rejects(agent('update',start),{status:409});
  await agent('update',{plan_id:1,current_step:'Verificando Página'});
  const body={plan_id:1,day:6,profile:'71',phase:'warm_page',session:0,proof};
  await agent('page',{...body,action:'verify'});
  const publish=()=>agent('page',{...body,action:'publish'});
  assert.equal((await publish()).verified,true);
  sql.exec("UPDATE accounts SET page='12345678'");
  await assert.rejects(publish(),{status:409});
  sql.prepare('UPDATE accounts SET page=?').run(url);
  await api('warmup/plans/1/pause',{});
  await assert.rejects(publish(),{status:409});
});

// FB-007, 21/12/2026: um cartão usa o nome de usuário no endereço
// (/powerplataformacademiabr) e não tem ID. O menu “Suas Páginas” tem.
test('cartão sem ID no endereço é conferido pelo ID do menu Suas Páginas',t=>{
  const item=(innerText,index,href)=>({innerText,textContent:innerText,index,href,checkVisibility:()=>true,getClientRects:()=>[1],
    getAttribute:()=>null,closest:s=>s.startsWith('main')?root:null,compareDocumentPosition(other){return other.index>index?4:2;}});
  const title=item('Páginas que você gerencia',1);
  const gato='100091595270661', academia='100084530496368';
  const links=[item('Querido Gato',2,pageLink(gato)),item('Academia Microsoft',3,'https://www.facebook.com/academiamicrosoftbr')];
  const buttons=[item('Criar post',4),item('Criar post',5)];
  const menu=[item('Suas Páginas',0,'https://www.facebook.com/pages/?category=your_pages&ref=bookmarks'),
    item('Querido Gato',1,'https://www.facebook.com/'+gato),item('Academia Microsoft',2,pageLink(academia))];
  const nav={...item('Páginas',0),querySelectorAll:()=>menu};
  const root={innerText:'Páginas que você gerencia',querySelectorAll:s=>s==='a[href]'?links:s.startsWith('button')?buttons:[]};
  globalThis.document={querySelectorAll:s=>s.includes('span')?[title]:s.startsWith('nav')?[nav]:[]};
  globalThis.location=new URL('https://www.facebook.com/pages/?category=your_pages');
  t.after(()=>{delete globalThis.document;delete globalThis.location;});
  // A Página nova ainda não existe: a lista está completa e sem o nome.
  assert.deepEqual(managedList('Sarah MacDonald'),{matches:[],incomplete:false});
  assert.equal(choosePage(managedList('Sarah MacDonald'),null),null);
  // O nome no cartão sem ID não basta para adotar a Página.
  assert.throws(()=>choosePage(managedList('Academia Microsoft'),null),/uma única/);
  // Duas Páginas do menu com o nome do cartão: não dá para saber qual é.
  menu.push(item('Academia Microsoft',3,pageLink('100084530496369')));
  assert.equal(managedList('Sarah MacDonald'),false);
  assert.deepEqual(managedList('Sarah MacDonald',true),{reason:'conflict'});
  menu.pop();
  // Cartão sem ID e sem Página correspondente no menu.
  links[1].innerText=links[1].textContent='Outra Página';
  assert.deepEqual(managedList('Sarah MacDonald',true),{reason:'conflict'});
  // Todos os cartões sem ID no endereço.
  links[1].innerText=links[1].textContent='Academia Microsoft';
  links[0].href='https://www.facebook.com/queridogato';
  assert.deepEqual(managedList('Sarah MacDonald'),{matches:[],incomplete:false});
  menu.splice(1,1);
  assert.deepEqual(managedList('Sarah MacDonald',true),{reason:'conflict'});
});

// FB-007 e FB-008, 21/12/2026: “Criar uma Página” fica fora do elemento do
// formulário. A categoria adicionada continua obrigatória.
test('botão Criar uma Página fora do formulário exige a categoria adicionada no formulário',t=>{
  const form={};
  const node=(innerText,label,inForm=true)=>({innerText,getAttribute:k=>k==='aria-label'?label:null,
    getClientRects:()=>[1],checkVisibility:()=>true,closest:s=>s.startsWith('form')&&inForm?form:null});
  const category='Compras e varejo';
  const submit=node('Criar uma Página',null,false);
  const buttons=[node(category),submit];
  globalThis.document={querySelectorAll:()=>buttons};
  globalThis.location=new URL('https://www.facebook.com/pages/creation/?ref_type=profile_switcher_unified_creation');
  t.after(()=>{delete globalThis.document;delete globalThis.location;});
  assert.equal(formControl('submit',category),false);
  // “Remover <categoria>” fora do formulário, como na prévia, não vale.
  buttons.push(node('','Remover '+category,false));
  assert.equal(formControl('submit',category),false);
  buttons.pop();
  buttons.push(node('','Remover '+category));
  assert.equal(formControl('submit',category),submit);
  assert.equal(formControl('submit','Restaurante'),false);
  // Dois marcadores iguais: a seleção é ambígua.
  buttons.push(node('','Remover '+category));
  assert.equal(formControl('submit',category),false);
});
