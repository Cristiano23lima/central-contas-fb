import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { expireStalledSessions } from '../src/warmup.js';
import { fixture } from './helpers/operations-db.js';
import { createReport } from '../agent/history.mjs';
import { inspectDocument } from '../agent/navigation.mjs';
import createBM, { businessId } from '../agent/routines/create-bm.mjs';
import warmPage, { pageControl, pagePosts, publishState, visibleControls } from '../agent/routines/warm-page.mjs';
import { categoryLabel, enter, ensureRendering, pageLink, pageRenders, press, write } from '../agent/routines/create-page.mjs';
import { getCategoryLabels } from '../agent/content.mjs';

async function setup(t, codes = ['FB-001']) {
  const {api,sql,env} = fixture();
  t.after(()=>sql.close());
  for (const [i,code] of codes.entries()) {
    await api('accounts',{name:'Conta '+code,code});
    sql.prepare('UPDATE accounts SET dolphin_profile_id=? WHERE id=?').run(String(71+i),i+1);
  }
  const {token}=await api('warmup/agent-token',{});
  async function agent(path,body) {
    const response=await worker.fetch(new Request('http://localhost/api/warmup/agent/'+path+(body?'':'?limit=5'),{
      method:body?'POST':'GET',body:JSON.stringify(body),
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','X-Page-Check':'1'}
    }),env);
    const data=await response.json();
    if(response.status!==200) throw Object.assign(Error(data.error),{status:response.status});
    return data;
  }
  const queue=async()=>(await agent('next')).plans.map(p=>p.id);
  const plan=async id=>sql.prepare('SELECT * FROM warmup_plans WHERE id=?').get(id);
  return {api,sql,env,agent,queue,plan};
}

const report = (plan_id,started_at,extra={}) => ({plan_id,day:1,phase:'warm_profile',started_at,finished_at:started_at+1,
  activities:[{message:'Feed do Facebook',status:'loaded',visit:{final:'https://www.facebook.com/'}}],...extra});

test('sessão em andamento não volta para a fila nem ocupa a vaga de outro plano',async t=>{
  const {api,agent,queue}=await setup(t,['FB-001','FB-002']);
  await api('warmup/plans',{account_id:1});
  await api('warmup/plans',{account_id:2});
  assert.deepEqual((await queue()).sort(),[1,2]);
  await agent('update',{plan_id:1,current_step:'Navegando',status:'running'});
  assert.deepEqual(await queue(),[2]);
});

test('plano novo não abre o perfil enquanto a sessão do plano cancelado da mesma conta continua',async t=>{
  const {api,agent,queue,plan}=await setup(t);
  await api('warmup/plans',{account_id:1});
  await queue();
  await agent('update',{plan_id:1,current_step:'Navegando',status:'running'});
  await api('warmup/plans/1/cancel',{});
  await api('warmup/plans',{account_id:1});
  assert.deepEqual(await queue(),[]);
  // O relatório do plano cancelado libera o perfil para o plano novo.
  assert.equal((await agent('session',report(1,10))).recorded,true);
  assert.equal((await plan(1)).current_step,null);
  assert.equal((await plan(1)).status,'cancelled');
  assert.deepEqual(await queue(),[2]);
});

test('retomar plano pausado mantém o intervalo entre sessões. Após falha, retoma na hora',async t=>{
  const {api,sql,queue,plan}=await setup(t);
  await api('warmup/plans',{account_id:1});
  const later=Date.now()+3*3600000;
  sql.prepare("UPDATE warmup_plans SET status='running',started_at=1,day_current=1,next_session_at=? WHERE id=1").run(later);
  await api('warmup/plans/1/pause',{});
  await api('warmup/plans/1/resume',{});
  assert.equal((await plan(1)).status,'pending');
  assert.equal((await plan(1)).next_session_at,later);
  assert.deepEqual(await queue(),[]);
  sql.prepare("UPDATE warmup_plans SET status='failed',error='x' WHERE id=1").run();
  await api('warmup/plans/1/resume',{});
  assert.equal((await plan(1)).next_session_at,null);
  assert.deepEqual(await queue(),[1]);
});

test('falha causada pela pausa mantém o plano pausado, sem consumir sessão',async t=>{
  const {api,agent,queue,plan}=await setup(t);
  await api('warmup/plans',{account_id:1});
  await queue();
  await agent('update',{plan_id:1,current_step:'Navegando',status:'running'});
  await api('warmup/plans/1/pause',{});
  assert.equal((await agent('session',report(1,20,{error:'Plano interrompido.'}))).failed,true);
  const saved=await plan(1);
  assert.equal(saved.status,'paused');
  assert.equal(saved.sessions_today,0);
  assert.equal(saved.current_step,null);
  assert.equal(saved.finished_at,null);
  assert.equal(saved.error,'Plano interrompido.');
  await api('warmup/plans/1/resume',{});
  assert.deepEqual(await queue(),[1]);
});

test('reserva de criação vale só para o próprio plano. Reserva ou clique de um plano encerrado não bloqueia',async t=>{
  const {api,sql,agent}=await setup(t);
  await api('warmup/plans',{account_id:1,page_name:'Sarah MacDonald',page_category:'shopping'});
  await api('warmup/plans/1/cancel',{});
  sql.prepare("INSERT INTO warmup_sessions(plan_id,account_id,day,phase,started_at,activities) VALUES(1,1,5,'create_page',1,?)")
    .run(JSON.stringify([{message:'Clicou em criar'}]));
  sql.prepare("INSERT INTO settings(key,value,updated_at) VALUES('warmup_page_submit_1','1',1)").run();
  await api('warmup/plans',{account_id:1,page_name:'Sarah MacDonald',page_category:'shopping'});
  sql.prepare("UPDATE warmup_plans SET status='running',phase='create_page',day_current=5,started_at=1 WHERE id=2").run();
  await agent('update',{plan_id:2,current_step:'Verificando Página'});
  const reserve=()=>agent('page',{plan_id:2,day:5,profile:'71',phase:'create_page',session:0,proof:{name:'Sarah MacDonald'},action:'reserve'});
  assert.equal((await reserve()).reserved,true);
  assert.equal(sql.prepare("SELECT value FROM settings WHERE key='warmup_page_submit_1'").get().value,'2');
  // Um segundo envio do mesmo plano continua bloqueado.
  await assert.rejects(reserve(),{status:409});
});

test('vigia: Página presa vira falha, sessão de perfil presa volta para a fila e sessões recentes seguem',async t=>{
  const {sql,env,plan}=await setup(t,['FB-001','FB-002','FB-003','FB-004']);
  const now=Date.now(), hour=3600000;
  const insert=sql.prepare(`INSERT INTO warmup_plans(account_id,status,phase,day_current,current_step,step_at,created_by,created_at)
    VALUES(?,?,?,5,?,?,'teste',1)`);
  insert.run(1,'running','create_page','Verificando Página',now-3*hour);
  insert.run(2,'running','warm_profile','Navegando',now-4*hour);
  insert.run(3,'running','create_page','Verificando Página',now-hour);
  insert.run(4,'cancelled','warm_profile','Navegando',now-4*hour);
  assert.deepEqual(await expireStalledSessions(env,now),{failed:1,released:2});
  const [page,profile,recent,cancelled]=await Promise.all([1,2,3,4].map(plan));
  assert.equal(page.status,'failed');
  assert.match(page.error,/Sessão interrompida sem relatório/);
  assert.equal(page.current_step,null);
  assert.equal(profile.status,'running');
  assert.equal(profile.current_step,null);
  assert.equal(recent.current_step,'Verificando Página');
  assert.equal(cancelled.current_step,null);
});

