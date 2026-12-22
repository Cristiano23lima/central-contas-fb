import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers/operations-db.js';
import { createOperations } from '../public/operations.js';
import { monitorOperations } from '../src/operations.js';
import worker from '../src/index.js';

const profile = {platform:'tiktok',name:'Loja'};
const statusPath = '/browser_profiles/statuses';

async function setup(t) {
  const {api,sql,env} = fixture();
  t.after(()=>sql.close());
  const remote = new Map();
  const statuses = [{id:100,name:'Em configuração',color:'orange'}];
  const ads = {facebook:1,tiktok:'STATUS_ENABLE'};
  const calls = [];
  const fail = {};
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    if (typeof url === 'string' && url.startsWith('/api/')) {
      return worker.fetch(new Request('http://localhost'+url,init),env);
    }
    const {pathname:path,searchParams,hostname} = new URL(url);
    if (hostname === 'graph.facebook.com') return Response.json(path.endsWith('/me')
      ? {id:'1',name:'Teste'} : {data:[{id:'act_1',name:'Teste',account_status:ads.facebook}]});
    if (hostname === 'business-api.tiktok.com') return Response.json({code:0,data:{
      list:JSON.parse(searchParams.get('advertiser_ids')).map(advertiser_id=>({advertiser_id,status:ads.tiktok}))
    }});
    const body = init.body && JSON.parse(init.body);
    const method = init.method;
    calls.push({path,method,body});
    if (fail[method]) return Response.json({success:false,message:'Indisponível'},{status:503});
    if (path === '/browser_profiles/list-cursor') return Response.json({data:[]});
    if (path === statusPath && method === 'GET') {
      const page = Number(searchParams.get('page'));
      return Response.json({current_page:page,last_page:Math.ceil(statuses.length/50),
        data:statuses.slice((page-1)*50,page*50)});
    }
    if (path === statusPath && method === 'POST') {
      if (fail.denied) return Response.json({message:'forbidden'},{status:403});
      const data = {id:100+statuses.length,...body};
      statuses.push(data);
      if (fail.race) return Response.json({message:'duplicate'},{status:409});
      return Response.json({data});
    }
    if (path === statusPath+'/bulk' && method === 'PUT') {
      if (fail.unconfirmed || !statuses.some(s=>Number(s.id)===body.status.id)) return Response.json({success:false});
      for (const id of body.ids) remote.get(String(id)).statusId = body.status.id;
      return Response.json({success:true});
    }
    if (path.startsWith('/fingerprints/')) return Response.json({data:{value:'test'}});
    if (method === 'POST' && path === '/browser_profiles') {
      const id = 1000 + remote.size;
      remote.set(String(id),body);
      return Response.json({browserProfileId:id});
    }
    const row = remote.get(path.split('/').at(-1));
    if (!row) return Response.json({success:false},{status:404});
    if (method === 'GET') return Response.json({data:row});
    if (method === 'PATCH') {
      Object.assign(row,body);
      return Response.json({success:true});
    }
    throw new Error('Pedido inesperado');
  });
  await api('integrations/dolphin',{token:'test-only-token'});
  calls.length=0;
  const read = async id => (await api('accounts/'+id)).account;
  const change = async (id,action,fields={}) =>
    api('ops/tiktok',{id,action,version:(await read(id)).tt_version,...fields});
  return {api,sql,env,read,change,remote,calls,fail,statuses,ads};
}

