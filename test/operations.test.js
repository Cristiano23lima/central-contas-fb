import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture,profile } from './helpers/operations-db.js';
import { operations, monitorOperations } from '../src/operations.js';
import { coverage, budget, duration } from '../public/coverage.js';

const start = Date.UTC(2026,11,15,12);
const verify = {action:'verify',market:'available',review:'approved',identity:true,billing:true,creative:true,tracking:true};
const offer = {name:'Oferta piloto',currency:'USD',zone:'America/Sao_Paulo',cap:'100,00',owner:'Equipe',
  destination:'example.invalid',conversion:'Purchase',facebookCampaign:'F01',facebookCheck:true,facebookActive:true};
function setup(t) {
  const f=fixture();
  t.after(()=>f.sql.close());
  const call=(path,b,now=start)=>operations(f.env,'/api/ops/'+path,b,'test',null,now);
  const tt=async(b,now)=>{
    const a=(await f.api('accounts/1')).account;
    return call('tiktok',{id:1,version:a.tt_version,...b},now);
  };
  const state=async()=> (await f.api('accounts/1')).account;
  return {...f,call,tt,state};
}

test('isolates TikTok from Meta, the FB agent, status overrides and Facebook secrets',async t=>{
  const {api,sql}=setup(t);
  await assert.rejects(api('accounts',{...profile,proxy:'private'}),{status:400,message:/Proxy inválido/});
  const a=(await api('accounts',{...profile,fb_pass:'dont-save',fb_email:'fb@example.invalid'})).account;
  assert.equal(a.code,'TT-001');
  assert.equal(a.has_fb_pass,0);
  assert.equal(a.fb_email,null);
  assert.equal(a.mail_address,null);
  await assert.rejects(api('accounts/1',{fb_pass:'dont-save'},'PATCH'),{status:400});
  assert.equal(a.proxy,null);
  assert.equal((await api('accounts',{name:'Facebook'})).account.code,'FB-002');
  assert.equal(sql.prepare('SELECT platform FROM accounts WHERE id=2').get().platform,'facebook');
  await assert.rejects(api('accounts',{...profile,status:'pronta'}),{status:409});
  await assert.rejects(api('accounts/1/status',{to:'pronta'}),{status:409});
  await assert.rejects(api('accounts/bulk-status',{ids:[2,1],to:'anunciando'}),{status:409});
  assert.equal((await api('accounts/2')).account.status,'config');
  await assert.rejects(api('accounts/1/dolphin',{}),{status:400,message:/Conecte o Dolphin/});
  await assert.rejects(api('ad-accounts/act_1/link',{account_id:1}),{status:404});
  await assert.rejects(api('accounts/1',{platform:'facebook'},'PATCH'),{status:409});
  assert.equal((await api('warmup/plans',{account_id:1})).created.length,0);
  assert.equal((await api('warmup/plans/batch',{rows:[{code:a.code}]})).created.length,0);
});

test('72 active hours, final recheck, pause, late approval and suspension',async t=>{
  const {api,tt,state}=setup(t);
  const a=(await api('accounts',profile)).account;
  await assert.rejects(tt({action:'start'}));
  await tt(verify);
  await assert.rejects(tt({action:'start',version:a.tt_version}),{status:409});
  await tt({action:'start',start:1,paused:-duration});
  await tt({action:'pause'},start+100);
  await tt({action:'resume'},start+6100);
  const end=start+duration+6000;
  await tt(verify,end-1);
  assert.equal((await state()).status,'aquecendo');
  await tt({...verify,review:'pending'},end);
  assert.equal((await state()).status,'aquecendo');
  await tt(verify,end+1);
  assert.equal((await state()).status,'pronta');
  await tt({action:'live'},end+2);
  assert.equal((await state()).status,'anunciando');
  await tt({...verify,review:'suspended'},end+3);
  assert.equal((await state()).status,'bloqueada');
  await tt(verify,end+4);
  assert.equal((await state()).status,'config');
  const h=await api('ops/history?subject=tiktok&id=1');
  assert.equal(h.events.length,5);
  assert.ok((await api('ops/history?subject=tiktok&id=1&before='+h.next)).events.every(e=>e.id<h.next));
});

