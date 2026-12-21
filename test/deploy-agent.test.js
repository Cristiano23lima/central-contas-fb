import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture } from './helpers/operations-db.js';
import { blockersQuery, describeBlockers, parseBlockers, waitForIdle, heartbeatQuery, waitForNewHeartbeat } from '../scripts/agent-idle.mjs';

test('publicação só confirma o agente online após um novo sinal no D1',async t=>{
  const {sql}=fixture();
  t.after(()=>sql.close());
  let time=0;
  const options={now:()=>time,wait:async ms=>{time+=ms;},timeout:30000};
  const write=sql.prepare("INSERT OR REPLACE INTO settings (key,value,updated_at) VALUES ('warmup_agent_heartbeat',?,?)");
  const read=()=>JSON.stringify([{success:true,results:sql.prepare(heartbeatQuery).all()}]);
  assert.equal(JSON.parse(read())[0].results[0].heartbeat,0);
  const stamp=Date.now();
  write.run(String(stamp-1000),stamp);
  await assert.rejects(waitForNewHeartbeat(read,options),/não recebeu um novo sinal/);
  time=0;
  await waitForNewHeartbeat(()=>{
    if(time===20000) write.run(String(stamp),stamp);
    return read();
  },options);
  assert.equal(time,20000);
  await assert.rejects(waitForNewHeartbeat(()=>'[]',options),/não confirmou/);
});

test('deploy separa a fila das sessões com atividade e ignora horários futuros e planos encerrados',async t=>{
  const {api,sql}=fixture();
  t.after(()=>sql.close());
  await api('accounts',{code:'FB-001',name:'Teste'});
  const add=sql.prepare(`INSERT INTO warmup_plans
    (account_id,status,current_step,next_session_at,created_by,created_at)
    VALUES(1,?,?,?,'teste',1)`);
  add.run('pending',null,null);
  add.run('running',null,Date.now()+3600000);
  add.run('running','Navegando',null);
  add.run('paused',null,null);
  add.run('paused','Encerrando',null);
  add.run('running',null,Date.now()+60000);
  add.run('running',null,1);
  add.run('failed',null,null);
  add.run('done',null,null);
  add.run('cancelled',null,null);
  const rows=sql.prepare(blockersQuery).all();
  assert.deepEqual(rows.map(r=>[r.id,r.reason]),[
    [1,'queued'],[3,'activity'],[5,'activity'],[6,'soon'],[7,'due']
  ]);
  assert.match(describeBlockers(rows),/FB-001 .*#1.*na fila/);
  assert.match(describeBlockers(rows),/Sem sinal recente/);
});

test('a espera mantém a proteção com sinal antigo e só libera com a fila vazia',async()=>{
  const active={id:11,code:'FB-008',reason:'activity',heartbeat:1,checked_at:600000};
  const queued={...active,id:5,code:'FB-001',reason:'queued'};
  const states=[[active,queued],[active],[]], messages=[];
  let time=0;
  await waitForIdle(()=>states.shift(),{
    now:()=>time,wait:async ms=>{time+=ms;},log:msg=>messages.push(msg)
  });
  assert.equal(time,60000);
  assert.equal(states.length,0);
  assert.match(messages[0],/Último sinal/);
  assert.match(messages.at(-1),/Nenhuma sessão/);
});

test('tempo esgotado ou erro da Central nunca libera o reinício',async()=>{
  let time=0;
  await assert.rejects(waitForIdle(()=>[{id:5,reason:'queued'}],{
    wait:async ms=>{time+=ms;},now:()=>time,log:()=>{},timeout:45000
  }),/Tempo de espera esgotado/);
  assert.equal(time,45000);
  for(const bad of ['[]','[{"success":false,"results":[]}]','[{"success":true,"results":[{"busy":2}]}]','inválido']){
    assert.throws(()=>parseBlockers(bad));
  }
  assert.deepEqual(parseBlockers('[{"success":true,"results":[]}]'),[]);
});
