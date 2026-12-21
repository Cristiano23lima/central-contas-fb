import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fixture } from './helpers/operations-db.js';
import { operations, monitorOperations } from '../src/operations.js';
import { duration } from '../public/coverage.js';
import { createOperations } from '../public/operations.js';

test('Ads migration preserves previous audit IDs, events, indexes and account references', t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const migrate=f=>db.exec(readFileSync('migrations/'+f,'utf8'));
  for(const f of readdirSync('migrations').filter(f=>f.endsWith('.sql') && f<'0009').sort()) migrate(f);
  db.exec(`INSERT INTO accounts(name,created_at,updated_at) VALUES ('Original',10,10);
    INSERT INTO access_log(id,account_id,action,field,actor,at) VALUES
      (8,1,'reveal','fb_pass','tester',11),(12,1,'copy','mail_pass','tester',12)`);
  const entries=()=>db.prepare('SELECT * FROM access_log ORDER BY id').all();
  const before=entries();
  migrate('0009_tiktok_ads_credentials.sql');
  assert.deepEqual(entries(),before);
  assert.equal(db.prepare('SELECT tt_ads_login,tt_ads_pass_enc FROM accounts').get().tt_ads_pass_enc,null);
  assert.equal(db.prepare('PRAGMA index_list(access_log)').all().length,2);
  db.exec("INSERT INTO access_log(account_id,action,field,actor,at) VALUES (1,'copy','tt_ads_pass','tester',13)");
  assert.equal(entries().at(-1).id,13);
  assert.throws(()=>db.exec("INSERT INTO access_log(account_id,action,field,actor,at) VALUES (1,'copy','bad','tester',14)"),/CHECK/);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  db.exec('DELETE FROM accounts WHERE id=1');
  assert.equal(entries().length,0);
});

test('country migration preserves previous profile data and never guesses a country', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const migrate = file => db.exec(readFileSync('migrations/' + file, 'utf8'));
  readdirSync('migrations').filter(f => /^000[1-6]_/.test(f)).sort().forEach(migrate);
  const tt = JSON.stringify({ region:'México', handle:'perfil', market:'available', start:1000 });
  const add = db.prepare("INSERT INTO accounts(name,created_at,updated_at,platform,tt_data) VALUES('Teste',1,1,?,?)");
  add.run('tiktok',tt);
  add.run('facebook',null);
  migrate('0007_registration_country.sql');
  const rows = db.prepare('SELECT * FROM accounts ORDER BY id').all();
  assert.equal(rows[0].registration_country,'México');
  assert.equal(rows[0].tt_data,tt);
  assert.equal(rows[1].registration_country,null);
});

test('TikTok can be prepared and handed over without campaign, market or offer', async t => {
  const {sql,api,env} = fixture();
  t.after(() => sql.close());
  const {account:a} = await api('accounts',{ name:'Projeto',platform:'tiktok',handle:'@marca',registration_country:'Brasil', browser_profile:'TT Brasil' });
  assert.equal(a.browser_profile,'TT Brasil');
  assert.equal(a.registration_country,'Brasil');
  assert.equal((await api('accounts/1',{registration_country:'Portugal'},'PATCH')).account.registration_country,'Portugal');
  const account = async () => (await api('accounts/1')).account;
  const start = Date.UTC(2026,11,16);
  async function change(action, delta = 0, values = {}) {
    await operations(env,'/api/ops/tiktok',{id:a.id,version:(await account()).tt_version,action,...values},'test',null,start+delta);
  }
  await assert.rejects(change('connect'),/ID do anunciante/);
  await assert.rejects(change('start'),/acesso/);
  const basics={identity:true,review:'approved',billing:true};
  await change('verify',0,basics);
  await change('start');
  await assert.rejects(change('deliver',duration-1));
  await change('verify',duration,{...basics,billing:false});
  assert.equal((await account()).status,'aquecendo');
  await change('verify',duration+1,basics);
  assert.equal((await account()).status,'pronta');
  await change('deliver',duration+2);
  assert.equal((await account()).status,'anunciando');
  await change('return',duration+3);
  assert.equal((await account()).status,'pronta');
  assert.equal(sql.prepare('SELECT count(*) n FROM offers').get().n,0);
  assert.equal(sql.prepare('SELECT count(*) n FROM warmup_plans').get().n,0);
  const panel = createOperations({S:{ accounts:[await account()] },esc:String,fmtDT:String});
  const html = panel.drawer(await account(),'','',start+duration+4) + panel.preparations();
  assert.match(html,/Marcar como entregue/);
  assert.match(html,/Portugal/);
  assert.doesNotMatch(html,/EUA|Estados Unidos|campanha|conversão|orçamento|veiculação|cota/i);
});