test('token encrypted, limited to correct advertiser, network error is not a suspension',async t=>{
  const {api,sql,state,tt,env}=setup(t);
  const key='test-only-read-token';
  await api('accounts',profile);
  let status='STATUS_ENABLE';
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    assert.equal(url.hostname,'business-api.tiktok.com');
    assert.equal(opts.headers['Access-Token'],key);
    if (!status) throw Error('offline');
    return Response.json({code:0,data:{list:[{advertiser_id:profile.advertiser,status}]}});
  });
  await tt({action:'connect',token:key});
  assert.ok(!JSON.stringify(await state()).includes(key));
  assert.match(sql.prepare('SELECT tt_token_enc FROM accounts').get().tt_token_enc,/^v1:/);
  status=null;
  await monitorOperations(env,start+600000);
  const failed=await state();
  assert.equal(failed.status,'config');
  assert.equal(JSON.parse(failed.tt_data).error,true);
  status='STATUS_DISABLE';
  await monitorOperations(env,start+1200000);
  assert.equal((await state()).status,'bloqueada');
  await tt({action:'disconnect'});
  await assert.rejects(tt(verify));
});

test('incident lifecycle, duplicate prevention, monitoring transitions and validated coverage',async t=>{
  const {api,env,tt,sql}=setup(t);
  await api('accounts',profile);
  const now=Date.now()-5000;
  await tt(verify,now-duration);await tt({action:'start'},now-duration);await tt(verify,now);
  await api('accounts',{name:'Marca FB',status:'pronta'});
  const config={...offer,facebook:2,tiktok:1,tiktokCampaign:'T01',tiktokCheck:true,tiktokActive:true};
  await assert.rejects(api('ops/offer',{...config,facebook:1}));
  await api('ops/offer',config);
  const inspect=async()=>{
    const {offers,ads,incidents}=await api('ops');
    return coverage(offers[0],(await api('accounts')).accounts,ads,incidents,Date.now());
  };
  assert.equal((await inspect()).count,2);
  const issue={offer:1,kind:'suspension',channel:'tiktok',description:'Análise',owner:'Admin'};
  await api('ops/incident',issue);
  await assert.rejects(api('ops/incident',issue),{status:409});
  assert.equal((await inspect()).label,'Contingência ativa');
  await monitorOperations(env);
  const count=()=>sql.prepare('SELECT count(*) AS n FROM alert_log').get().n;
  const n=count();
  assert.ok(n>0);
  await monitorOperations(env);
  assert.equal(count(),n);
  const {incidents}=await api('ops');
  await api('ops/incident',{...issue,...incidents[0],resolve:true});
  assert.equal((await inspect()).count,1);
  const fresh=(await api('ops')).offers[0];
  await api('ops/offer',{...config,id:1,version:fresh.version});
  assert.equal((await inspect()).count,2);
  await api('ops/incident',{...issue,channel:'shared',kind:'checkout'});
  assert.equal((await inspect()).count,0);
  await monitorOperations(env);
  assert.ok(count()>n);
});

test('budget uses cents, expires at midnight or 20 minutes, concurrent writes rejected',async t=>{
  const {api,call}=setup(t);
  await api('accounts',{name:'A'});
  await api('ops/offer',{...offer,facebook:1});
  const {offers:[o]}=await api('ops');
  const b={id:o.id,version:o.version,spent:'22,56',committed:'5',today:true,week:true,ttWeek:'10',fbWeek:'30'};
  await call('budget',b);
  await assert.rejects(call('budget',b),{status:409});
  const {offers:[updated]}=await api('ops');
  assert.deepEqual(budget(updated.details,start),{share:25,remaining:7244});
  assert.equal(budget(updated.details,start+1200001).remaining,null);
  const midnight=Date.UTC(2026,11,16,3);
  assert.equal(budget({...updated.details,moneyAt:midnight-100},midnight).remaining,null);
});