test('Facebook cria os seis status nativos sob demanda e uma mudança só envia os IDs',async t=>{
  const {api,remote,calls,statuses}=await setup(t);
  statuses.length=0;
  const {account:a}=await api('accounts',{name:'Loja',owner:'Equipe',bm:'Empresa'});
  const row=remote.get(a.dolphin_profile_id);
  assert.equal(row.statusId,100);
  assert.deepEqual(statuses,[{id:100,name:'Em configuração',color:'orange'}]);
  assert.deepEqual(row.tags,['FB-001','Loja','Empresa','Equipe']);
  row.tags.push('Manual','config');
  row.cloudSync=false;
  row.proxy={id:912};
  row.args=['--manual'];
  row.name='Nome manual';
  const before=structuredClone(row);
  for (const [to,name,color] of [
    ['aquecendo','Aquecendo','purple'],['pronta_bm','Pronta para criar BM','green'],['pronta','Pronta para entrega','green'],
    ['anunciando','Entregue / em uso','blue'],['bloqueada','Bloqueada','red'],['inativa','Inativa','orange']
  ]) {
    calls.length=0;
    const id=100+statuses.length;
    assert.deepEqual(await api('accounts/1/status',{to}),{changed:1});
    assert.deepEqual(calls,[
      {method:'GET',path:statusPath,body:undefined},
      {method:'POST',path:statusPath,body:{name,color}},
      {method:'PUT',path:statusPath+'/bulk',body:{ids:[1000],status:{id}}}
    ]);
    assert.deepEqual(row,{...before,statusId:id});
  }
  assert.equal(statuses.length,7);
  await api('accounts/1',{name:'Outro nome'},'PATCH');
  assert.ok(!row.tags.includes('inativa'));
  assert.equal(row.statusId,106);
});

test('reutiliza o status na próxima página e sincroniza o perfil antigo sem criar histórico',async t=>{
  const {api,remote,calls,statuses}=await setup(t);
  const {account:a}=await api('accounts',{name:'Teste'});
  const row=remote.get(a.dolphin_profile_id);
  delete row.statusId;
  row.tags.push('Manual');
  statuses[0].deleted=1;
  for (let i=1;i<50;i++) statuses.push({id:100+i,name:'Em configuração '+i});
  statuses.push({id:'150',name:' EM  CONFIGURACAO ',color:'blue'});
  const before=await api('accounts/1');
  calls.length=0;
  await api('accounts/1/dolphin/status',{status:'inativa',dolphin_profile_id:'666'});
  assert.deepEqual(calls.map(c=>c.method),['GET','GET','PUT']);
  assert.equal(row.statusId,150);
  assert.equal(row.tags.at(-1),'Manual');
  assert.deepEqual(await api('accounts/1'),before);
});

test('alteração em massa só sincroniza perfis vinculados que mudaram, em uma requisição',async t=>{
  const {api,calls,remote,read}=await setup(t);
  await api('accounts',{name:'Um'});
  await api('accounts',{name:'Dois'});
  await api('accounts',{name:'Três',status:'pronta'});
  await api('integrations/dolphin/settings',{auto_create:false});
  await api('accounts',{name:'Quatro'});
  calls.length=0;
  const change=()=>api('accounts/bulk-status',{ids:[1,2,1,3,4,404],to:'pronta'});
  assert.deepEqual(await change(),{changed:3});
  assert.deepEqual(calls.map(c=>c.method),['GET','PUT']);
  assert.deepEqual(calls.at(-1).body,{ids:[1000,1001],status:{id:101}});
  assert.equal(remote.get('1001').statusId,101);
  assert.equal((await read(4)).status,'pronta');
  assert.deepEqual(await change(),{changed:0});
  await assert.rejects(api('accounts/4/dolphin/status',{}),{status:409});
  assert.equal(calls.length,2);
});

test('falha de permissão preserva o vínculo e permite reenviar o status sem duplicar o perfil',async t=>{
  const {api,read,fail,remote,calls,statuses}=await setup(t);
  t.mock.method(console,'error',()=>{});
  fail.denied=true;
  const created=await api('accounts',{name:'Teste',status:'pronta'});
  assert.match(created.dolphin_error,/Pronta para entrega.*permissões/);
  assert.equal(created.account.dolphin_profile_id,'1000');
  const row=remote.get('1000');
  assert.equal(row.statusId,undefined);
  assert.deepEqual(row.tags,['FB-001','Teste']);
  calls.length=0;
  fail.GET=true;
  const result=await api('accounts/1/status',{to:'bloqueada'});
  assert.match(result.dolphin_error,/Bloqueada.*Sincronizar status/);
  assert.equal((await read(1)).status,'bloqueada');
  assert.deepEqual(calls.map(c=>c.method),['GET']);
  fail.GET=fail.denied=false;
  fail.unconfirmed=fail.race=true;
  await assert.rejects(api('accounts/1/dolphin/status',{}),{status:502});
  assert.equal(statuses.length,2);
  assert.equal(row.statusId,undefined);
  fail.unconfirmed=false;
  await api('accounts/1/dolphin/status',{});
  assert.equal(row.statusId,101);
  assert.equal(remote.size,1);
  assert.equal((await api('accounts/1')).history.length,2);
  await api('integrations/dolphin/remove',{});
  assert.match((await api('accounts/1/status',{to:'inativa'})).dolphin_error,/token/);
});

