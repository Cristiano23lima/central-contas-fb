import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { fixture } from './helpers/operations-db.js';
import { finishSession, flushPendingReports, requireProfileVisit, runProfileStep, startHeartbeat } from '../agent/warm.mjs';
import { createReport } from '../agent/history.mjs';
import { inspectDocument } from '../agent/navigation.mjs';
import browse from '../agent/routines/browse.mjs';

const failure = 'Runtime.callFunctionOn timed out.';
async function setup(t) {
  const {api,sql,env} = fixture();
  t.after(()=>sql.close());
  await api('accounts',{name:'Conta',code:'FB-004'});
  sql.exec("UPDATE accounts SET dolphin_profile_id='71' WHERE id=1");
  const {token}=await api('warmup/agent-token',{});
  const agent=async(path,body,expectedStatus=200)=>{
    const response=await worker.fetch(new Request('http://localhost/api/warmup/agent/'+path,{
      method:body?'POST':'GET', headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify(body)
    }),env);
    const result=await response.json();
    assert.equal(response.status,expectedStatus,JSON.stringify(result));
    return result;
  };
  const next=async()=> (await agent('next')).plan;
  const plan=async (id=1)=>(await api('warmup/plans/'+id)).plan;
  const resume=(id=1)=>api('warmup/plans/'+id+'/resume',{});
  await api('warmup/plans',{account_id:1});
  return {sql,env,api,agent,plan,next,resume};
}

test('agente sinaliza durante os oito minutos de uma sessão e fica offline dois minutos após parar',async t=>{
  const {api,agent,next,plan}=await setup(t);
  await next();
  await agent('update',{plan_id:1,current_step:'Navegando'});
  const status=()=>api('warmup/agent-status');
  t.mock.timers.enable({apis:['Date','setInterval'],now:Date.now()});
  let request,count=0;
  const stop=startHeartbeat((method,url,body)=>{
    assert.equal(method,'POST');
    assert.equal(url,'/api/warmup/agent/heartbeat');
    count++;
    return request=agent('heartbeat',body);
  });
  await request;
  for(let n=1;n<=16;n++){
    t.mock.timers.tick(30000);
    await request;
    const state=await status();
    assert.equal(state.online,true);
    assert.equal(state.last_heartbeat,Date.now());
  }
  assert.equal((await plan()).current_step,'Navegando');
  stop();
  t.mock.timers.tick(120000);
  assert.equal((await status()).online,false);
  assert.equal(count,17);
});

test('um sinal em andamento não acumula envios e uma falha não para o relógio',async t=>{
  t.mock.timers.enable({apis:['setInterval']});
  t.mock.method(console,'warn',()=>{});
  let count=0,fail;
  const stop=startHeartbeat(()=>{count++;return new Promise((_,reject)=>{fail=reject;});});
  t.mock.timers.tick(60000);
  assert.equal(count,1);
  fail(new Error('timeout'));
  await Promise.resolve();
  t.mock.timers.tick(30000);
  assert.equal(count,2);
  stop();
  fail(new Error('timeout'));
  await Promise.resolve();
});