test('scheduled preparation monitoring ignores old offers and retains account alerts', async t => {
  const {sql,api,env} = fixture();
  t.after(() => sql.close());
  await api('accounts',{ name:'Perfil',platform:'tiktok',handle:'@teste' });
  sql.exec("INSERT INTO offers (name,details,version) VALUES('Legacy','{}','1')");
  sql.exec("UPDATE accounts SET status='bloqueada', tt_data=json_set(tt_data,'$.review','restricted')");
  await monitorOperations(env,Date.now(),{includeCampaigns:false});
  const events=sql.prepare('SELECT * FROM ops_events').all();
  assert.equal(events.length,1);
  assert.equal(events[0].subject,'tiktok');
  assert.match(sql.prepare('SELECT message FROM alert_log').get().message,/Preparação/);
});

test('account dashboard and country filter render both platforms without an offer screen',async t=>{
  const {sql,api}=fixture();
  t.after(()=>sql.close());
  await api('accounts',{name:'Perfil México',platform:'tiktok',handle:'@mex',registration_country:'México'});
  await api('accounts',{name:'Perfil Brasil',registration_country:'Brasil',status:'pronta'});
  await api('accounts',{name:'Perfil reserva',platform:'tiktok'});
  const handlers={};
  const root={contains:()=>true,querySelector:()=>null};
  globalThis.document={getElementById:()=>root,addEventListener:(k,v)=>{handlers[k]=v;}};
  t.after(()=>{delete globalThis.document;});
  t.mock.method(globalThis,'setInterval',()=>0);
  t.mock.method(globalThis,'setTimeout',()=>0);
  t.mock.method(globalThis,'fetch',async (path,opts)=>Response.json(
    await api(path.slice(5),opts.body && JSON.parse(opts.body),opts.method)));
  await import('../public/app.js');
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(root.innerHTML,/Perfil México/);
  assert.match(root.innerHTML,/TikTok · @mex/);
  assert.match(root.innerHTML,/TikTok · Sem usuário/);
  assert.doesNotMatch(root.innerHTML,/@null|@undefined/);
  assert.match(root.innerHTML,/Perfil Brasil/);
  assert.match(root.innerHTML,/Pronta para entrega/);
  assert.doesNotMatch(root.innerHTML,/Contingência|Nova oferta|Estados Unidos/);
  handlers.change({target:{dataset:{model:'fCountry'},value:'brasil'}});
  assert.match(root.innerHTML,/Perfil Brasil/);
  assert.doesNotMatch(root.innerHTML,/Perfil México/);
  const click = dataset=>handlers.click({target:{closest:()=>({dataset})},preventDefault(){}});
  click({act:'platform',platform:'tiktok'});
  assert.match(root.innerHTML,/Perfil México/);
  assert.doesNotMatch(root.innerHTML,/Perfil Brasil/);
  click({act:'new'});
  assert.match(root.innerHTML,/Usuário TikTok \(opcional\)/);
  assert.doesNotMatch(root.innerHTML,/Usuário TikTok \*/);
  assert.doesNotMatch(root.innerHTML,/EUA|Estados Unidos|campanha|conversão|orçamento/);
  handlers.input({target:{dataset:{f:'name'},value:'Somente o nome'}});
  handlers.submit({target:{id:'acc-form'},preventDefault(){}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(root.innerHTML,/Adicionar usuário/);
  assert.match(root.innerHTML,/Criar perfil no Dolphin/);
  assert.equal(JSON.parse((await api('accounts/4')).account.tt_data).handle,null);
});

test('Facebook and TikTok share the operation form and proxy shortcut on existing profiles',async t=>{
  const {sql,api}=fixture();
  t.after(()=>sql.close());
  for(const platform of ['facebook','tiktok']) await api('accounts',{name:platform,platform});
  sql.exec("UPDATE accounts SET dolphin_profile_id='1234' WHERE id=2");
  const handlers={},toast={},root={contains:()=>true};
  let focused;
  root.querySelector=selector=>({focus(){focused=selector;}});
  globalThis.document={getElementById:id=>id==='toast'?toast:root,addEventListener:(k,v)=>{handlers[k]=v;}};
  t.after(()=>{delete globalThis.document;});
  t.mock.method(globalThis,'setInterval',()=>0);
  t.mock.method(globalThis,'setTimeout',()=>0);
  const patches=[];
  t.mock.method(globalThis,'fetch',async(path,opts)=>{
    if (path.startsWith('/api/')) return Response.json(await api(path.slice(5),opts.body && JSON.parse(opts.body),opts.method));
    if(opts.method==='PATCH') patches.push({url:path,body:JSON.parse(opts.body)});
    return Response.json({success:true,data:[]});
  });
  await api('integrations/dolphin',{token:'test-only-token'});
  await import('../public/app.js?proxy-form');
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  await tick();
  const click=dataset=>handlers.click({target:{closest:()=>({dataset})},preventDefault(){}});
  const checkFields=()=>{
    const form=root.innerHTML.split('id="acc-form"')[1].split('</form>')[0];
    for(const field of ['phone','owner','twofa','mail_address','mail_pass','mail_provider','supplier_url','price','proxy','notes']){
      assert.equal(form.split('data-f="'+field+'"').length,2,field);
    }
    assert.match(form,/Operação[\s\S]*data-f="proxy"[^>]+type="password"/);
    return form;
  };
  for(const platform of ['facebook','tiktok']){
    click({act:'platform',platform});
    click({act:'new'});
    const form=checkFields();
    if(platform==='tiktok') {
      assert.doesNotMatch(form,/data-f="fb_pass"|data-f="bm"/);
      assert.match(form,/data-f="tt_ads_login"/);
      assert.match(form,/data-f="tt_ads_pass"[^>]+type="password"/);
    } else {
      assert.match(form,/data-f="fb_pass"/);
      assert.doesNotMatch(form,/data-f="tt_ads_/);
    }
    click({act:'modal-close'});
    click({act:'open',id:platform==='facebook'?'1':'2'});
    await tick();
    assert.match(root.innerHTML,/Adicionar proxy/);
    click({act:'edit',focus:'proxy'});
    assert.equal(focused,'[data-k="f-proxy"]');
    const edit=checkFields();
    if(platform==='tiktok') assert.match(edit,/data-f="tt_ads_login"[\s\S]+data-f="tt_ads_pass"[^>]+type="password"/);
    if(platform==='facebook') click({act:'modal-close'});
  }
  const save=async expected=>{
    const shown=new Promise(resolve=>Object.defineProperty(toast,'textContent',{configurable:true,set:resolve}));
    handlers.submit({target:{id:'acc-form'},preventDefault(){}});
    assert.equal(await shown,expected);
  };
  handlers.input({target:{dataset:{f:'proxy'},value:'test.invalid:8080:alice:secret-for-test'}});
  await save('Proxy salvo no Dolphin');
  assert.match(root.innerHTML,/Alterar proxy/);
  assert.equal(patches.length,1);
  assert.match(patches[0].url,/\/browser_profiles\/1234$/);
  assert.deepEqual(Object.keys(patches[0].body),['proxy']);
  assert.equal(patches[0].body.proxy.host,'test.invalid');
  click({act:'edit',focus:'proxy'});
  assert.doesNotMatch(root.innerHTML,/secret-for-test|test.invalid:8080/);
  assert.match(root.innerHTML,/Remover proxy/);
  handlers.change({target:{type:'checkbox',dataset:{f:'clear_proxy'},checked:true}});
  await save('Proxy removido no Dolphin');
  assert.deepEqual(patches[1].body,{proxy:null});
  assert.match(root.innerHTML,/Adicionar proxy/);
});