test('TikTok sincroniza mudanças manuais e agrupa as automáticas sem mudar a identificação',async t=>{
  const {api,env,remote,calls,change,ads}=await setup(t);
  for (const id of [1,2]) {
    await api('accounts',{...profile,advertiser:String(id)});
    await change(id,'connect',{token:'test-only-token'});
    await change(id,'verify',{identity:true,billing:true});
    await change(id,'start');
  }
  const first=remote.get('1000');
  assert.equal(first.statusId,101);
  first.tags.push('Equipe');
  const before=structuredClone(first);
  ads.tiktok='STATUS_DISABLE';
  calls.length=0;
  await monitorOperations(env,Date.now()+600000);
  assert.deepEqual(calls.map(c=>c.method),['GET','POST','PUT']);
  assert.deepEqual(calls.at(-1).body.ids.sort(),[1000,1001]);
  assert.deepEqual(first,{...before,statusId:102});
  assert.equal(remote.get('1001').statusId,102);
});

test('bloqueio automático da Meta também muda o status nativo',async t=>{
  const {api,remote,calls,ads}=await setup(t);
  await api('accounts',{name:'Teste',status:'anunciando'});
  await api('integrations/meta',{label:'Exemplo',token:'demo-connection-teste'});
  await api('ad-accounts/act_1/link',{account_id:1});
  calls.length=0;
  ads.facebook=2;
  const {summary}=await api('integrations/sync',{});
  assert.equal(summary.blocked,1);
  assert.deepEqual(calls.map(c=>c.method),['GET','POST','PUT']);
  assert.deepEqual(calls[1].body,{name:'Bloqueada',color:'red'});
  assert.equal(remote.get('1000').statusId,102);
});

test('painel avisa sobre falha no Dolphin e o botão reenvia o status salvo na Central',async t=>{
  const {api,remote,fail,calls}=await setup(t);
  await api('accounts',{name:'Loja'});
  await api('accounts',profile);
  const handlers={},toast={},root={contains:()=>true,querySelector:()=>null};
  globalThis.document={getElementById:id=>id==='toast'?toast:root,addEventListener:(k,v)=>{handlers[k]=v;}};
  t.after(()=>{delete globalThis.document;});
  t.mock.method(globalThis,'setInterval',()=>0);
  t.mock.method(globalThis,'setTimeout',()=>0);
  t.mock.method(console,'error',()=>{});
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  const click=dataset=>handlers.click({target:{closest:()=>({dataset})},preventDefault(){}});
  const act=async dataset=>{
    const message=new Promise(resolve=>Object.defineProperty(toast,'textContent',{configurable:true,set:resolve}));
    click(dataset);
    const text=await message;
    await tick();
    return text;
  };
  await import('../public/app.js?status-dolphin');
  await tick();
  click({act:'open',id:'1'});
  await tick();
  assert.match(root.innerHTML,/data-act="dolphin-status" data-id="1"/);
  fail.PUT=true;
  assert.match(await act({act:'move',to:'pronta'}),/Salvo na Central.*pendente no Dolphin/);
  assert.match(root.innerHTML,/role="alert".*Pronta para entrega.*pendente no Dolphin/);
  assert.equal(remote.get('1000').statusId,100);
  fail.PUT=false;
  calls.length=0;
  assert.match(await act({act:'dolphin-status',id:'1'}),/Status sincronizado no Dolphin/);
  assert.doesNotMatch(root.innerHTML,/pendente no Dolphin/);
  assert.equal(remote.get('1000').statusId,101);
  assert.deepEqual(calls.map(c=>c.method),['GET','PUT']);
  assert.equal((await api('accounts/1')).history.length,2);
  click({act:'open',id:'2'});
  await tick();
  assert.match(root.innerHTML,/data-act="dolphin-status" data-id="2"/);
});

