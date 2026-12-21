import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { expireStalledSessions } from '../src/warmup.js';
import { fixture } from './helpers/operations-db.js';
import { createReport } from '../agent/history.mjs';
import { inspectDocument } from '../agent/navigation.mjs';
import createBM, { businessId } from '../agent/routines/create-bm.mjs';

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
