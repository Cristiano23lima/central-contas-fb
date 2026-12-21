import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { migrateProxySecrets } from '../src/index.js';
import { encryptSecret } from '../src/crypto.js';
import { fixture } from './helpers/operations-db.js';

const raw='Proxy.Example.invalid:08080:alice:test-secret';
const same='socks5://bob:other-secret@proxy.example.invalid.:8080';
const warning='Proxy já sendo utilizado pela conta FB-001.';
const blocked={status:409,message:warning};
const setup=t=>{
  const f=fixture();
  t.after(()=>f.sql.close());
  return f;
};

test('proxy is unique across networks, statuses, protocols and different credentials',async t=>{
  const {api,sql}=setup(t);
  const {account:a}=await api('accounts',{name:'Primeira',status:'inativa',proxy:raw});
  const publicInfo=await api('accounts');
  assert.equal(a.proxy,'Configurado');
  assert.doesNotMatch(JSON.stringify(publicInfo),/proxy_key|proxy_enc|alice|example.invalid|secret/);
  const key=sql.prepare('SELECT proxy_key FROM accounts').get().proxy_key;
  assert.ok(key && !JSON.stringify(publicInfo).includes(key));
  await assert.rejects(api('accounts/check-proxy',{proxy:same}),blocked);
  await assert.rejects(api('accounts',{name:'Segunda',platform:'tiktok',proxy:same}),blocked);
  assert.equal(sql.prepare('SELECT count(*) n FROM status_history').get().n,1);
  const {account:b}=await api('accounts',{name:'Segunda',platform:'tiktok',proxy:'proxy.example.invalid:8081'});
  await assert.rejects(api('accounts/2',{name:'Não alterar',proxy:raw},'PATCH'),blocked);
  assert.equal((await api('accounts/2')).account.name,b.name);
  assert.deepEqual(await api('accounts/check-proxy',{proxy:same,account_id:a.id}),{available:true});
  await api('accounts/1',{proxy:same},'PATCH');
  assert.equal(sql.prepare('SELECT proxy_key FROM accounts WHERE id=1').get().proxy_key,key);
  await api('accounts/1',{proxy:''},'PATCH');
  await assert.rejects(api('accounts/2',{proxy:raw},'PATCH'),blocked);
  await api('accounts/1',{clear_proxy:true},'PATCH');
  await api('accounts/2',{proxy:raw},'PATCH');
  await assert.rejects(api('accounts/1',{proxy:same},'PATCH'),{status:409,message:/TT-002/});
  await api('accounts/2',{proxy:'other.invalid:3131'},'PATCH');
  await api('accounts/1',{proxy:same},'PATCH');
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM accounts').get().n,2);
});

test('legacy encrypted and plaintext entries are checked before, during and after indexing',async t=>{
  const {api,sql,env}=setup(t);
  await api('accounts',{name:'A'});
  await api('accounts',{name:'B',platform:'tiktok'});
  const cipher=await encryptSecret(env,same,'proxy');
  sql.prepare('UPDATE accounts SET proxy=? WHERE id=1').run(raw);
  sql.prepare('UPDATE accounts SET proxy_enc=? WHERE id=2').run(cipher);
  for (let i=0;i<2;i++) {
    await assert.rejects(api('accounts/check-proxy',{proxy:same}),blocked);
    await assert.rejects(api('accounts/check-proxy',{proxy:raw,account_id:1}),{status:409,message:/TT-002/});
    await migrateProxySecrets(env);
  }
  const rows=sql.prepare('SELECT proxy,proxy_enc,proxy_key FROM accounts').all();
  assert.equal(rows.filter(r=>r.proxy_key).length,1);
  assert.ok(rows.every(r=>!r.proxy && r.proxy_enc));
  assert.equal(rows[1].proxy_enc,cipher);
  await api('accounts/1',{clear_proxy:true},'PATCH');
  await assert.rejects(api('accounts',{name:'Terceira',proxy:raw}),{status:409,message:/TT-002/});
  await migrateProxySecrets(env);
  assert.ok(sql.prepare('SELECT proxy_key FROM accounts WHERE id=2').get().proxy_key);
});

test('simultaneous assignments result in one owner, one conflict and no extra Dolphin request',async t=>{
  const {api,sql}=setup(t);
  const calls=[];
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    if (new URL(url).pathname==='/browser_profiles/statuses') return Response.json({data:[{id:1,name:'Em configuração'}]});
    if (opts.method==='POST') calls.push(url);
    return Response.json({data:{value:'test'},browserProfileId:42});
  });
  await api('integrations/dolphin',{token:'mock-only-token'});
  const attempts=await Promise.allSettled([api('accounts',{name:'A',proxy:raw}),
    api('accounts',{name:'B',platform:'tiktok',proxy:same})]);
  assert.equal(calls.length,1);
  assert.equal(attempts.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(attempts.find(r=>r.status==='fulfilled').value.dolphin_error,undefined);
  const owner=attempts.find(r=>r.status==='fulfilled').value.account;
  const conflict=attempts.find(r=>r.status==='rejected').reason;
  assert.equal(conflict.status,409);
  assert.ok(conflict.message.includes(owner.code));
  assert.equal(sql.prepare('SELECT count(*) n FROM accounts').get().n,1);
  const key=sql.prepare('SELECT proxy_key FROM accounts').get().proxy_key;
  assert.throws(()=>sql.prepare("INSERT INTO accounts(name,proxy_key,created_at,updated_at) VALUES('X',?,0,0)").run(key),/UNIQUE/);
});

test('form warns near the field, ignores stale checks and still catches conflicts on submit',async t=>{
  const {api,env}=setup(t);
  await api('accounts',{name:'Primeira',proxy:raw});
  const handlers={},hint={},input={setAttribute(k,v){this[k]=v;},focus(){}};
  const root={contains:()=>true,querySelector:s=>s==='#proxy-error'?hint:s==='[data-k="f-proxy"]'?input:null};
  globalThis.document={getElementById:()=>root,addEventListener:(k,f)=>{handlers[k]=f;}};
  t.after(()=>{delete globalThis.document;});
  t.mock.method(globalThis,'setInterval',()=>0);
  let pending;
  t.mock.method(globalThis,'setTimeout',fn=>{pending=fn;return 0;});
  let done;
  t.mock.method(globalThis,'fetch',(path,opts)=>{
    done=worker.fetch(new Request('http://localhost'+path,opts),env);
    return done;
  });
  await import('../public/app.js?proxy-conflicts');
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  await tick();
  const click=dataset=>handlers.click({target:{closest:()=>({dataset})},preventDefault(){}});
  const type=(f,value)=>handlers.input({target:{dataset:{f},value}});
  click({act:'platform',platform:'tiktok'});
  click({act:'new'});
  type('name','Segunda');
  type('proxy',same);
  const late=pending();
  type('proxy','free.example.invalid:80');
  await late;
  assert.ok(!hint.textContent);
  type('proxy',raw);
  await pending();
  assert.equal(hint.textContent,warning);
  assert.equal(input['aria-invalid'],'true');
  type('proxy',same);
  assert.equal(hint.hidden,true);
  handlers.submit({target:{id:'acc-form'},preventDefault(){}});
  await done;
  await tick();
  assert.ok(root.innerHTML.includes(warning));
  assert.equal((await api('accounts')).accounts.length,1);
});