test('TikTok Ads credentials stay in the Central and are independent of the mailbox and public handle',async t=>{
  const {api,sql,remote,calls,read}=await setup(t);
  const login='ads@example.invalid', password=' Demo <&"789> ';
  const {account:a}=await api('accounts',{...profile,tt_ads_login:' '+login+' ',tt_ads_pass:password,
    mail_address:'mail@example.invalid',mail_pass:'separate-mail'});
  const getSecret=(field,action='reveal')=>api('accounts/1/secret',{field,action});
  const patch=fields=>api('accounts/1',fields,'PATCH');
  assert.equal(a.tt_ads_login,login);
  assert.equal(a.has_tt_ads_pass,1);
  assert.equal(a.has_mail_pass,1);
  assert.equal(a.mail_address,'mail@example.invalid');
  assert.equal(JSON.parse(a.tt_data).handle,null);
  assert.match(remote.get(a.dolphin_profile_id).name,/Sem usuário/);
  assert.doesNotMatch(JSON.stringify(calls),/ads@example|Demo|separate-mail/);
  const stored=sql.prepare('SELECT tt_ads_pass_enc FROM accounts WHERE id=1').get().tt_ads_pass_enc;
  assert.match(stored,/^v1:/);
  for (const data of [a,await api('accounts'),await api('accounts/1')]) {
    assert.doesNotMatch(JSON.stringify(data),/Demo|separate-mail|tt_ads_pass_enc/);
  }
  calls.length=0;
  await patch({tt_ads_login:'+5511999999999',tt_ads_pass:''});
  assert.equal((await getSecret('tt_ads_pass')).value,password);
  assert.equal((await getSecret('mail_pass')).value,'separate-mail');
  await patch({tt_ads_pass:'updated-test'});
  assert.equal((await getSecret('tt_ads_pass','copy')).value,'updated-test');
  assert.equal((await read(1)).tt_version,a.tt_version);
  const audit=await api('audit');
  assert.deepEqual(audit.events.filter(e=>e.field==='tt_ads_pass').map(e=>e.action).sort(),['copy','reveal']);
  assert.doesNotMatch(JSON.stringify(audit),/updated-test|separate-mail|Demo/);
  assert.equal((await api('accounts/1')).access.filter(e=>e.field==='tt_ads_pass').length,2);
  await assert.rejects(patch({tt_ads_pass:'abc',clear_tt_ads_pass:true}),{status:400});
  await patch({clear_tt_ads_pass:true});
  assert.equal((await read(1)).has_tt_ads_pass,0);
  assert.equal((await read(1)).tt_ads_login,'+5511999999999');
  await assert.rejects(getSecret('tt_ads_pass'),{status:404});
  assert.equal(calls.length,0);
});

test('Ads fields are optional and only accepted on TikTok, with typed secrets and explicit actions',async t=>{
  const {api}=await setup(t);
  await assert.rejects(api('accounts',{name:'FB',tt_ads_pass:'test'}),{status:400});
  await api('accounts',{name:'FB',fb_pass:'facebook-only'});
  await assert.rejects(api('accounts/1',{tt_ads_login:'test'},'PATCH'),{status:400});
  await assert.rejects(api('accounts/1/secret',{field:'tt_ads_pass',action:'copy'}),{status:404});
  const {account:a}=await api('accounts',profile);
  assert.equal(a.has_tt_ads_pass,0);
  assert.equal(a.tt_ads_login,null);
  for (const body of [{tt_ads_login:'a'.repeat(255)},{tt_ads_pass:123},{tt_ads_pass:'a'.repeat(501)}])
    await assert.rejects(api('accounts/2',body,'PATCH'),{status:400});
  for (const field of ['tt_ads_login','tt_ads_pass_enc','toString',['tt_ads_pass']])
    await assert.rejects(api('accounts/2/secret',{field,action:'copy'}),{status:400});
  await assert.rejects(api('accounts/2/secret',{field:'tt_ads_pass',action:'other'}),{status:400});
});