test('Google e feed travam, o agente vai à próxima busca e registra uma única sessão com dois avisos',async t=>{
  const {api,agent,next,plan}=await setup(t);
  const current=await next();
  const report=createReport();
  let url, visits=0, closes=0, attemptedOnFeed=0;
  const limits=[];
  const page={
    url:()=>url,
    getDefaultNavigationTimeout:()=>10000,
    async goto(target,options){
      limits.push(options.timeout);
      url=target;
      visits++;
      return {url:()=>url,status:()=>200,request:()=>({redirectChain:()=>[]})};
    },
    async evaluate(fn){
      if (fn===inspectDocument) return {url,ready:true,title:'Teste'};
      if (visits===1 || visits===5) throw Error(failure);
    },
    async $$(){if (visits===5) attemptedOnFeed++;return [];},
    async screenshot(){return '/9j/AA==';}
  };
  const clock=t.mock.method(globalThis,'setTimeout',fn=>{fn();});
  const order=t.mock.method(Math,'random',()=>0.5);
  await browse(page,current,report);
  assert.equal(visits,3);
  assert.throws(()=>requireProfileVisit(report),/não confirmou/);
  await runProfileStep(page,current,report);
  assert.equal(visits,5);
  assert.equal(attemptedOnFeed,0);
  requireProfileVisit(report);
  await browse(page,current,report);
  clock.mock.restore();
  order.mock.restore();
  assert.equal(visits,8);
  assert.deepEqual(limits,Array(8).fill(10000));
  assert.equal((await plan()).status,'running');
  let payload;
  const session={plan:current,report,sessionStart:Date.now()-60000,opened:true,error:null};
  const result=await finishSession(session,async()=>{closes++;return {success:true};},
    async(method,path,body)=>{payload=body;return agent('session',body);});
  assert.ok(result.next_session_at);
  assert.equal(closes,1);
  assert.equal((await agent('session',payload)).duplicate,true);
  const saved=await api('warmup/plans/1');
  assert.equal(saved.plan.status,'running');
  assert.equal(saved.plan.sessions_today,1);
  assert.equal(saved.sessions.length,1);
  assert.equal(saved.sessions[0].error,null);
  const events=JSON.parse(saved.sessions[0].activities);
  assert.deepEqual(events.slice(0,3).map(e=>e.status),['loaded','failed_recovery','loaded']);
  assert.equal(events.filter(e=>e.status==='failed_recovery').length,2);
  const feed=events.findIndex(e=>e.message==='Feed do Facebook');
  assert.equal(events[feed].status,'loaded');
  assert.equal(events[feed+1].status,'failed_recovery');
  assert.match(events[feed+1].message,/Feed do Facebook/);
  assert.match(events[feed+2].message,/Google/);
});

test('falha não consome sessão, reenvio é idempotente e retomada preserva progresso após a meia-noite', async t=>{
  const {api,agent,next,plan,sql,resume}=await setup(t);
  const first=await next();
  assert.equal(first.day_current,1);
  const attempt={plan_id:1,day:1,phase:first.phase,started_at:100,finished_at:120};
  await agent('session',attempt);
  assert.equal((await agent('session',attempt)).duplicate,true);
  sql.exec('UPDATE warmup_plans SET started_at=10, next_session_at=0');
  assert.equal((await next()).sessions_today,1);
  const interrupted={...attempt,started_at:200,finished_at:220,error:failure,activities:['Registro parcial']};
  assert.equal((await agent('session',interrupted)).failed,true);
  const failed=await plan();
  assert.equal(failed.status,'failed');
  assert.equal(failed.day_current,1);
  assert.equal(failed.sessions_today,1);
  assert.equal(failed.failed_at,220);
  assert.equal(await next(),null);
  await resume();
  await assert.rejects(resume(),{status:409});
  assert.equal((await agent('session',interrupted)).duplicate,true);
  assert.equal((await agent('update',{plan_id:1,status:'failed',error:failure})).updated,false);
  const retry=await next();
  assert.equal(retry.id,1);
  assert.equal(retry.day_current,1);
  assert.equal(retry.sessions_today,1);
  assert.equal((await plan()).started_at,10);
  assert.equal((await plan()).error,null);
  await agent('session',{...attempt,started_at:300,finished_at:320});
  const state=await api('warmup/plans/1');
  assert.equal(state.plan.day_current,2);
  assert.equal(state.plan.sessions_today,0);
  assert.equal(state.plan.completed_sessions,2);
  assert.equal(state.sessions.length,3);
  assert.equal(state.sessions[1].error,failure);
  assert.deepEqual(JSON.parse(state.sessions[1].activities),['Registro parcial']);
  assert.equal((await api('warmup/plans')).plans.length,1);
});