test('proxy stays out of reads, edits preserve ciphertext, legacy migration is idempotent',async t=>{
  const {api,sql,env}=setup(t);
  const { migrateProxySecrets }=await import('../src/index.js');
  const { decryptSecret }=await import('../src/crypto.js');
  const raw='proxy.example.invalid:1234:test:not-a-real-password';
  await api('accounts',{name:'Profile',proxy:raw});
  await api('accounts/1',{name:'Renamed',proxy:''},'PATCH');
  assert.ok(!JSON.stringify(await api('accounts')).includes('not-a-real-password'));
  assert.ok(!JSON.stringify(await api('accounts/1')).includes('not-a-real-password'));
  const get=()=>sql.prepare('SELECT proxy,proxy_enc FROM accounts WHERE id=1').get();
  assert.equal(await decryptSecret(env,get().proxy_enc,'proxy'),raw);
  sql.prepare('UPDATE accounts SET proxy=?,proxy_enc=NULL').run(raw);
  await migrateProxySecrets(env);
  const migrated=get();
  assert.equal(migrated.proxy,null);
  assert.equal(await decryptSecret(env,migrated.proxy_enc,'proxy'),raw);
  await migrateProxySecrets(env);
  assert.equal(get().proxy_enc,migrated.proxy_enc);
  await api('accounts/1',{clear_proxy:true},'PATCH');
  assert.equal(get().proxy_enc,null);
});

test('Telegram mock sends one alert per transition, escapes labels and omits private notes',async t=>{
  const {api,env,sql}=setup(t);
  const {encryptSecret}=await import('../src/crypto.js');
  const insert=sql.prepare('INSERT INTO settings(key,value) VALUES(?,?)');
  insert.run('telegram_token_enc',await encryptSecret(env,'fake','telegram_token'));
  insert.run('telegram_chat_id','-123');
  const sent=[];
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    assert.equal(new URL(url).hostname,'api.telegram.org');
    sent.push(JSON.parse(opts.body).text);
    return Response.json({ok:true,result:{}});
  });
  await api('accounts',{name:'Marca',status:'pronta'});
  await api('ops/offer',{...offer,facebook:1,name:'A & B'});
  await api('ops/incident',{offer:1,channel:'facebook',kind:'payment',owner:'Admin',description:'Nota reservada'});
  await monitorOperations(env);
  await monitorOperations(env);
  assert.equal(sent.length,1);
  assert.match(sent[0],/A &amp; B/);
  assert.match(sent[0],/Pagamento recusado/);
  assert.ok(!sent[0].includes('reservada'));
  assert.equal(sql.prepare('SELECT MIN(sent) AS sent FROM alert_log').get().sent,1);
});


test('health and spending notifications distinguish threshold, cap and remaining quota',async t=>{
  const {api,sql,env,tt,state}=setup(t);
  await api('accounts',profile);
  const financial={action:'finance',currency:'USD',health:'good',spent:'100',threshold:'50',limit:'200',groups:'100',used:'20'};
  await tt(financial);
  await monitorOperations(env);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM alert_log').get().n,0);
  await tt({...financial,spent:'180',health:'attention',used:'95'});
  await monitorOperations(env);
  const alert=sql.prepare('SELECT message FROM alert_log').get().message;
  assert.match(alert,/Exige atenção/);
  assert.match(alert,/90%/);
  assert.match(alert,/Cota de grupos/);
  assert.equal((await state()).status,'config');
});

test('correction of advertiser invalidates old approval, never changes active target',async t=>{
  const {api,tt,state}=setup(t);
  await api('accounts',profile);
  await tt(verify);
  const patch={...profile,advertiser:'222',action:'configure'};
  await tt(patch);
  const changed=JSON.parse((await state()).tt_data);
  assert.equal(changed.advertiser,'222');
  assert.equal(changed.review,'unknown');
  await tt(verify);
  await tt({action:'start'});
  await assert.rejects(tt(patch));
});

test('Meta account status, stale monitoring and expired campaign evidence override operator claim',async t=>{
  const {api,sql}=setup(t);
  await api('accounts',{name:'Marca',status:'pronta'});
  const now=Date.now();
  sql.prepare("INSERT INTO ad_accounts(id,account_id,account_status,first_seen_at,last_seen_at) VALUES('act_111',1,1,?,?)").run(now,now);
  await api('ops/offer',{...offer,facebook:1,facebookAd:'act_111'});
  const {ads,offers,incidents}=await api('ops');
  const {accounts}=await api('accounts');
  const check=when=>coverage(offers[0],accounts,ads,incidents,when).facebook;
  assert.equal(check(now).ok,true);
  assert.equal(check(now+1200001).label,'Sem leitura recente');
  ads[0].missing=1;
  assert.ok(!check(now).ok);
  ads[0].missing=0;
  ads[0].last_seen_at=now+8*86400000;
  assert.equal(check(now+8*86400000).label,'Revalidar teste');
});