test('TikTok accepts common optional fields and keeps mailbox and proxy secrets out of reads',async t=>{
  const {api,sql,remote}=await setup(t);
  const raw='proxy.example.invalid:3128:test:dummy-pass';
  const fields={phone:'12345',mail_provider:'Outlook',mail_address:'mail@example.invalid',mail_pass:'test-mail-secret',
    twofa:true,supplier_url:'https://shop.example.invalid/item',price_cents:4567,proxy:raw};
  const {account:a}=await api('accounts',{...profile,...fields});
  assert.equal(JSON.parse(a.tt_data).handle,null);
  assert.equal(a.phone,'12345');
  assert.equal(a.twofa,1);
  assert.equal(a.supplier,'shop.example.invalid');
  assert.equal(a.price_cents,4567);
  assert.equal(a.mail_provider,'Outlook');
  assert.equal(a.mail_address,fields.mail_address);
  assert.equal(a.has_mail_pass,1);
  assert.equal(a.has_fb_pass,0);
  assert.equal(a.proxy,'Configurado');
  const row=sql.prepare('SELECT * FROM accounts WHERE id=1').get();
  assert.equal(row.proxy,null);
  assert.match(row.proxy_enc,/^v1:/);
  assert.match(row.mail_pass_enc,/^v1:/);
  for (const value of [row,await api('accounts'),await api('accounts/1')])
    assert.doesNotMatch(JSON.stringify(value),/dummy-pass|test-mail-secret|proxy.example.invalid/);
  const browser=remote.get(a.dolphin_profile_id);
  assert.deepEqual(browser.proxy,{type:'http',host:'proxy.example.invalid',port:3128,login:'test',password:'dummy-pass'});
  assert.doesNotMatch(JSON.stringify(browser),/test-mail-secret|mail@example.invalid/);
  const {account:updated}=await api('accounts/1',{phone:'5678',mail_pass:'',twofa:false,price_cents:1200},'PATCH');
  assert.equal(updated.phone,'5678');
  assert.equal(updated.twofa,0);
  assert.equal(updated.price_cents,1200);
  assert.equal(updated.has_mail_pass,1);
  assert.equal(updated.tt_version,a.tt_version);
});

for (const platform of ['tiktok','facebook']) {
  test(platform+' changes only the proxy on a linked profile and keeps it on unrelated edits',async t=>{
    const {api,sql,remote,calls,change}=await setup(t);
    const {account:a}=await api('accounts',{name:'Loja',platform});
    const browser=remote.get(a.dolphin_profile_id);
    browser.tags.push('Manual');
    const original=structuredClone(browser);
    const patch=fields=>api('accounts/1',fields,'PATCH');
    for (const proxy of ['host:0','host:65536','http://host:789broken','host:80:incomplete','Configurado']) {
      await assert.rejects(patch({proxy}),{status:400});
    }
    calls.length=0;
    const {account:updated}=await patch({proxy:'https://example.invalid:443:user:pass'});
    assert.equal(updated.proxy,'Configurado');
    assert.equal(calls.length,1);
    assert.deepEqual(Object.keys(calls[0].body),['proxy']);
    const proxy={type:'https',host:'example.invalid',port:443,name:'example.invalid:443',login:'user',password:'pass'};
    assert.deepEqual(browser,{...original,proxy});
    const get=()=>sql.prepare('SELECT proxy_enc FROM accounts WHERE id=1').get().proxy_enc;
    const first=get();
    calls.length=0;
    await patch({notes:'Observação',proxy:''});
    assert.equal(get(),first);
    assert.equal(calls.length,0);
    if(platform==='tiktok') await change(1,'link-handle',{handle:'@teste'});
    await api('accounts/1/dolphin/sync',{});
    assert.deepEqual(browser.proxy,proxy);
    assert.ok(calls.every(c=>!c.body || !('proxy' in c.body)));
    await patch({name:'Novo nome',proxy:'new.example.invalid:8080'});
    assert.equal(browser.proxy.port,8080);
    assert.match(browser.name,/Novo nome/);
    await assert.rejects(patch({clear_proxy:true,proxy:'test.invalid:443'}),{status:400});
    const {account:cleared}=await patch({clear_proxy:true});
    assert.equal(cleared.proxy,null);
    assert.equal(get(),null);
    assert.deepEqual(calls.at(-1).body,{proxy:null});
    assert.equal(browser.proxy,null);
    assert.equal(remote.size,1);
  });
}