test('corrige avanço indevido no plano antigo e impede a ativação simultânea de dois planos da FB-004',async t=>{
  const {sql,api,plan,resume,next}=await setup(t);
  sql.exec(`
    UPDATE warmup_plans SET started_at=1,status='failed',phase='create_page',day_current=5,sessions_today=0,error='timeout';
    INSERT INTO warmup_sessions(plan_id,account_id,day,phase,started_at,finished_at,error)
      VALUES(1,1,4,'warm_profile',2,3,NULL),(1,1,4,'warm_profile',4,5,'timeout');
    INSERT INTO warmup_plans(account_id,status,created_at,started_at,day_current,day_total,created_by)
      VALUES(1,'failed',99,100,1,7,'teste');
  `);
  const list=await api('warmup/plans?status=failed');
  const old=list.plans.find(p=>p.id===1);
  assert.equal(old.day_current,4);
  assert.equal(old.sessions_today,1);
  assert.equal(old.phase,'warm_profile');
  assert.equal(old.completed_sessions,1);
  assert.equal((await plan(2)).completed_sessions,0);
  const results=await Promise.allSettled([resume(1),resume(2)]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(results.find(r=>r.status==='rejected').reason.status,409);
  assert.equal(sql.prepare("SELECT count(*) n FROM warmup_plans WHERE status='pending'").get().n,1);
  const resumed=await next();
  assert.equal(resumed.day_current,resumed.id===1?4:1);
  assert.equal(resumed.sessions_today,resumed.id===1?1:0);
  assert.equal((await api('warmup/plans',{account_id:1})).created.length,0);
  assert.equal((await api('warmup/plans/batch',{rows:[{code:'FB-004'}]})).created.length,0);
});

test('falha da última sessão não conclui o plano e não apaga o histórico',async t=>{
  const {sql,agent,plan,resume,next}=await setup(t);
  sql.exec("UPDATE warmup_plans SET status='running',started_at=10,day_current=7,phase='warm_profile',sessions_per_day=1");
  const attempt={plan_id:1,day:7,phase:'warm_profile',started_at:42};
  await agent('session',{...attempt,error:failure});
  assert.equal((await plan()).status,'failed');
  await resume();
  assert.equal((await next()).phase,'warm_profile');
  assert.equal((await agent('session',{...attempt,started_at:52})).done,true);
  assert.equal((await plan()).status,'done');
  await assert.rejects(resume(),{status:409});
  assert.equal(await next(),null);
  assert.equal((await plan()).next_session_at,null);
  await agent('update',{plan_id:1,status:'running'},409);
  assert.equal(await next(),null);
});

async function lastSession(t) {
  const ctx=await setup(t);
  ctx.sql.exec("UPDATE warmup_plans SET status='running',started_at=1,day_current=7,phase='warm_profile',sessions_today=1");
  const add=ctx.sql.prepare('INSERT INTO warmup_sessions(plan_id,account_id,day,phase,started_at,finished_at) VALUES(1,1,?,?,?,?)');
  for(let i=0;i<13;i++){
    const day=1+Math.floor(i/2);
    const phase=day<=4?'warm_profile':day===5?'create_page':day===6?'warm_page':'warm_profile';
    add.run(day,phase,2*i+1,2*i+2);
  }
  const events=[];
  const session={
    plan:await ctx.next(),opened:true,sessionStart:200,error:null,report:createReport(),
    browser:{disconnect:async()=>{events.push('disconnect');}}
  };
  const stop=async(method,path)=>{
    events.push([method,path]);
    return {success:true};
  };
  const save=async(method,path,payload)=>{
    events.push([method,path]);
    return ctx.agent('session',payload);
  };
  t.mock.method(console,'error',()=>{});
  t.mock.method(console,'log',()=>{});
  return {...ctx,events,session,stop,save};
}

test('a última sessão fecha o perfil antes de concluir e deixa a conta fora da fila',async t=>{
  const {session,events,stop,save,plan,next}=await lastSession(t);
  assert.deepEqual(await finishSession(session,stop,save),{done:true});
  assert.deepEqual(events,['disconnect',['GET','/browser_profiles/71/stop'],['POST','/api/warmup/agent/session']]);
  const p=await plan();
  assert.equal(p.status,'done');
  assert.equal(p.phase,'done');
  assert.equal(p.next_session_at,null);
  assert.equal(p.current_step,null);
  assert.equal(await next(),null);
  assert.equal(await next(),null);
});

test('resposta negativa, incompleta ou expirada ao fechar o Dolphin exige revisão e preserva a sessão anterior',async t=>{
  for (const stop of [async()=>({success:false}),async()=>({}),async()=>{throw new Error('timeout');}]) {
    const {session,plan,save,next}=await lastSession(t);
    await finishSession(session,stop,save);
    const p=await plan();
    assert.equal(p.status,'failed');
    assert.equal(p.sessions_today,1);
    assert.match(p.error,/Fechamento não confirmado/);
    assert.equal(await next(),null);
  }
});

test('o agente fecha mesmo com falha de execução e não fecha um perfil cuja abertura não confirmou',async t=>{
  const {session,events,plan,stop,save,next}=await lastSession(t);
  await finishSession({...session,error:failure},stop,save);
  assert.deepEqual(events[1],['GET','/browser_profiles/71/stop']);
  assert.equal((await plan()).error,failure);
  assert.equal(await next(),null);
  const other=await lastSession(t);
  await finishSession({...other.session,opened:false,browser:null},other.stop,other.save);
  assert.deepEqual(other.events,[['POST','/api/warmup/agent/session']]);
  assert.equal((await other.plan()).status,'failed');
});

test('perda da resposta final só reenvia o relatório original, sem nova abertura ou duplicação',async t=>{
  const {session,events,stop,save,api,next}=await lastSession(t);
  const lost=async(...args)=>{await save(...args);throw new Error('Conexão perdida');};
  assert.equal(await finishSession(session,stop,lost),null);
  assert.equal(await flushPendingReports(save),0);
  assert.deepEqual(events,['disconnect',['GET','/browser_profiles/71/stop'],
    ['POST','/api/warmup/agent/session'],['POST','/api/warmup/agent/session']]);
  assert.equal((await api('warmup/plans/1')).sessions.length,14);
  assert.equal(await next(),null);
});

test('pausa, cancelamento, falta de vínculo e planos inexistentes são respeitados',async t=>{
  const {api,sql,resume,next,agent,plan}=await setup(t);
  await api('warmup/plans/1/pause',{});
  assert.equal(await next(),null);
  await resume();
  assert.equal((await next()).id,1);
  await api('warmup/plans/1/cancel',{});
  await agent('session',{plan_id:1,day:1,phase:'warm_profile',error:failure,started_at:400});
  assert.equal((await plan()).status,'cancelled');
  await assert.rejects(resume(),{status:409});
  await assert.rejects(resume(404),{status:404});
  sql.exec("UPDATE accounts SET dolphin_profile_id=NULL");
  await api('warmup/plans',{account_id:1});
  assert.equal(await next(),null);
  await assert.rejects(resume(2),{status:409,message:/Vincule/});
});

test('painel de retomada mostra o vínculo e só corrige o nome da Página quando confirmado',async t=>{
  const {env,sql,plan}=await setup(t);
  const handlers={},toast={},root={contains:()=>true,querySelector:()=>null};
  let accepted=false,warning='';
  globalThis.document={getElementById:id=>id==='toast'?toast:root,addEventListener:(k,v)=>{handlers[k]=v;}};
  globalThis.window={scrollTo(){},confirm(msg){warning=msg;return accepted;},
    prompt(msg,initial){warning=msg;assert.equal(initial,'Nome antigo');return accepted?'Loja atual':null;}};
  t.after(()=>{delete globalThis.document;delete globalThis.window;});
  t.mock.method(globalThis,'setInterval',()=>0);
  t.mock.method(globalThis,'setTimeout',()=>0);
  t.mock.method(globalThis,'fetch',(path,opts)=>worker.fetch(new Request('http://localhost'+path,opts),env));
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  const click=dataset=>handlers.click({target:{closest:()=>({dataset})},preventDefault(){}});
  await import('../public/app.js?resume-page-target');
  await tick();
  for(const link of ['https://www.facebook.com/profile.php?id=123456789','Loja atual']) {
    sql.prepare('UPDATE accounts SET page=?').run(link);
    sql.exec("UPDATE warmup_plans SET page_name='Nome antigo',status='failed',phase='create_page',day_current=5,error='lista'");
    click({act:'view',view:'aquecimento'});
    click({act:'warm-refresh'});
    await tick();
    accepted=false;
    const retry={act:'warm-recover',id:'1'};
    click(retry);
    await tick();
    assert.match(warning,link==='Loja atual'?/Usar “Loja atual”/:/ID 123456789/);
    assert.equal((await plan()).page_name,'Nome antigo');
    assert.equal((await plan()).status,'failed');
    accepted=true;
    click(retry);
    await tick();
    const updated=await plan();
    assert.equal(updated.page_name,'Loja atual');
    assert.equal(updated.status,'pending');
    assert.equal(updated.page_url,link);
    assert.equal(updated.day_current,5);
  }
});

test('painel recupera três sessões mesmo quando o plano antigo pulou um dia e só retoma após confirmação',async t=>{
  const {env,sql,plan,next,agent}=await setup(t);
  sql.exec(`
    UPDATE accounts SET code='FB-001';
    UPDATE warmup_plans SET status='failed',started_at=1,day_current=3,sessions_today=1,error='Runtime.callFunctionOn timed out.';
    INSERT INTO warmup_sessions(plan_id,account_id,day,phase,started_at,finished_at,duration_ms,error) VALUES
      (1,1,1,'warm_profile',1,2,1000,NULL),(1,1,1,'warm_profile',3,4,1000,NULL),
      (1,1,2,'warm_profile',5,6,1000,NULL),(1,1,3,'warm_profile',7,558007,558000,'timeout');
  `);
  const handlers={},toast={},root={contains:()=>true,querySelector:()=>null};
  let accepted=false,warning='';
  globalThis.document={getElementById:id=>id==='toast'?toast:root,addEventListener:(k,v)=>{handlers[k]=v;}};
  globalThis.window={scrollTo(){},confirm(msg){warning=msg;return accepted;}};
  t.after(()=>{delete globalThis.document;delete globalThis.window;});
  t.mock.method(globalThis,'setInterval',()=>0);
  t.mock.method(globalThis,'setTimeout',()=>0);
  t.mock.method(globalThis,'fetch',(path,opts)=>worker.fetch(new Request('http://localhost'+path,opts),env));
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  const click=dataset=>handlers.click({target:{closest:()=>({dataset})},preventDefault(){}});
  await import('../public/app.js?warm-resume');
  await tick();
  click({act:'open',id:'1'});
  await tick();
  assert.match(root.innerHTML,/data-act="warm-recover" data-id="1"/);
  click({act:'warm-start',id:'1'});
  assert.match(warning,/começa do zero/);
  assert.equal(sql.prepare('SELECT count(*) n FROM warmup_plans').get().n,1);
  click({act:'close'});
  click({act:'view',view:'aquecimento'});
  await tick();
  assert.match(root.innerHTML,/Plano #1/);
  assert.match(root.innerHTML,/Dia 2\/7 · sessão 2\/2/);
  assert.match(root.innerHTML,/3 sessões concluídas · tentativa interrompida após 9 min/);
  assert.match(root.innerHTML,/O navegador demorou para responder/);
  assert.match(root.innerHTML,/data-act="warm-history" data-id="1"/);
  const retry={act:'warm-recover',id:'1'};
  click(retry);
  await tick();
  assert.match(warning,/FB-001 · Plano #1/);
  assert.match(warning,/pode repetir ações/);
  assert.equal((await plan()).status,'failed');
  assert.equal(sql.prepare('SELECT day_current FROM warmup_plans').get().day_current,3);
  accepted=true;
  click(retry);
  await tick();
  assert.equal(toast.textContent,'Plano retomado com o progresso salvo');
  assert.doesNotMatch(root.innerHTML,/data-act="warm-recover"/);
  assert.equal((await plan()).status,'pending');
  const resumed=await next();
  assert.equal(resumed.day_current,2);
  assert.equal(resumed.sessions_today,1);
  assert.equal((await plan()).completed_sessions,3);
  await agent('session',{plan_id:1,day:2,phase:'warm_profile',started_at:558008});
  assert.equal((await plan()).day_current,3);
  assert.equal((await plan()).completed_sessions,4);
  sql.exec(`UPDATE warmup_plans SET status='failed',error='timeout';
    INSERT INTO warmup_plans(id,account_id,status,created_at,day_current,day_total,created_by,error)
      VALUES(8,1,'failed',1,1,7,'teste','timeout'),(9,1,'failed',2,1,7,'teste','timeout');`);
  await agent('heartbeat',{});
  click({act:'warm-refresh'});
  await tick();
  const [latest,previous]=root.innerHTML.split('Planos anteriores');
  assert.match(latest,/Agente online/);
  assert.match(latest,/Plano #1/);
  assert.doesNotMatch(latest,/Plano #[89]/);
  for(const id of [8,9]){
    assert.ok(previous.includes('Plano #'+id));
    assert.ok(previous.includes('data-act="warm-history" data-id="'+id+'"'));
  }
  t.mock.method(globalThis,'fetch',(path,opts)=>path.endsWith('agent-status')
    ? Promise.reject(new Error('rede')) : worker.fetch(new Request('http://localhost'+path,opts),env));
  click({act:'warm-refresh'});
  await tick();
  assert.match(root.innerHTML,/Status do agente indisponível/);
  assert.doesNotMatch(root.innerHTML,/Agente (online|offline)/);
});