test('etapa informada pelo agente grava a hora usada pela vigia',async t=>{
  const {api,agent,queue,plan}=await setup(t);
  await api('warmup/plans',{account_id:1});
  await queue();
  const before=Date.now();
  await agent('update',{plan_id:1,current_step:'Navegando',status:'running'});
  assert.ok((await plan(1)).step_at>=before);
});

test('token recusado pelo Dolphin aparece como erro de integração, não como sessão expirada no painel',async t=>{
  const {api}=await setup(t,[]);
  t.mock.method(globalThis,'fetch',async()=>Response.json({message:'Unauthenticated.'},{status:401}));
  await assert.rejects(api('integrations/dolphin',{token:'token-invalido-123'}),{status:502,message:/Unauthenticated/});
});

test('BM: só o ID numérico na URL confirma a criação',()=>{
  assert.equal(businessId('https://business.facebook.com/latest/home?business_id=123456789012'),'123456789012');
  for (const bad of ['https://business.facebook.com/overview','https://business.facebook.com/latest/home?business_id=abc',
    'https://business.facebook.com/home?business_id=1&business_id=2','https://evil.example/?business_id=123456789',
    'https://business.facebook.com.evil.org/?business_id=123456789','not a url']) assert.equal(businessId(bad),null);
});

function bmPage({finalUrl,button=true}) {
  const calls=[];
  let current='about:blank';
  return {calls, url:()=>current,
    async goto(url) { current=url; calls.push(url); return {status:()=>200,request:()=>({redirectChain:()=>[]}),url:()=>current}; },
    async evaluate(fn) {
      if (fn===inspectDocument) return {url:current,title:'Business',ready:true};
      const source=String(fn);
      if (/criar \(conta/.test(source)) { calls.push('abrir formulário'); return button; }
      if (/enviar\|submit/.test(source)) { calls.push('enviar'); current=finalUrl; return true; }
      return [];
    },
    async waitForSelector() { return {click:async()=>{}}; },
    keyboard:{type:async()=>{}}
  };
}

test('BM: envio sem ID não é registrado como criado. Sessões seguintes do plano não repetem o envio',async t=>{
  t.mock.method(globalThis,'setTimeout',fn=>{fn();return 0;});
  const plan={bm_name:'Agency',account_name:'Conta'};
  const unconfirmed=createReport();
  const page=bmPage({finalUrl:'https://business.facebook.com/overview'});
  assert.equal(await createBM(page,plan,unconfirmed),null);
  assert.ok(page.calls.includes('enviar'));
  assert.ok(unconfirmed.serialize().some(e=>e.message==='BM submetido' && e.status==='attempt'));
  assert.ok(unconfirmed.serialize().some(e=>/sem confirmação do ID/.test(e.message) && e.status==='unverified'));

  const confirmed=bmPage({finalUrl:'https://business.facebook.com/latest/home?business_id=123456789012'});
  assert.equal(await createBM(confirmed,plan,createReport()),'https://business.facebook.com/latest/home?business_id=123456789012');

  const repeat=bmPage({finalUrl:'https://business.facebook.com/latest/home?business_id=123456789012'});
  const skipped=createReport();
  assert.equal(await createBM(repeat,{...plan,bm_attempted:true},skipped),null);
  assert.deepEqual(repeat.calls,[]);
  assert.match(skipped.serialize()[0].message,/já foi solicitado em uma sessão anterior/);
});

test('Central informa ao agente quando o BM já foi solicitado neste plano',async t=>{
  const {api,sql,agent}=await setup(t);
  await api('warmup/plans',{account_id:1});
  sql.prepare("UPDATE warmup_plans SET status='running',phase='create_bm',day_current=7,started_at=1 WHERE id=1").run();
  const next=async()=>(await agent('next')).plans[0];
  assert.equal((await next()).bm_attempted,false);
  sql.prepare("INSERT INTO warmup_sessions(plan_id,account_id,day,phase,started_at,activities) VALUES(1,1,7,'create_bm',5,?)")
    .run(JSON.stringify([{message:'BM submetido',status:'attempt'}]));
  assert.equal((await next()).bm_attempted,true);
});

// Página como no print da FB-001: sem botão “Criar publicação”. O editor abre
// pela caixa “No que você está pensando?” e a pesquisa fica fora da tela.
const pageIdFb = '61597678955779', pageName = 'Élodie Tremblay', pageUrl = pageLink(pageIdFb);
const node = (innerText, extra={}) => ({innerText, textContent:innerText, getClientRects:()=>[1], checkVisibility:()=>true,
  closest:()=>null, getAttribute:k=>k==='aria-label'?extra.label??null:null, children:extra.children||[], href:extra.href});

function facebookPage(t, {buttons, dialogs=[], articles=[], menus=[]}) {
  const main = {querySelectorAll:s=>s.startsWith('h1')?[node(pageName)]:s.startsWith('button')?buttons:[]};
  const banner = {querySelectorAll:()=>[node('Seu perfil',{href:pageUrl})]};
  globalThis.location = new URL(pageUrl);
  globalThis.document = {
    querySelector:s=>s.startsWith('main')?main:banner,
    querySelectorAll:s=>s==='[role="dialog"],[role="alertdialog"]'?dialogs:s==='[role="menu"]'?menus:
      s.startsWith('[role="dialog"] ')?dialogs.flatMap(d=>d.querySelectorAll('[role="textbox"][contenteditable="true"]')):articles
  };
  t.after(()=>{delete globalThis.location;delete globalThis.document;});
}

test('Página: a caixa “No que você está pensando?” abre o editor. Duas caixas ou uma janela aberta bloqueiam',t=>{
  const buttons=[node('Painel de negócios'),node('Editar'),node('Anunciar'),node('No que você está pensando?'),
    node('Vídeo ao vivo'),node('Foto/vídeo'),node('Reel')];
  facebookPage(t,{buttons});
  assert.equal(pageControl('post',pageIdFb,pageName),buttons[3]);
  buttons[3].innerText='What’s on your mind, Élodie?';
  assert.equal(pageControl('post',pageIdFb,pageName),buttons[3]);
  buttons[3].innerText='Que voulez-vous dire ?';
  assert.equal(pageControl('post',pageIdFb,pageName),buttons[3]);
  buttons[3].innerText='No que você está pensando? Comentários';
  assert.equal(pageControl('post',pageIdFb,pageName),false);
  buttons[3].innerText='No que você está pensando?';
  buttons.push(node('Criar publicação'));
  assert.equal(pageControl('post',pageIdFb,pageName),false);
  buttons.pop();
  globalThis.document.querySelectorAll=s=>s==='[role="dialog"],[role="alertdialog"]'?[node('')]:[];
  assert.equal(pageControl('post',pageIdFb,pageName),false);
  assert.equal(pageControl('search',pageIdFb,pageName),false);
});

test('Página: autor só com o nome, mesmo repetido na prévia, autoriza Publicar. Link com o nome e outro ID bloqueia',t=>{
  let clicks=0;
  const publish={...node('Publicar'),click:()=>{clicks++;}};
  const span=node(pageName), wrapper=node(pageName,{children:[span]});
  let everything=[wrapper,span,node('Público')], links=[];
  const dialog={...node(''),querySelectorAll:s=>s.startsWith('h1')?[node('Criar publicação')]:s==='a[href]'?links:
    s==='*'?everything:s.startsWith('button')?[publish]:[node('Texto simples')]};
  facebookPage(t,{buttons:[],dialogs:[dialog]});
  const send=()=>pageControl('publish',pageIdFb,pageName,'Texto simples');
  assert.equal(send(),true);
  assert.equal(clicks,1);
  everything=[wrapper,span,node(pageName)];
  assert.equal(send(),true);
  everything=[node('Público')];
  assert.equal(send(),false);
  everything=[wrapper,span];
  links=[node(pageName,{href:pageUrl}),node(pageName,{href:pageLink('12345678')})];
  assert.equal(send(),false);
  links=[node(pageName,{href:pageUrl})];
  assert.equal(send(),true);
  assert.equal(clicks,3);
});

// Janela vista na FB-001: sem título, com prévia do post, “Salvar como
// rascunho”, “Programar” e “Postar”.
test('Página: editor de post sem título é reconhecido por “Salvar como rascunho”. Título de outra janela bloqueia',t=>{
  let clicks=0;
  const postar={...node('Postar'),click:()=>{clicks++;}};
  let buttons=[node('Pessoas'),node('Emoji'),node('Público do post Público'),node('Salvar como rascunho'),node('Programar'),postar,
    node('Curtir'),node('Comentário'),node('Compartilhar')];
  let headings=[], label=null, editors=[node('')];
  const dialog={...node('',{}),getAttribute:k=>k==='aria-label'?label:null,
    querySelectorAll:s=>s.startsWith('h1')?headings:s==='a[href]'?[node('Saiba mais sobre o rotulamento de conteúdo')]:
      s==='*'?[node(pageName),node(pageName)]:s.startsWith('button')?buttons:editors};
  facebookPage(t,{buttons:[],dialogs:[dialog]});
  assert.equal(pageControl('editor',pageIdFb,pageName),editors[0]);
  editors[0].innerText='Bom dia, Canadá!';
  assert.equal(pageControl('publish',pageIdFb,pageName,'Bom dia, Canadá!'),true);
  assert.equal(clicks,1);
  label='Criar post';
  assert.equal(pageControl('publish',pageIdFb,pageName,'Bom dia, Canadá!'),true);
  label='Escrever comentário';
  assert.equal(pageControl('publish',pageIdFb,pageName,'Bom dia, Canadá!'),false);
  label=null; headings=[node('Enviar mensagem')];
  assert.equal(pageControl('publish',pageIdFb,pageName,'Bom dia, Canadá!'),false);
  headings=[]; buttons=buttons.filter(b=>b.innerText!=='Salvar como rascunho');
  assert.equal(pageControl('publish',pageIdFb,pageName,'Bom dia, Canadá!'),false);
  assert.equal(clicks,2);
});

test('Página: sem botão de pesquisa, abre o menu de opções do perfil e escolhe Pesquisar',t=>{
  const more=node('',{label:'Ver mais opções de configurações de perfil'});
  const buttons=[node('Editar'),more,node('No que você está pensando?')];
  facebookPage(t,{buttons});
  assert.equal(pageControl('search',pageIdFb,pageName),more);
  const direct=node('Pesquisar nesta Página');
  buttons.push(direct);
  assert.equal(pageControl('search',pageIdFb,pageName),direct);
  buttons.pop();
  const item=node('Pesquisar');
  const menu={...node(''),querySelectorAll:()=>[node('Status da conta'),item,node('Arquivo')]};
  globalThis.document.querySelectorAll=s=>s==='[role="menu"]'?[menu]:[];
  assert.equal(pageControl('searchmenu',pageIdFb,pageName),item);
  globalThis.document.querySelectorAll=s=>s==='[role="menu"]'?[menu,menu]:[];
  assert.equal(pageControl('searchmenu',pageIdFb,pageName),false);
});

test('Página: post novo com o texto confirma a publicação. Post antigo igual, prévia ou editor aberto não confirmam',t=>{
  // Cada post: bloco da mensagem dentro do cartão, que também tem autor e botões.
  const textNodes=[];
  const card=extra=>({textContent:'Élodie Tremblay Agora '+extra+' Curtir Comentar',parentElement:null,closest:()=>null});
  const post=(text,{inside=null}={})=>{
    const holder=card(text);
    const message={textContent:text,parentElement:holder,closest:s=>inside};
    const inner={textContent:text,parentElement:message,closest:s=>inside};
    textNodes.push({nodeValue:text,parentElement:inner});
  };
  post('Élodie Tremblay atualizou a foto da capa.');
  post('Quality products at unbeatable prices. Discover more.');
  const editor=node('');
  globalThis.location=new URL(pageUrl);
  globalThis.document={body:{},createTreeWalker:()=>{let i=0;return {nextNode:()=>textNodes[i++]||null};},
    querySelectorAll:s=>s.includes('textbox')?[editor]:[]};
  t.after(()=>{delete globalThis.location;delete globalThis.document;});
  const text='Quality products at unbeatable prices. Discover more.';
  const before=pagePosts(text,null);
  assert.equal(before,1);
  assert.equal(pagePosts(text,before),false);
  post('Quality   products at unbeatable prices.  Discover more.',{inside:{}});
  assert.equal(pagePosts(text,before),false);
  post('Quality products at unbeatable prices. Discover more.');
  assert.equal(pagePosts(text,before),true);
  editor.innerText=text;
  assert.equal(pagePosts(text,before),false);
  globalThis.location=new URL('https://example.org/');
  assert.equal(pagePosts(text,null),-1);
});

test('Página: diagnóstico lista os botões visíveis fora do feed, ou os da janela aberta',t=>{
  const hidden={...node('Oculto'),checkVisibility:()=>false};
  facebookPage(t,{buttons:[node('Editar'),node('',{label:'Ver mais opções'}),hidden,node('No que você está pensando?'),node('Editar')]});
  assert.equal(visibleControls(pageName),'endereço /profile.php · página [Editar | Ver mais opções | No que você está pensando?]');
  const span=node(pageName);
  const dialog={...node(''),getAttribute:k=>k==='aria-label'?'Criar post':null,
    querySelectorAll:s=>s.startsWith('h1')?[]:s.startsWith('button')?[node('Postar')]:
      s==='a[href]'?[]:s==='*'?[node(pageName,{children:[span]}),span,node('Público')]:[node('')]};
  globalThis.document.querySelectorAll=s=>s==='[role="dialog"],[role="alertdialog"]'?[dialog]:[];
  assert.equal(visibleControls(pageName),'endereço /profile.php · janela: rótulo [Criar post] títulos [] botões [Postar] links [] editores 1 · nome da Página 1x');
});

test('Página: quando a pesquisa e a caixa de publicação não aparecem, o histórico registra o que estava na tela',async t=>{
  t.mock.method(globalThis,'setTimeout',fn=>{fn();return 0;});
  let current=pageUrl;
  const page={url:()=>current,
    async goto(url){current=url;return {status:()=>200,request:()=>({redirectChain:()=>[]}),url:()=>current};},
    async evaluate(fn){
      if(fn===pageRenders) return true;
      if(fn===inspectDocument) return {url:current,title:pageName,ready:true};
      if(fn===visibleControls) return 'página [Editar | No que você está pensando?]';
      return false;
    },
    async waitForFunction(fn,opts,kind){
      if(fn===pageControl && kind==='identify') return {jsonValue:async()=>'direct',dispose:async()=>{}};
      if(fn===pageControl && ['search','post'].includes(kind)) throw Object.assign(Error('timeout'),{name:'TimeoutError'});
      return {dispose:async()=>{}};
    }
  };
  const report=createReport();
  const proof={managed:true,admin:true,id:pageIdFb,name:pageName};
  await assert.rejects(warmPage(page,{page_category:'shopping',page_posts:['Bom dia, Canadá!']},report,proof,async()=>{}),
    /Nenhuma pesquisa ou publicação confirmada/);
  const notes=report.serialize().filter(e=>e.status==='diagnostic').map(e=>e.message);
  assert.deepEqual(notes,[
    'Botão de pesquisa da Página não apareceu. Na tela: página [Editar | No que você está pensando?]',
    'Caixa de publicação não apareceu. Na tela: página [Editar | No que você está pensando?]'
  ]);
  assert.ok(!report.serialize().some(e=>e.message==='Clique em Publicar'));
});

test('Página: pesquisa pelo menu conta como atividade da sessão, sem publicar',async t=>{
  t.mock.method(globalThis,'setTimeout',fn=>{fn();return 0;});
  let current=pageUrl, menuOpen=false;
  const steps=[];
  const control=kind=>({click:async()=>{steps.push('clicar '+kind);if(kind==='search')menuOpen=true;},
    type:async text=>steps.push('digitar '+text),press:async()=>{}});
  const page={url:()=>current,
    async goto(url){current=url;return {status:()=>200,request:()=>({redirectChain:()=>[]}),url:()=>current};},
    async evaluate(fn){
      if(fn===pageRenders) return true; if(fn===inspectDocument) return {url:current,title:pageName,ready:true}; return false; },
    async waitForFunction(fn,opts,kind){
      if(fn===pageControl && kind==='identify') return {jsonValue:async()=>'direct',dispose:async()=>{}};
      if(fn===pageControl && kind==='query' && menuOpen && !steps.includes('clicar searchmenu')) throw Error('timeout');
      if(fn===pageControl && ['search','searchmenu','query'].includes(kind)) return {asElement:()=>control(kind)};
      return {dispose:async()=>{}};
    }
  };
  const report=createReport();
  const result=await warmPage(page,{page_category:'shopping',page_category_label:'Compras e varejo'},report,
    {managed:true,admin:true,id:pageIdFb,name:pageName},async()=>{});
  assert.equal(result,'search');
  assert.deepEqual(steps,['clicar search','clicar searchmenu','digitar Compras e varejo']);
  assert.ok(report.serialize().some(e=>e.message==='Pesquisa dentro da Página · Compras e varejo' && e.status==='confirmed'));
});

// Tela vista nos prints da FB-001: facebook.com/post/create com “Criar post”,
// prévia, “Salvar como rascunho”, “Programar” e “Postar”.
const composerUrl = 'https://www.facebook.com/post/create';
function composerPage(t, {actor=pageUrl, modal=null}={}) {
  let clicks=[];
  const editor=node('');
  const press=text=>({...node(text),click:()=>clicks.push(text)});
  const composer={...node('Criar post'),querySelector:s=>s.includes('textbox')?editor:null,
    querySelectorAll:s=>s.startsWith('h1')?[]:s==='a[href]'?[]:s==='*'?[node(pageName)]:
      s.startsWith('button')?[press('Salvar como rascunho'),press('Programar'),press('Postar')]:[editor]};
  const state={modal};
  globalThis.location=new URL(composerUrl);
  globalThis.document={
    querySelector:s=>s.startsWith('main')?null:{querySelectorAll:()=>[node('Seu perfil',{href:actor})]},
    querySelectorAll:s=>s==='[role="dialog"],[role="alertdialog"]'?[composer,...(state.modal?[state.modal]:[])]:
      s.includes('textbox')?[editor]:[]
  };
  t.after(()=>{delete globalThis.location;delete globalThis.document;});
  return {editor,state,clicks:()=>clicks,press};
}
const modalOf=(text,buttons)=>({...node(text),querySelector:()=>null,
  querySelectorAll:s=>s.startsWith('h1')?[node(text.split('.')[0])]:s.startsWith('button')?buttons:[]});

test('editor em /post/create: escreve e posta só com a Página como perfil ativo. Outras ações ali são recusadas',t=>{
  const {editor,clicks}=composerPage(t);
  assert.equal(pageControl('editor',pageIdFb,pageName),editor);
  editor.innerText='Bom dia, Canadá!';
  assert.equal(pageControl('publish',pageIdFb,pageName,'Bom dia, Canadá!'),true);
  assert.deepEqual(clicks(),['Postar']);
  assert.equal(pageControl('post',pageIdFb,pageName),false);
  assert.equal(pageControl('search',pageIdFb,pageName),false);
  globalThis.document.querySelector=s=>s.startsWith('main')?null:{querySelectorAll:()=>[node('Seu perfil',{href:pageLink('987654321')})]};
  assert.equal(pageControl('publish',pageIdFb,pageName,'Bom dia, Canadá!'),false);
  assert.deepEqual(clicks(),['Postar']);
});

test('pergunta depois de Postar: escolhe só “Postar original”, numa janela sem editor',t=>{
  const {state,press}=composerPage(t);
  const original=press('Postar original');
  state.modal=modalOf('Escolha a versão do seu post.',[press('Usar sugestão'),original]);
  assert.equal(pageControl('original',pageIdFb,pageName),true);
  state.modal=modalOf('Escolha a versão do seu post.',[press('Usar sugestão')]);
  assert.equal(pageControl('original',pageIdFb,pageName),false);
  state.modal=modalOf('Escolha.',[press('Postar original'),press('Publicar original')]);
  assert.equal(pageControl('original',pageIdFb,pageName),false);
});

test('aviso do WhatsApp é fechado, nunca aceito. Janela carregando, envio ou escolha do original ficam como estão',t=>{
  const {state,press}=composerPage(t);
  const fechar=press('Fechar'), depois=press('Agora não'), aceitar=press('Adicionar botão');
  let clicked=[];
  for (const b of [fechar,depois,aceitar]) b.click=()=>clicked.push(b.innerText);
  state.modal=modalOf('Adicione um botão do WhatsApp à sua Página. Os clientes falam com você.',[aceitar,fechar]);
  assert.equal(pageControl('dismiss',pageIdFb,pageName),'Adicione um botão do WhatsApp à sua Página');
  state.modal=modalOf('Adicione um botão do WhatsApp à sua Página. Os clientes falam com você.',[aceitar,depois,fechar]);
  pageControl('dismiss',pageIdFb,pageName);
  assert.deepEqual(clicked,['Fechar','Agora não']);
  for (const text of ['','Postando','Postar original ou usar a sugestão de texto melhorada?']) {
    state.modal=modalOf(text,[fechar]);
    assert.equal(pageControl('dismiss',pageIdFb,pageName),false);
  }
  state.modal=modalOf('Adicione um botão do WhatsApp à sua Página.',[aceitar]);
  assert.equal(pageControl('dismiss',pageIdFb,pageName),false);
  assert.deepEqual(clicked,['Fechar','Agora não']);
});

test('depois de Postar: espera o envio, reconhece a pergunta do original e um aviso que segura o post',t=>{
  const {editor,state,press}=composerPage(t);
  const spans=[];
  const query=globalThis.document.querySelectorAll;
  globalThis.document.querySelectorAll=s=>s.startsWith('span')?spans:query(s);
  editor.innerText='Bom dia, Canadá!';
  assert.equal(publishState('Bom dia, Canadá!'),false);
  state.modal=modalOf('',[press('Fechar')]);
  assert.equal(publishState('Bom dia, Canadá!'),false);
  state.modal=modalOf('Escolha a versão.',[press('Postar original')]);
  assert.equal(publishState('Bom dia, Canadá!'),'choice');
  state.modal=modalOf('Adicione um botão do WhatsApp à sua Página.',[press('Fechar')]);
  assert.equal(publishState('Bom dia, Canadá!'),'modal');
  state.modal=null;
  spans.push(node('Postando'));
  assert.equal(publishState('Bom dia, Canadá!'),false);
  editor.innerText='';
  assert.equal(publishState('Bom dia, Canadá!'),false);
  spans.length=0;
  assert.equal(publishState('Bom dia, Canadá!'),'done');
});

// Visto no Dolphin (FB-001, 20/12/2026): depois de Postar, o aviso do botão do
// WhatsApp abre na frente e o “Postando” fica atrás dele, sob aria-hidden,
// sem avançar até o aviso ser respondido.
test('depois de Postar: aviso do WhatsApp na frente do “Postando” segura o envio e é tratado como aviso',t=>{
  const {editor,state,press}=composerPage(t);
  const spans=[];
  const query=globalThis.document.querySelectorAll;
  globalThis.document.querySelectorAll=s=>s.startsWith('span')?spans:query(s);
  const behind={...node('Postando'),closest:s=>s.includes('aria-hidden')?{}:null};
  const text='Exciting news coming soon. Follow us!';
  const whatsapp=()=>modalOf('Facilite o contato com você. Adicione um botão do WhatsApp para que as pessoas enviem mensagens a você direto do post.',
    [press('Fechar'),press('Adicionar botão do WhatsApp'),press('Agora não')]);
  editor.innerText=text;
  spans.push(node('Postando'));
  assert.equal(publishState(text),false);
  spans.length=0;
  spans.push(behind,behind);
  state.modal=whatsapp();
  assert.equal(publishState(text),'modal');
  // Editor já fechado, mas o “Postando” continua atrás do aviso.
  editor.innerText='';
  assert.equal(publishState(text),'modal');
  // Aviso respondido: o envio volta para a frente e termina.
  state.modal=null;
  spans.length=0;
  spans.push(node('Postando'));
  assert.equal(publishState(text),false);
  spans.length=0;
  assert.equal(publishState(text),'done');
  // O mesmo aviso depois do envio concluído não segura nada.
  state.modal=whatsapp();
  assert.equal(publishState(text),'done');
});

function publishFlow(t,states,{dismiss=[],posted=true,appearAfter=0,posts=['Bom dia, Canadá!'],existing=[]}={}) {
  let checks=0;
  t.mock.method(globalThis,'setTimeout',fn=>{fn();return 0;});
  let current=pageUrl;
  const steps=[];
  const control=kind=>({click:async()=>{steps.push('clicar '+kind);if(kind==='post')current=composerUrl;},
    type:async text=>steps.push('digitar '+text),press:async()=>{}});
  const page={url:()=>current,
    async goto(url){current=url;steps.push('abrir Página');return {status:()=>200,request:()=>({redirectChain:()=>[]}),url:()=>current};},
    async evaluate(fn,action){
      if(fn===pageRenders) return true;
      if(fn===inspectDocument) return {url:current,title:pageName,ready:true};
      if(fn===pagePosts){
        if(arguments[2]==null) return existing.includes(action)?1:0;
        return posted && checks++>=appearAfter;
      }
      if(fn===pageControl && action==='publish'){steps.push('Postar');return true;}
      if(fn===pageControl && action==='original'){steps.push('Postar original');return true;}
      // O aviso surge só depois de Postar.
      if(fn===pageControl && action==='dismiss'){if(!steps.includes('Postar'))return false;const d=dismiss.shift();if(d)steps.push('fechar '+d);return d||false;}
      if(fn===visibleControls) return 'janela: rótulo [] títulos [] botões [Postar] links [] editores 1 · nome da Página 1x';
      return false;
    },
    async waitForFunction(fn,opts,kind){
      if(fn===pageControl && kind==='identify') return {jsonValue:async()=>'direct',dispose:async()=>{}};
      if(fn===pageControl && ['search'].includes(kind)) throw Error('timeout');
      if(fn===pageControl) return {asElement:()=>control(kind)};
      if(fn===publishState){const s=states.shift();if(s===undefined)throw Error('timeout');return {jsonValue:async()=>s,dispose:async()=>{}};}
      if(fn===pagePosts){if(!posted)throw Error('timeout');return {dispose:async()=>{}};}
      return {dispose:async()=>{}};
    }
  };
  const report=createReport();
  const run=()=>warmPage(page,{page_category:'shopping',page_posts:posts},report,
    {managed:true,admin:true,id:pageIdFb,name:pageName},async()=>steps.push('Central autorizou'));
  return {run,steps,report};
}

test('publicação na primeira vez: Postar, “Postar original”, fim do envio e post conferido na Página',async t=>{
  const {run,steps,report}=publishFlow(t,['choice','done']);
  assert.equal(await run(),'publication');
  assert.deepEqual(steps.filter(s=>!s.startsWith('abrir')),
    ['clicar post','digitar Bom dia, Canadá!','Central autorizou','Postar','Postar original']);
  assert.equal(steps.at(-1),'abrir Página');
  const rows=report.serialize();
  assert.ok(rows.some(e=>e.message==='Clique em Postar original' && e.status==='attempt'));
  assert.ok(rows.some(e=>e.message==='Publicação encontrada na Página' && e.status==='confirmed'));
});

test('publicação seguinte: sem a pergunta, com o aviso do WhatsApp segurando o post, que é fechado',async t=>{
  const {run,steps,report}=publishFlow(t,['modal','modal','done'],{dismiss:['Adicione um botão do WhatsApp']});
  assert.equal(await run(),'publication');
  assert.ok(!steps.includes('Postar original'));
  assert.ok(steps.includes('fechar Adicione um botão do WhatsApp'));
  assert.ok(report.serialize().some(e=>e.message==='Aviso fechado: Adicione um botão do WhatsApp' && e.status==='dismissed'));
});

test('envio sem conclusão ou post que não aparece na Página não contam como publicação',async t=>{
  for (const [states,opts,diagnostic] of [[[],{},true],[['done'],{posted:false},false]]) {
    const {run,report,steps}=publishFlow(t,states,opts);
    await assert.rejects(run(),/Nenhuma pesquisa ou publicação confirmada/);
    const rows=report.serialize();
    assert.ok(rows.some(e=>e.message==='Clique em Publicar'));
    assert.ok(!rows.some(e=>e.status==='confirmed' && /Publicação/.test(e.message)));
    assert.equal(rows.some(e=>e.status==='diagnostic' && /^Conclusão da publicação não apareceu/.test(e.message)),diagnostic);
    assert.equal(steps.at(-1)==='abrir Página',!diagnostic);
  }
});

test('aba atrás ou janela minimizada: traz à frente, restaura a janela e confere o desenho antes de clicar',async()=>{
  const sent=[];
  let renders=false;
  const page={bringToFront:async()=>sent.push('frente'),
    createCDPSession:async()=>({send:async(method,params)=>{sent.push(method+(params?' '+params.bounds.windowState:''));
      return method==='Browser.getWindowForTarget'?{windowId:7,bounds:{windowState:'minimized'}}:{};},detach:async()=>{}}),
    evaluate:async fn=>fn===pageRenders?renders:null};
  assert.equal(await ensureRendering(page),false);
  assert.deepEqual(sent,['frente','Browser.getWindowForTarget','Browser.setWindowBounds normal']);
  renders=true;
  assert.equal(await ensureRendering(page),true);
  // Navegador simulado sem esses recursos não interrompe a sessão.
  assert.equal(await ensureRendering({evaluate:async()=>{throw Error('fechado');}}),false);
});

test('sem desenho, clique, texto e Enter vão pelo documento, sem comandos reais que ficariam presos',async t=>{
  const page={evaluate:async()=>false};
  const real=[];
  const node={focused:false,clicked:0,value:'',scrollIntoView(){},click(){this.clicked++;},focus(){this.focused=true;},
    select(){this.value='';},dispatchEvent:e=>{real.push(e.type);return true;},form:{requestSubmit:()=>real.push('submit')}};
  const el={click:async()=>real.push('click real'),type:async()=>real.push('type real'),press:async()=>real.push('press real'),
    evaluate:async(fn,...args)=>fn(node,...args)};
  globalThis.document={execCommand:(cmd,ui,value)=>{if(cmd==='insertText')node.value+=value;return true;}};
  globalThis.KeyboardEvent=class { constructor(type,init){this.type=type;Object.assign(this,init);} };
  t.after(()=>{delete globalThis.document;delete globalThis.KeyboardEvent;});
  await press(page,el);
  await write(page,el,'Sarah MacDonald',{replace:true});
  await enter(page,el);
  assert.equal(node.clicked,1);
  assert.equal(node.focused,true);
  assert.equal(node.value,'Sarah MacDonald');
  assert.deepEqual(real,['keydown','keyup','submit']);
});

test('aba sem desenho: o histórico avisa e a publicação segue pelo documento. Falha técnica fica com o motivo',async t=>{
  t.mock.method(globalThis,'setTimeout',fn=>{fn();return 0;});
  let current=pageUrl;
  const steps=[];
  const states=['done'];
  const node={scrollIntoView(){},click(){steps.push('clique no documento');current=composerUrl;},focus(){},select(){}};
  const handle={click:async()=>{throw Error('não deve haver clique real');},type:async()=>{throw Error('não deve haver digitação real');},
    evaluate:async(fn,...args)=>fn(node,...args)};
  globalThis.document={execCommand:(cmd,ui,value)=>{if(cmd==='insertText')steps.push('texto '+value);return true;}};
  t.after(()=>{delete globalThis.document;});
  const page={url:()=>current,
    async goto(url){current=url;return {status:()=>200,request:()=>({redirectChain:()=>[]}),url:()=>current};},
    async evaluate(fn,action){
      if(fn===pageRenders) return false;
      if(fn===inspectDocument) return {url:current,title:pageName,ready:true};
      if(fn===pagePosts) return arguments[2]==null?0:true;
      if(fn===pageControl && action==='publish'){steps.push('Postar');return true;}
      return false;
    },
    async waitForFunction(fn,opts,kind){
      if(fn===pageControl && kind==='identify') return {jsonValue:async()=>'direct',dispose:async()=>{}};
      if(fn===pageControl && kind==='search') return {asElement:()=>({...handle,evaluate:async()=>{throw Error('Runtime.callFunctionOn timed out. Increase the protocolTimeout setting in launch/connect calls for a higher timeout if needed.');}})};
      if(fn===pageControl) return {asElement:()=>handle};
      if(fn===publishState) return {jsonValue:async()=>states.shift(),dispose:async()=>{}};
      return {dispose:async()=>{}};
    }
  };
  const report=createReport();
  const result=await warmPage(page,{page_category:'shopping',page_posts:['Bom dia, Canadá!']},report,
    {managed:true,admin:true,id:pageIdFb,name:pageName},async()=>{});
  assert.equal(result,'publication');
  assert.deepEqual(steps,['clique no documento','texto Bom dia, Canadá!','Postar']);
  const rows=report.serialize();
  assert.ok(rows.some(e=>e.status==='diagnostic' && /^A aba do Dolphin não está sendo exibida/.test(e.message)));
  assert.ok(rows.some(e=>e.status==='diagnostic' && /^Detalhe técnico: Runtime\.callFunctionOn timed out/.test(e.message)));
  assert.ok(rows.some(e=>e.message==='Publicação encontrada na Página' && e.status==='confirmed'));
});

// Sessão 65 (FB-001): o menu tem “Pesquisar nesta Página”, e com a janela
// de post aberta o Facebook marca a barra superior e a Página com aria-hidden.
test('menu da Página com “Pesquisar nesta Página” é aceito',t=>{
  facebookPage(t,{buttons:[]});
  const item=node('Pesquisar nesta Página');
  const menu={...node(''),querySelectorAll:()=>[node('Registro de atividades'),item,node('Status da Página')]};
  globalThis.document.querySelectorAll=s=>s==='[role="menu"]'?[menu]:[];
  assert.equal(pageControl('searchmenu',pageIdFb,pageName),item);
  assert.equal(pageControl('?searchmenu',pageIdFb,pageName),'ok');
  globalThis.document.querySelectorAll=()=>[];
  assert.equal(pageControl('?searchmenu',pageIdFb,pageName),'menu ausente');
});

test('janela de post aberta: barra superior e título da Página com aria-hidden ainda provam o perfil ativo',t=>{
  const hiddenAncestor=s=>s.includes('aria-hidden')?{}:null;
  const covered=(text,extra)=>({...node(text,extra),closest:hiddenAncestor});
  const editor=node('');
  const postar={...node('Postar'),click(){}};
  const composer={...node(''),getAttribute:k=>k==='aria-label'?'Criar post':null,
    querySelectorAll:s=>s.startsWith('h1')?[]:s==='a[href]'?[]:s==='*'?[node(pageName)]:
      s.startsWith('button')?[node('Salvar como rascunho'),postar]:[editor]};
  const main={querySelectorAll:s=>s.startsWith('h1')?[covered(pageName)]:[]};
  const banner={querySelectorAll:()=>[covered('Seu perfil',{href:pageUrl})]};
  globalThis.location=new URL(pageUrl);
  globalThis.document={querySelector:s=>s.startsWith('main')?main:banner,
    querySelectorAll:s=>s==='[role="dialog"],[role="alertdialog"]'?[composer]:[]};
  t.after(()=>{delete globalThis.location;delete globalThis.document;});
  assert.equal(pageControl('editor',pageIdFb,pageName),editor);
  editor.innerText='Bom dia, Canadá!';
  assert.equal(pageControl('?publish',pageIdFb,pageName,'Bom dia, Canadá!'),'ok');
  assert.equal(pageControl('?publish',pageIdFb,pageName,'Outro texto'),'texto do editor diferente do texto do aquecimento');
  // Um link “Seu perfil” de outra conta continua bloqueando, oculto ou não.
  banner.querySelectorAll=()=>[covered('Seu perfil',{href:pageLink('987654321')})];
  assert.equal(pageControl('?editor',pageIdFb,pageName),'perfil ativo é outro');
  assert.equal(pageControl('editor',pageIdFb,pageName),false);
});

test('modo explicação diz o motivo da recusa e nunca clica',t=>{
  const {editor,state,press,clicks}=composerPage(t);
  editor.innerText='Bom dia, Canadá!';
  assert.equal(pageControl('?publish',pageIdFb,pageName,'Bom dia, Canadá!'),'ok');
  state.modal=modalOf('Adicione um botão do WhatsApp à sua Página.',[press('Fechar')]);
  assert.equal(pageControl('?dismiss',pageIdFb,pageName),'ok');
  state.modal=modalOf('Escolha.',[press('Postar original')]);
  assert.equal(pageControl('?original',pageIdFb,pageName),'ok');
  assert.deepEqual(clicks(),[]);
  globalThis.location=new URL('https://www.facebook.com/groups/feed/');
  assert.equal(pageControl('?editor',pageIdFb,pageName),'endereço /groups/feed/');
});

test('rascunho no editor é substituído e anotado. O diagnóstico traz o motivo da recusa',async t=>{
  const {run,report}=publishFlow(t,['done']);
  await run();
  assert.ok(!report.serialize().some(e=>/rascunho/.test(e.message)));
  t.mock.restoreAll();
  t.mock.method(globalThis,'setTimeout',fn=>{fn();return 0;});
  let current=pageUrl;
  const typed=[];
  const editorHandle={click:async()=>{},type:async text=>typed.push(text),
    evaluate:async fn=>String(fn).includes('innerText')?true:String(fn).includes('select')?'editor':undefined};
  const page={url:()=>current,
    keyboard:{down:async k=>typed.push('segura '+k),press:async k=>typed.push(k),up:async k=>typed.push('solta '+k)},
    async goto(url){current=url;return {status:()=>200,request:()=>({redirectChain:()=>[]}),url:()=>current};},
    async evaluate(fn,action){
      if(fn===pageRenders) return true;
      if(fn===inspectDocument) return {url:current,title:pageName,ready:true};
      if(fn===pagePosts) return arguments[2]==null?0:true;
      if(fn===visibleControls) return 'endereço /post/create · janela: rótulo [Criar post]';
      if(fn===pageControl && action==='?publish') return 'botão Postar ausente ou repetido';
      return false;
    },
    async waitForFunction(fn,opts,kind){
      if(fn===pageControl && kind==='identify') return {jsonValue:async()=>'direct',dispose:async()=>{}};
      if(fn===pageControl && kind==='search') throw Error('timeout');
      if(fn===pageControl && kind==='editor') return {asElement:()=>editorHandle};
      if(fn===pageControl) return {asElement:()=>({click:async()=>{}})};
      return {dispose:async()=>{}};
    }
  };
  const rows=createReport();
  await assert.rejects(warmPage(page,{page_category:'shopping',page_posts:['Bom dia, Canadá!']},rows,
    {managed:true,admin:true,id:pageIdFb,name:pageName},async()=>{}),/Nenhuma pesquisa ou publicação/);
  const messages=rows.serialize().map(e=>e.message);
  assert.ok(messages.includes('O editor já tinha um rascunho. Ele foi substituído pelo texto do aquecimento.'));
  assert.deepEqual(typed,['segura Control','KeyA','solta Control','Backspace','Bom dia, Canadá!']);
  assert.ok(messages.includes('Botão Publicar não apareceu (motivo: botão Postar ausente ou repetido). Na tela: endereço /post/create · janela: rótulo [Criar post]'));
});

// Conferido no Dolphin (FB-001, 20/12/2026): a pesquisa da Página abre
// /profile/<id>/search/?q=<termo>; o editor de post só é limpo por Ctrl+A e
// Backspace, ou pela seleção do documento depois de uma pausa; a tela do
// Facebook está em português e o público da conta em inglês.
test('pesquisa da Página: a tela de resultados com o termo no endereço confirma a pesquisa, mesmo sem resultados',t=>{
  const heads=[node('Resultados da pesquisa'),node('Filtros'),node('Não encontramos nenhum resultado')];
  const main={querySelectorAll:()=>[]};
  const banner={querySelectorAll:s=>s==='a[href]'?[node('Seu perfil',{href:pageUrl})]:[]};
  globalThis.location=new URL('https://www.facebook.com/profile/'+pageIdFb+'/search/?q=Lojas%20online');
  globalThis.document={querySelector:s=>s.startsWith('main')?main:banner,
    querySelectorAll:s=>s==='h1,h2,h3,[role="heading"]'?heads:[]};
  t.after(()=>{delete globalThis.location;delete globalThis.document;});
  assert.equal(pageControl('results',pageIdFb,pageName,'Lojas online'),true);
  assert.equal(pageControl('?results',pageIdFb,pageName,'Lojas online'),'ok');
  assert.equal(pageControl('?results',pageIdFb,pageName,'Outro termo'),'pesquisa com outro termo');
  // Fora da pesquisa, a mesma tela não libera nenhum outro controle.
  assert.equal(pageControl('?post',pageIdFb,pageName),'endereço /profile/'+pageIdFb+'/search/');
  heads.length=0;
  assert.equal(pageControl('?results',pageIdFb,pageName,'Lojas online'),'título dos resultados ausente');
  heads.push(node('Resultados da pesquisa'));
  globalThis.location=new URL('https://www.facebook.com/profile/987654321/search/?q=Lojas%20online');
  assert.equal(pageControl('?results',pageIdFb,pageName,'Lojas online'),'endereço /profile/987654321/search/');
  // Outro perfil ativo na barra superior continua bloqueando.
  globalThis.location=new URL('https://www.facebook.com/profile/'+pageIdFb+'/search/?q=Lojas%20online');
  banner.querySelectorAll=s=>s==='a[href]'?[node('Seu perfil',{href:pageLink('987654321')})]:[];
  assert.equal(pageControl('?results',pageIdFb,pageName,'Lojas online'),'perfil ativo é outro');
});

test('rascunho no editor de post: com desenho, Ctrl+A e Backspace antes de digitar. Campo comum usa select()',async()=>{
  const calls=[];
  const page={evaluate:async fn=>fn===pageRenders,bringToFront:async()=>{},
    keyboard:{down:async k=>calls.push('segura '+k),press:async k=>calls.push(k),up:async k=>calls.push('solta '+k)}};
  const editor={focus(){calls.push('foco');}};
  const handle=node=>({evaluate:async(fn,...args)=>fn(node,...args),type:async text=>calls.push('digita '+text)});
  await write(page,handle(editor),'Big things are coming! Stay tuned.',{replace:true});
  assert.deepEqual(calls,['foco','segura Control','KeyA','solta Control','Backspace','digita Big things are coming! Stay tuned.']);
  calls.length=0;
  const field={focus(){calls.push('foco');},select(){calls.push('seleciona');}};
  await write(page,handle(field),'Sarah MacDonald',{replace:true});
  assert.deepEqual(calls,['foco','seleciona','digita Sarah MacDonald']);
  calls.length=0;
  await write(page,handle(editor),'Texto novo');
  assert.deepEqual(calls,['digita Texto novo']);
});

test('rascunho no editor de post sem desenho: seleciona o conteúdo, espera o editor e insere no lugar',async t=>{
  t.mock.method(globalThis,'setTimeout',fn=>{fn();return 0;});
  const steps=[];
  const editor={text:'Rascunho antigo',focus(){steps.push('foco');}};
  let selected=null;
  globalThis.document={
    createRange:()=>({selectNodeContents(n){this.node=n;}}),
    execCommand:(cmd,ui,value)=>{
      if(cmd!=='insertText') throw Error('comando inesperado '+cmd);
      editor.text=selected===editor?value:editor.text+value;
      steps.push('insere');
      return true;
    }
  };
  globalThis.getSelection=()=>({removeAllRanges(){selected=null;},addRange(r){selected=r.node;steps.push('seleciona conteúdo');}});
  t.after(()=>{delete globalThis.document;delete globalThis.getSelection;});
  const page={evaluate:async()=>false};
  const handle={evaluate:async(fn,...args)=>fn(editor,...args),type:async()=>{throw Error('não deve haver digitação real');}};
  await write(page,handle,'Big things are coming! Stay tuned.',{replace:true});
  assert.equal(editor.text,'Big things are coming! Stay tuned.');
  assert.deepEqual(steps,['foco','foco','seleciona conteúdo','insere']);
});

test('categoria da Página no idioma da tela do Facebook. Categoria livre fica como está',()=>{
  const labels=getCategoryLabels('shopping');
  assert.equal(labels.pt,'Compras e varejo');
  assert.equal(labels.en,'Shopping & retail');
  assert.equal(getCategoryLabels('Lojas online'),undefined);
  const plan={page_category:'shopping',page_category_label:'Shopping & retail',page_category_labels:labels};
  assert.equal(categoryLabel(plan,'pt'),'Compras e varejo');
  assert.equal(categoryLabel(plan,'pt-BR'),'Compras e varejo');
  assert.equal(categoryLabel(plan,'en'),'Shopping & retail');
  assert.equal(categoryLabel(plan,'de'),'Shopping & retail');
  assert.equal(categoryLabel(plan,''),'Shopping & retail');
  assert.equal(categoryLabel({page_category:'Lojas online',page_category_label:'Lojas online'},'pt'),'Lojas online');
  // Plano de Central antiga, sem os rótulos: segue o rótulo enviado.
  assert.equal(categoryLabel({page_category:'shopping',page_category_label:'Shopping & retail'},'pt'),'Shopping & retail');
});

test('Central envia ao agente os rótulos da categoria em todos os idiomas e as publicações no idioma da conta',async t=>{
  const {api,sql,agent}=await setup(t);
  sql.prepare("UPDATE accounts SET language='en', page_category='shopping', page_name='Élodie Tremblay' WHERE id=1").run();
  await api('warmup/plans',{account_id:1});
  sql.prepare("UPDATE warmup_plans SET status='running',phase='warm_page',day_current=6,started_at=1,page_category='shopping' WHERE id=1").run();
  const plan=(await agent('next')).plans[0];
  assert.equal(plan.page_category_label,'Shopping & retail');
  assert.equal(plan.page_category_labels.pt,'Compras e varejo');
  assert.ok(plan.page_posts.length>0);
  assert.ok(plan.page_posts.every(text=>/^[\x20-\x7E’]+$/.test(text)),'publicações em inglês');
});

// Sessão 66 (VPS): o editor abriu em página inteira em /post/create, sem
// janela e sem título. Com o editor vazio, “Salvar como rascunho” e
// “Postar” ficam desativados.
test('editor em página inteira: “Salvar como rascunho” desativado prova o editor. “Postar” desativado não é clicado',t=>{
  const clicked=[];
  const disabled=(text,state)=>({...node(text),closest:s=>s.includes('aria-disabled')&&state.off?{}:null,click(){clicked.push(text);}});
  const postState={off:true};
  const editor=node('');
  const buttons=[node('Pessoas'),disabled('Salvar como rascunho',{off:true}),node('Programar'),disabled('Postar',postState)];
  const main={getAttribute:()=>null,querySelectorAll:s=>s.startsWith('h1')?[]:s==='a[href]'?[]:s==='*'?[node(pageName)]:
    s.startsWith('button')?buttons:s.startsWith('[role="textbox"]')?[editor]:[]};
  const banner={querySelectorAll:s=>s==='a[href]'?[node('Seu perfil',{href:pageUrl})]:[]};
  globalThis.location=new URL('https://www.facebook.com/post/create');
  globalThis.document={querySelector:s=>s.startsWith('main')?main:banner,querySelectorAll:()=>[],getElementById:()=>null};
  t.after(()=>{delete globalThis.location;delete globalThis.document;});
  assert.equal(pageControl('editor',pageIdFb,pageName),editor);
  assert.equal(visibleControls(pageName),'endereço /post/create · página [Pessoas | Salvar como rascunho (desativado) | Programar | Postar (desativado)] títulos [] editores 1 · nome da Página 1x');
  const text='Exciting news coming soon. Follow us!';
  editor.innerText=text;
  assert.equal(pageControl('?publish',pageIdFb,pageName,text),'botão Postar ausente ou repetido');
  assert.equal(pageControl('publish',pageIdFb,pageName,text),false);
  postState.off=false;
  assert.equal(pageControl('publish',pageIdFb,pageName,text),true);
  assert.deepEqual(clicked,['Postar']);
  // Sem “Salvar como rascunho”, a área principal não é tratada como editor de post.
  buttons.splice(1,1);
  assert.equal(pageControl('?editor',pageIdFb,pageName),'janela sem título e sem Salvar como rascunho');
});

// No editor em página inteira (Dolphin, 21/12/2026), o nome da Página só
// aparece na saudação do próprio editor, no rótulo e no aria-placeholder.
test('editor em página inteira: a saudação “No que você está pensando, <Página>?” prova o autor. Outro nome bloqueia',t=>{
  const greet=who=>'No que você está pensando, '+who+'?';
  const editor={...node(''),getAttribute:k=>k==='aria-label'||k==='aria-placeholder'?editor.greeting:null,greeting:greet(pageName)};
  const buttons=[node('Pessoas'),{...node('Salvar como rascunho'),closest:s=>s.includes('aria-disabled')?{}:null},node('Postar')];
  const main={getAttribute:()=>null,querySelectorAll:s=>s.startsWith('h1')?[]:s==='a[href]'?[]:s==='*'?[editor,node('Pessoas')]:
    s.startsWith('button')?buttons:s.startsWith('[role="textbox"]')?[editor]:[]};
  const banner={querySelectorAll:s=>s==='a[href]'?[node('Seu perfil',{href:pageUrl})]:[]};
  globalThis.location=new URL('https://www.facebook.com/post/create');
  globalThis.document={querySelector:s=>s.startsWith('main')?main:banner,querySelectorAll:()=>[],getElementById:()=>null};
  t.after(()=>{delete globalThis.location;delete globalThis.document;});
  assert.equal(pageControl('editor',pageIdFb,pageName),editor);
  editor.greeting=greet('Félix Tremblay');
  assert.equal(pageControl('?editor',pageIdFb,pageName),'nome da Página ausente na janela');
  editor.greeting='Escreva algo para Élodie Tremblay?';
  assert.equal(pageControl('?editor',pageIdFb,pageName),'nome da Página ausente na janela');
  editor.greeting="What's on your mind, "+pageName+'?';
  assert.equal(pageControl('editor',pageIdFb,pageName),editor);
  // A saudação nunca dispensa o perfil ativo confirmado na barra superior.
  banner.querySelectorAll=s=>s==='a[href]'?[node('Seu perfil',{href:pageLink('987654321')})]:[];
  assert.equal(pageControl('?editor',pageIdFb,pageName),'perfil ativo é outro');
});

// Dolphin, 21/12/2026: o feed da Página carrega os posts aos poucos e troca
// por espaços vazios os que saem da tela. Na VPS, o post das 04:06 não
// apareceu nos 15 s de espera, mas estava na Página.
test('conferência rola a Página e a abre de novo uma vez antes de desistir',async t=>{
  const late=publishFlow(t,['done'],{appearAfter:20});
  await late.run();
  const opened=late.report.serialize().filter(e=>e.message==='Conferir publicação na Página').length;
  assert.equal(opened,2);
  assert.ok(late.report.serialize().some(e=>e.message==='Publicação encontrada na Página'));
  t.mock.restoreAll();
  const never=publishFlow(t,['done'],{appearAfter:100});
  // Sem pesquisa nem publicação confirmadas, a sessão termina com erro.
  await assert.rejects(never.run(),/Nenhuma pesquisa ou publicação confirmada na Página/);
  const rows=never.report.serialize();
  assert.equal(rows.filter(e=>e.message==='Conferir publicação na Página').length,2);
  assert.ok(rows.some(e=>e.message==='Publicação sem confirmação. Confira a Página antes de repetir.'));
  assert.ok(!rows.some(e=>e.message==='Publicação encontrada na Página'));
});

test('texto que já aparece na Página não é repetido. Se todos aparecem, nada é publicado',async t=>{
  const posts=['Exciting news coming soon. Follow us!','Something amazing is on the way.','Big things are coming! Stay tuned.'];
  const fresh=publishFlow(t,['done'],{posts,existing:posts.slice(0,2)});
  await fresh.run();
  assert.ok(fresh.steps.includes('digitar Big things are coming! Stay tuned.'));
  assert.ok(!fresh.steps.some(s=>s==='digitar '+posts[0]||s==='digitar '+posts[1]));
  t.mock.restoreAll();
  const all=publishFlow(t,['done'],{posts,existing:posts});
  // Sem pesquisa confirmada e sem publicação, a sessão termina com erro.
  await assert.rejects(all.run(),/Nenhuma pesquisa ou publicação confirmada na Página/);
  assert.ok(all.report.serialize().some(e=>e.message==='Todos os textos do aquecimento já aparecem na Página. Publicação ignorada para não repetir.'));
  assert.ok(!all.steps.some(s=>s.startsWith('digitar ')||s==='Postar'));
});