test('several blank handles create separate Dolphin profiles, a supplied handle stays unique',async t=>{
  const {api,remote,change,read,calls}=await setup(t);
  for (const handle of [undefined,'  ',null]) {
    const {account:a}=await api('accounts',{...profile,handle});
    assert.equal(JSON.parse(a.tt_data).handle,null);
    const row=remote.get(a.dolphin_profile_id);
    assert.equal(row.name,a.code+' · TikTok · Sem usuário · Loja');
    assert.equal(row.mainWebsite,'tiktok');
    assert.deepEqual(row.tags,['TikTok','Sem usuário']);
    assert.equal(a.status,'config');
  }
  const {account:a}=await api('accounts',{...profile,handle:'  @Minha.loja  '});
  const row=remote.get(a.dolphin_profile_id);
  assert.equal(JSON.parse(a.tt_data).handle,'Minha.loja');
  assert.match(row.name,/TikTok · Com usuário/);
  assert.deepEqual(row.tags,['TikTok','Com usuário']);
  assert.ok(!JSON.stringify(row).includes('Minha.loja'));
  const requests=calls.length;
  await assert.rejects(api('accounts',{...profile,handle:'minha.LOJA'}),{status:409});
  await assert.rejects(change(1,'link-handle',{handle:'@minha.loja'}),{status:409,message:/usuário TikTok/});
  assert.equal(JSON.parse((await read(1)).tt_data).handle,null);
  for (const handle of ['@','@@loja','a b','https://tiktok.com/@loja'])
    await assert.rejects(api('accounts',{...profile,handle}),{status:400});
  assert.equal(remote.size,4);
  assert.equal(calls.length,requests);
});

test('linking or clearing the username updates the same profile, preserves custom tags and leaves FB isolated',async t=>{
  const {api,sql,remote,read,change,calls}=await setup(t);
  const {account:a}=await api('accounts',{...profile,center:'Equipe',advertiser:'12345'});
  const row=remote.get(a.dolphin_profile_id);
  row.tags.push('Equipe 1',{name:'Lojas'});
  const panel=createOperations({S:{accounts:[a]},esc:String,fmtDT:String});
  const ui=panel.drawer(a,'','',Date.now());
  assert.match(ui,/Adicionar usuário/);
  assert.match(ui,/Sem usuário/);
  assert.match(ui,/Perfil 1000/);
  assert.doesNotMatch(ui,/Criar perfil no Dolphin|@null/);
  await assert.rejects(change(1,'link-handle',{handle:' '}),{status:400});
  await change(1,'link-handle',{handle:'@loja'});
  const updated=await read(1);
  assert.equal(updated.dolphin_profile_id,a.dolphin_profile_id);
  assert.deepEqual(JSON.parse(updated.tt_data),{...JSON.parse(a.tt_data),handle:'loja'});
  assert.deepEqual(row.tags,['TikTok','Com usuário','Equipe 1','Lojas']);
  assert.equal(row.name,'TT-001 · TikTok · Com usuário · Loja');
  assert.deepEqual(Object.keys(calls.at(-1).body).sort(),['mainWebsite','name','tags']);
  assert.match(panel.drawer(updated,'','',Date.now()),/@loja/);
  await assert.rejects(change(1,'link-handle',{handle:'outro'}),{status:409});
  await assert.rejects(change(1,'configure',{handle:'',version:a.tt_version}),{status:409});
  assert.match(row.name,/Com usuário/);
  await change(1,'configure',{handle:''});
  assert.deepEqual(row.tags,['TikTok','Sem usuário','Equipe 1','Lojas']);
  await api('accounts/1',{name:'Outro nome'},'PATCH');
  assert.equal(row.name,'TT-001 · TikTok · Sem usuário · Outro nome');
  assert.equal(remote.size,1);
  assert.equal((await api('warmup/plans',{account_id:1})).created.length,0);
  assert.equal(sql.prepare('SELECT count(*) n FROM warmup_plans').get().n,0);
  const {account:fb}=await api('accounts',{name:'Outro perfil'});
  assert.equal(remote.get(fb.dolphin_profile_id).name,'FB-002 · Outro perfil');
  assert.ok(!remote.get(fb.dolphin_profile_id).tags.includes('TikTok'));
  assert.equal(remote.get(fb.dolphin_profile_id).mainWebsite,'facebook');
});

test('Facebook uses its own icon and can mark an existing Dolphin profile without touching other fields',async t=>{
  const {api,remote,calls,read}=await setup(t);
  const {account:a}=await api('accounts',{name:'Loja'});
  assert.equal(a.code,'FB-001');
  const row=remote.get(a.dolphin_profile_id);
  assert.equal(row.mainWebsite,'facebook');
  delete row.mainWebsite;
  row.tags.push('Manual');
  row.cloudSync=false;
  row.name='Nome manual no Dolphin';
  const before=structuredClone(row);
  calls.length=0;
  await api('accounts/1/dolphin/sync',{platform:'tiktok',dolphin_profile_id:'9999'});
  assert.deepEqual(calls,[{path:'/browser_profiles/'+a.dolphin_profile_id,method:'PATCH',body:{mainWebsite:'facebook'}}]);
  assert.deepEqual(row,{...before,mainWebsite:'facebook'});
  assert.equal((await read(1)).dolphin_profile_id,a.dolphin_profile_id);
  assert.equal(remote.size,1);
  delete row.mainWebsite;
  await api('accounts/1',{name:'Loja nova'},'PATCH');
  assert.equal(row.mainWebsite,'facebook');
  assert.equal(row.name,'FB-001 · Loja nova');
  await api('integrations/dolphin/remove',{});
  await assert.rejects(api('accounts/1/dolphin/sync',{}),/Conecte o Dolphin/);
  await api('accounts',{name:'Sem vínculo'});
  await assert.rejects(api('accounts/2/dolphin/sync',{}),{status:409});
});

test('disabled automatic creation and pre-existing manual references do not create duplicates',async t=>{
  const {api,remote,calls}=await setup(t);
  const {account:manual}=await api('accounts',{...profile,browser_profile:'Perfil externo'});
  assert.equal(manual.dolphin_profile_id,null);
  await assert.rejects(api('accounts/1/dolphin',{}),{status:409});
  await api('integrations/dolphin/settings',{auto_create:false});
  const {account:a}=await api('accounts',profile);
  assert.equal(a.dolphin_profile_id,null);
  assert.equal(calls.length,0);
  const {dolphin_profile_id:id}=await api('accounts/2/dolphin',{});
  assert.match(remote.get(String(id)).name,/TikTok · Sem usuário/);
  await assert.rejects(api('accounts/2/dolphin',{}),{status:409});
  assert.equal(remote.size,1);
});

test('Dolphin errors are visible and retriable without losing the local handle or duplicating profiles',async t=>{
  const {api,remote,change,read,fail}=await setup(t);
  const errors=t.mock.method(console,'error',()=>{});
  fail.POST=true;
  const initial=await api('accounts',profile);
  assert.equal(errors.mock.calls[0].arguments[0],'dolphin:create');
  assert.ok(initial.dolphin_error);
  assert.equal(initial.account.dolphin_profile_id,null);
  fail.POST=false;
  await api('accounts/1/dolphin',{});
  fail.PATCH=true;
  const result=await change(1,'link-handle',{handle:'@loja'});
  assert.match(result.dolphin_error,/Sincronizar identificação/);
  assert.equal(JSON.parse((await read(1)).tt_data).handle,'loja');
  assert.match(remote.get('1000').name,/Sem usuário/);
  fail.PATCH=false;
  await api('accounts/1/dolphin/sync',{});
  assert.match(remote.get('1000').name,/Com usuário/);
  assert.equal(remote.size,1);
});
