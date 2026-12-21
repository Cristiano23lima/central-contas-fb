import { networks, problems, coverage, budget, localDay, due, checks, health, canStart, reviews, ready } from '../public/coverage.js';
import { encryptSecret, decryptSecret } from './crypto.js';
import { describeAd, deliver, loadSettings } from './monitor.js';
import { syncDolphinStatus, updateDolphinProfile } from './dolphin.js';

export class OpsError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
function ensure(condition, message, status) {
  if (!condition) throw new OpsError(message, status);
}
const conflict = 'Este registro mudou. Atualize a tela antes de continuar.';
function str(v, max = 120, required = false) {
  ensure(v == null || typeof v === 'string', 'Esperado um texto.');
  const s = (v || '').trim();
  ensure(s.length <= max && (!required || s.length), 'Verifique os campos obrigatórios e o tamanho do texto.');
  return s;
}
function id(v) {
  const n = Number(v);
  ensure(Number.isSafeInteger(n) && n > 0, 'Identificador inválido.');
  return n;
}
function money(value) {
  if (value == null || value === '') return null;
  ensure(/^\d{1,10}([.,]\d{1,2})?$/.test(String(value)), 'Informe valores positivos com até duas casas decimais.');
  return Math.round(Number(String(value).replace(',', '.')) * 100);
}
const all = async (db, sql, ...args) => (await db.prepare(sql).bind(...args).all()).results;

// Each mutation and its audit entry share a transaction. A stale writer cannot
// create history because the new version must exist in the same batch.
async function commit(db, write, table, version, actor, message, now, extra = []) {
  const scope = { accounts: ['tiktok','id','tt_version'], offers: ['offer','id','version'], incidents: ['offer','offer_id','version'] };
  const [subject,ref,key] = scope[table];
  const stmts = [write,...extra];
  if (message) stmts.push(db.prepare(`INSERT INTO ops_events(subject,ref,actor,message,at)
    SELECT ?,${ref},?,?,? FROM ${table} WHERE ${key}=?`).bind(subject,actor,message,now,version));
  const [result] = await db.batch(stmts);
  ensure(result.meta.changes, conflict, 409);
  return { saved: true, version };
}

function tikTokHandle(value) {
  const input = str(value,64);
  // JSON null mantém perfis sem usuário fora da comparação do índice único tt_identity.
  if (!input) return null;
  ensure(/^@?[a-z0-9._]+$/i.test(input), 'Informe o usuário TikTok sem a URL.');
  return input.replace(/^@/,'');
}
export function initialTikTok(b) {
  const handle = tikTokHandle(b.handle);
  const advertiser = str(b.advertiser, 30);
  ensure(!advertiser || /^\d+$/.test(advertiser), 'Informe o ID numérico do anunciante.');
  return JSON.stringify({ handle, advertiser, center: str(b.center,120),
    review:'unknown', paused:0 });
}

export async function readAdvertiser(token, advertiser) {
  const url = new URL('https://business-api.tiktok.com/open_api/v1.3/advertiser/info/');
  url.searchParams.set('advertiser_ids',JSON.stringify([advertiser]));
  url.searchParams.set('fields',JSON.stringify(['advertiser_id','status']));
  const res = await fetch(url,{ headers:{ 'Access-Token':token }, redirect:'error', signal:AbortSignal.timeout(10000) });
  const body = await res.json();
  const row = body.data?.list?.find(x => x.advertiser_id === advertiser);
  if (!res.ok || body.code !== 0 || typeof row?.status !== 'string') throw new Error('Consulta indisponível');
  const values = { STATUS_ENABLE:'approved', STATUS_DISABLE:'restricted', STATUS_LIMIT:'restricted',
    STATUS_AUDIT:'pending', STATUS_CONFIRM_FAIL:'restricted', STATUS_CONFIRM:'pending', STATUS_PENDING_CONFIRM:'pending' };
  return Object.hasOwn(values,row.status) ? values[row.status] : 'unknown';
}

async function updateTT(env, a, b, user, now, statusBatch) {
  ensure(a && a.platform === 'tiktok','Perfil TikTok não encontrado.',404);
  ensure(b.version === a.tt_version,conflict,409);
  const t = JSON.parse(a.tt_data);
  const hadHandle = !!t.handle;
  let status = a.status, token = a.tt_token_enc, msg;
  const running = t.start && status === 'aquecendo';
  switch (b.action) {
    case 'link-handle': {
      ensure(!t.handle,'O perfil já tem um usuário TikTok.',409);
      t.handle = tikTokHandle(b.handle);
      ensure(t.handle,'Informe o usuário TikTok.');
      msg = 'Usuário TikTok adicionado ao perfil';
      break;
    }
    case 'configure': {
      ensure(!t.start && status==='config' && !token && !t.negative,'Cancele o plano ativo e desconecte o token antes de alterar o vínculo.');
      const next = JSON.parse(initialTikTok({handle:t.handle,advertiser:t.advertiser,center:t.center,...b}));
      for (const key of Object.keys(t)) delete t[key];
      Object.assign(t,next);
      msg='Dados do perfil alterados. Reconfirme o acesso à conta.';
      break;
    }
    case 'finance': {
      ensure(Object.hasOwn(health,b.health) && ['USD','BRL'].includes(b.currency),'Confira saúde e moeda.');
      const f = {health:b.health,currency:b.currency,at:now,by:user};
      for (const key of ['limit','spent','threshold','credit','groups','used']) f[key]=money(b[key]);
      for (const key of ['groups','used']) if (f[key]!=null) {
        ensure(f[key]%100===0,'Informe a quantidade de grupos em números inteiros.');
        f[key] /= 100;
      }
      t.finance = f;
      msg='Conferência manual de limites · Saúde da conta · '+health[f.health];
      break;
    }
    case 'verify': {
      if (b.health != null && t.finance) {
        ensure(Object.hasOwn(health,b.health),'Confira a saúde da conta.');
        t.finance.health = b.health;
      }
      if (!t.connected) {
        ensure(Object.hasOwn(reviews,b.review),'Confira a situação do anunciante.');
        ensure(!t.negative || b.review !== 'approved','Reconecte a API para revalidar a restrição.');
        t.review = b.review;
      }
      for (const k of Object.keys(checks)) t[k] = b[k] === true;
      t.verified = now;
      t.by = user;
      t.note = str(b.note,300);
      msg = 'Conferência manual · ' + reviews[t.review] +
        ' · ' + Object.keys(checks).filter(k=>t[k]).length + '/' + Object.keys(checks).length + ' verificações' + (t.note ? ' · '+t.note : '');
      break;
    }
    case 'connect':
    case 'sync': {
      ensure(t.advertiser, 'Informe o ID do anunciante antes de conectar a API.');
      const connect = b.action === 'connect';
      ensure(connect || token,'Conecte um token de leitura.');
      let raw;
      try {
        raw = connect ? str(b.token,2000,true) : await decryptSecret(env,token,'tt_access_'+a.id);
        const result = await readAdvertiser(raw,t.advertiser);
        msg = connect || t.error || t.review !== result ? 'API TikTok · ' + reviews[result] : '';
        t.review = result;
        if (['restricted','suspended'].includes(result)) t.negative = true;
        if (result === 'approved') t.negative = false;
        t.connected = true;
        t.synced = now;
        t.error = false;
      } catch {
        ensure(!connect,'Não foi possível confirmar o acesso ao anunciante. Confira o ID e o token.',422);
        msg = !t.error ? 'API indisponível. Confira o Ads Manager.' : '';
        t.error = true;
      }
      t.attempt = now;
      if (connect) token = await encryptSecret(env,raw,'tt_access_'+a.id);
      break;
    }
    case 'disconnect':
      token = null;
      t.connected = false;
      t.error = false;
      t.review = 'unknown';
      msg = 'Token removido. Revalidar o anunciante.';
      break;
    case 'start':
      ensure(!t.start && status === 'config' && canStart(t),'Confira o acesso e a situação da conta antes de iniciar.');
      t.start = now;
      t.paused = 0;
      status = 'aquecendo';
      msg = 'Preparação iniciada · 72 horas';
      break;
    case 'pause':
      ensure(running && !t.pause,'Sem preparação em andamento.');
      t.pause = now;
      msg = 'Preparação pausada';
      break;
    case 'resume':
      ensure(running && t.pause,'O plano não está pausado.');
      t.paused += now - t.pause;
      t.pause = null;
      msg = 'Preparação retomada';
      break;
    case 'cancel':
      ensure(running,'Sem preparação ativa.');
      t.start = t.pause = null;
      status = 'config';
      msg = 'Preparação cancelada';
      break;
    case 'deliver':
    case 'live':
      ensure(status === 'pronta' && ready(t,now),'Confira os requisitos antes de entregar a conta.');
      status = 'anunciando';
      msg = 'Entrega da conta registrada pelo operador';
      break;
    case 'return':
    case 'stop':
      ensure(status === 'anunciando','Conta ainda não entregue.');
      status = 'pronta';
      msg = 'Conta devolvida ao estoque de prontas';
      break;
    default: throw new OpsError('Ação inválida.');
  }
  if (['suspended','restricted'].includes(t.review)) {
    status = 'bloqueada';
    t.start = t.pause = null;
  } else if (status === 'bloqueada') {
    if (t.review === 'approved' && !t.negative && !t.error) status = 'config';
  } else if (t.start && ready(t,now)) {
    if (status === 'aquecendo') status = 'pronta';
  } else if (['anunciando','pronta'].includes(status)) status = 'aquecendo';
  const v = crypto.randomUUID();
  const write = env.DB.prepare(`UPDATE accounts SET tt_data=?,tt_token_enc=?,tt_version=?,status=?,
    warm_start=?,last_check=?,updated_at=? WHERE id=? AND tt_version=? AND platform='tiktok'`)
    .bind(JSON.stringify(t),token,v,status,t.start||null, Math.max(t.verified||0,t.synced||0,a.last_check||0),now,a.id,b.version);
  const extra = [];
  if (status !== a.status) {
    msg = (msg || 'Reavaliação') + ' · ' + status;
    extra.push(env.DB.prepare(`INSERT INTO status_history(account_id,from_status,to_status,reason,actor,at)
      SELECT id,?,status,?,?,? FROM accounts WHERE id=? AND tt_version=?`).bind(a.status,msg,user,now,a.id,v));
  }
  const result = await commit(env.DB,write,'accounts',v,user,msg,now,extra);
  if (status !== a.status && a.dolphin_profile_id && !a.adspower_profile_id) {
    if (statusBatch) {
      if (!statusBatch.has(status)) statusBatch.set(status, []);
      statusBatch.get(status).push(a.dolphin_profile_id);
    } else {
      Object.assign(result, await syncDolphinStatus(env, status, [a.dolphin_profile_id]));
    }
  }
  if (hadHandle !== !!t.handle && a.dolphin_profile_id && !a.adspower_profile_id) {
    try {
      const fresh = await env.DB.prepare('SELECT * FROM accounts WHERE id=?').bind(a.id).first();
      if (fresh) await updateDolphinProfile(env,fresh);
    } catch {
      result.dolphin_error = [result.dolphin_error, 'A identificação no Dolphin ficou pendente. Use “Sincronizar identificação” no perfil.'].filter(Boolean).join(' ');
    }
  }
  return result;
}

export async function dashboard(db) {
  const [offers, incidents, ads] = await db.batch([
    db.prepare('SELECT * FROM offers ORDER BY name'),
    db.prepare('SELECT * FROM incidents WHERE resolved_at IS NULL ORDER BY opened_at DESC'),
    db.prepare('SELECT id,name,account_id,account_status,missing,last_seen_at FROM ad_accounts WHERE account_id IS NOT NULL')
  ]);
  return { offers:offers.results.map(o=>({...o,details:JSON.parse(o.details)})), incidents:incidents.results, ads:ads.results.map(describeAd) };
}

async function saveOffer(db,b,user,now) {
  const old = b.id ? await db.prepare('SELECT * FROM offers WHERE id=?').bind(id(b.id)).first() : null;
  ensure(!b.id || (old && old.version === b.version),conflict,409);
  const before = old && JSON.parse(old.details);
  const name = str(b.name,100,true);
  const d = { owner:str(b.owner,100,true), backup:str(b.backup,100), destination:str(b.destination,200,true),
    conversion:str(b.conversion,100,true), shared:str(b.shared,200), currency:str(b.currency), zone:str(b.zone), cap:money(b.cap) };
  ensure(['USD','BRL'].includes(d.currency),'Moeda inválida.');
  try { localDay(now,d.zone); } catch { throw new OpsError('Fuso inválido.'); }
  const links = {};
  for (const ch of Object.keys(networks)) {
    const aid = links[ch] = b[ch] ? id(b[ch]) : null;
    const p = aid && await db.prepare('SELECT platform,tt_data FROM accounts WHERE id=?').bind(aid).first();
    ensure(!aid || p?.platform === ch,'Perfil incompatível com '+ networks[ch] + '.');
    let ad = str(b[ch+'Ad'],60);
    if (ch === 'tiktok') ad = aid ? JSON.parse(p.tt_data).advertiser : '';
    if (ch === 'facebook' && ad) ensure(aid && await db.prepare('SELECT id FROM ad_accounts WHERE account_id=? AND id=?').bind(aid,ad).first(),'Vínculo Meta inválido.');
    const campaign = str(b[ch+'Campaign'],120);
    const prev = before?.[ch];
    const same = old && old[ch] === aid && prev.ad === ad && prev.campaign === campaign &&
      before.conversion === d.conversion && before.destination === d.destination;
    const newCheck = b[ch+'Check'] === true;
    ensure(!newCheck || (aid && campaign),'Vincule o perfil e a campanha antes de validar.');
    if (newCheck) ensure(!await db.prepare("SELECT id FROM incidents WHERE offer_id=? AND resolved_at IS NULL AND channel IN (?,'shared')").bind(old?.id||0,ch).first(),'Resolva o incidente antes de validar a campanha.');
    const checked = newCheck ? now : same && !b[ch+'Reset'] ? prev.checked : null;
    ensure(!b[ch+'Active'] || checked || b[ch+'Reset'], 'Confirme o teste de '+networks[ch]+' para registrar a veiculação.');
    d[ch] = { ad, campaign, checked, invalidated:newCheck?0:prev?.invalidated||0, by:newCheck ? user : checked ? prev.by : null,
      active:!!checked && b[ch+'Active'] === true };
  }
  if (old) {
    if (old.tiktok !== links.tiktok || old.facebook !== links.facebook)
      ensure(!await db.prepare('SELECT id FROM incidents WHERE offer_id=? AND resolved_at IS NULL').bind(old.id).first(),'Resolva os incidentes antes de mudar os vínculos.');
    if (d.zone === before.zone && d.currency === before.currency) {
      for (const k of ['spent','committed','moneyAt','weekAt','moneyBy']) d[k] = before[k] ?? null;
      for (const ch of Object.keys(networks)) d[ch].week = before[ch].week ?? null;
      if (Object.keys(networks).some(ch=>old[ch]!==links[ch] || before[ch].campaign!==d[ch].campaign || before[ch].ad!==d[ch].ad))
        d.weekAt = d.moneyAt = null;
    }
  }
  const v = crypto.randomUUID();
  const write = old ? db.prepare('UPDATE offers SET name=?,facebook=?,tiktok=?,details=?,version=? WHERE id=? AND version=?')
    .bind(name,links.facebook,links.tiktok,JSON.stringify(d),v,old.id,old.version)
    : db.prepare('INSERT INTO offers(name,facebook,tiktok,details,version) VALUES(?,?,?,?,?)')
    .bind(name,links.facebook,links.tiktok,JSON.stringify(d),v);
  const validated = Object.keys(networks).filter(k=>b[k+'Check']).map(k=>networks[k]).join(', ');
  return commit(db,write,'offers',v,user,(old?'Oferta atualizada':'Oferta cadastrada')+(validated?' · Teste confirmado em '+validated:''),now);
}

async function incident(db,b,user,now) {
  const offer = await db.prepare('SELECT * FROM offers WHERE id=?').bind(id(b.offer)).first();
  ensure(offer,'Oferta não encontrada.',404);
  const i = b.id && await db.prepare('SELECT * FROM incidents WHERE id=? AND offer_id=? AND resolved_at IS NULL').bind(id(b.id),offer.id).first();
  ensure(!b.id || (i && i.version === b.version),conflict,409);
  const channel = i ? i.channel : b.channel;
  const kind = i ? i.kind : b.kind;
  ensure((channel === 'shared' || (Object.hasOwn(networks,channel) && offer[channel])) && Object.hasOwn(problems,kind),'Confira o canal e o incidente.');
  const owner = str(b.owner,100,true), description = str(b.description,400,true), ticket = str(b.ticket,80), deadline = str(b.deadline,10);
  ensure(!deadline || /^\d{4}-\d\d-\d\d$/.test(deadline),'Prazo inválido.');
  const v = crypto.randomUUID(), closed = !!i && b.resolve === true;
  const write = i ? db.prepare(`UPDATE incidents SET description=?,owner=?,ticket=?,deadline=?,acknowledged_at=?,resolved_at=?,version=? WHERE id=? AND version=?`)
    .bind(description,owner,ticket,deadline,i.acknowledged_at||now,closed?now:null,v,i.id,i.version)
    : db.prepare(`INSERT INTO incidents(offer_id,channel,kind,description,owner,ticket,deadline,opened_at,version) VALUES(?,?,?,?,?,?,?,?,?)`)
    .bind(offer.id,channel,kind,description,owner,ticket,deadline,now,v);
  const message = [closed?'Resolvido':i?'Em atendimento':'Aberto',networks[channel]||'Ambos',problems[kind],owner,description,ticket,deadline].filter(Boolean).join(' · ');
  // A closed incident alone cannot prove delivery. Invalidate affected tests
  // and the previous spending snapshot in the same transaction.
  const extra = [];
  if (closed && !['warning','monitoring'].includes(kind)) {
    const keys = channel==='shared' ? Object.keys(networks) : [channel];
    const patches = keys.map(k=>`'$.${k}.invalidated',?, '$.${k}.active',json('false')`).join(',');
    extra.push(db.prepare(`UPDATE offers SET version=?,details=json_set(details,'$.moneyAt',NULL,${patches})
      WHERE id=? AND EXISTS(SELECT 1 FROM incidents WHERE id=? AND version=?)`)
      .bind(crypto.randomUUID(),...keys.map(()=>now),offer.id,i.id,v));
  }
  return commit(db,write,'incidents',v,user,message,now,extra);
}

export async function operations(env,path,body,user,url,now = Date.now()) {
  const db = env.DB;
  if (!body && path === '/api/ops') return dashboard(db);
  if (!body && path === '/api/ops/history') {
    const subject = url.searchParams.get('subject');
    ensure(['offer','tiktok'].includes(subject),'Histórico inválido.');
    const rows = await all(db,'SELECT * FROM ops_events WHERE subject=? AND ref=? AND id<? ORDER BY id DESC LIMIT 6',
      subject,id(url.searchParams.get('id')),id(url.searchParams.get('before') || Number.MAX_SAFE_INTEGER));
    return { events:rows.slice(0,5), next:rows.length > 5 ? rows[4].id : null };
  }
  if (body) {
    if (path === '/api/ops/offer') return saveOffer(db,body,user,now);
    if (path === '/api/ops/incident') return incident(db,body,user,now);
    if (path === '/api/ops/budget') {
      const o = await db.prepare('SELECT * FROM offers WHERE id=?').bind(id(body.id)).first();
      ensure(o && o.version === body.version,conflict,409);
      const d = JSON.parse(o.details), v = crypto.randomUUID();
      if (body.today === true) {
        d.spent = money(body.spent); d.committed = money(body.committed);
        ensure(d.spent !== null && d.committed !== null,'Informe gasto e compromissos.');
        d.moneyAt = now;
      }
      if (body.week === true) {
        d.tiktok.week = money(body.ttWeek); d.facebook.week = money(body.fbWeek);
        ensure(d.tiktok.week !== null && d.facebook.week !== null,'Informe os dois gastos semanais.');
        d.weekAt = now;
      }
      ensure(body.today === true || body.week === true,'Selecione o período da conferência.');
      d.moneyBy = user;
      const stmt = db.prepare('UPDATE offers SET details=?,version=? WHERE id=? AND version=?').bind(JSON.stringify(d),v,o.id,o.version);
      return commit(db,stmt,'offers',v,user,'Gastos conferidos · '+d.currency+(body.today?' · Hoje '+d.spent/100+' + compromissos '+d.committed/100:'')+(body.week?' · 7 dias TikTok '+d.tiktok.week/100+' / Meta '+d.facebook.week/100:''),now);
    }
    if (path === '/api/ops/tiktok') {
      const a = await db.prepare('SELECT * FROM accounts WHERE id=?').bind(id(body.id)).first();
      return updateTT(env,a,body,user,now);
    }
  }
  throw new OpsError('Rota não encontrada.',404);
}

const escapeHtml = v => String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');

// The cron observes only. A failed read must never be interpreted as a suspension.
export async function monitorOperations(env, now = Date.now(), { includeCampaigns = true } = {}) {
  const db = env.DB;
  const sync = await all(db,`SELECT * FROM accounts WHERE platform='tiktok' AND tt_token_enc IS NOT NULL
    AND COALESCE(json_extract(tt_data,'$.attempt'),0) <= ?
    ORDER BY COALESCE(json_extract(tt_data,'$.attempt'),0) LIMIT 12`,now-540000);
  const statusBatch = new Map();
  for (let i=0;i<sync.length;i+=3) {
    await Promise.all(sync.slice(i,i+3).map(async a => {
      try { await updateTT(env,a,{action:'sync',version:a.tt_version},'API TikTok',now,statusBatch); }
      catch (err) { if (err.status !== 409) console.error('Falha ao sincronizar TikTok',a.id); }
    }));
  }
  for (const [status, ids] of statusBatch) await syncDolphinStatus(env, status, ids);
  const { offers, ads, incidents } = includeCampaigns ? await dashboard(db) : { offers: [] };
  const profiles = await all(db,"SELECT id,code,status,platform,tt_data FROM accounts WHERE platform='tiktok'" + (includeCampaigns ? " OR id IN (SELECT facebook FROM offers)" : ""));
  const old = new Map((await all(db,'SELECT key,value FROM ops_signals')).map(r=>[r.key,r.value]));
  const changes = [];
  function observe(key,value,text,initial,subject,ref) {
    const prev = old.get(key);
    if (prev === value) return;
    changes.push({ key,value,text:initial || prev != null ? text : null,subject,ref });
  }
  for (const a of profiles.filter(p=>p.platform==='tiktok')) {
    const t = JSON.parse(a.tt_data);
    const f=t.finance;
    if (f && includeCampaigns) {
      const risks = [];
      if (['attention','poor'].includes(f.health)) risks.push('Saúde · '+health[f.health]);
      if (f.limit!=null && f.spent!=null && f.spent>=f.limit*.9) risks.push('Teto de investimento em 90% ou mais');
      if (f.groups!=null && f.used!=null && f.used>=f.groups*.9) risks.push('Cota de grupos em 90% ou mais');
      observe('limits:'+a.id,risks.join('/'),'TikTok · '+a.code+' · '+(risks.join(' · ')||'Sem alertas na nova conferência manual'),!!risks.length,'tiktok',a.id);
    }
    const dueNow = a.status==='aquecendo' && !t.pause && now>=due(t);
    const label = t.error ? 'Consulta indisponível' : dueNow ? '72 h concluídas · confira as pendências' : a.status;
    observe('tt:'+a.id, label+':'+t.review, 'TikTok · '+a.code+' · '+label+' · '+reviews[t.review],
      dueNow || !!t.error || a.status==='bloqueada','tiktok',a.id);
  }
  for (const o of offers) {
    const c = coverage(o,profiles,ads,incidents,now);
    const d = o.details, b = budget(d,now);
    const state = [c.label,'TikTok '+c.tiktok.label,'Facebook '+c.facebook.label].join(' · ');
    const label = o.name+' · '+d.owner+' · ';
    observe('offer:'+o.id,state,label+state,c.count<2,'offer',o.id);
    if (b.remaining !== null) {
      const level = b.remaining===0 ? 'Teto comprometido' : b.remaining<=d.cap*0.1 ? '90% do teto comprometido' : 'Dentro do teto';
      observe('budget:'+o.id,level,label+level,level!=='Dentro do teto','offer',o.id);
    }
    const issues = c.open.map(i=>[i.id,i.acknowledged_at?'atendimento':'aberto',i.deadline && i.deadline<=localDay(now,d.zone)?'prazo':'',i.owner]);
    const summary = c.open.map((i,j)=>[networks[i.channel]||'Ambos',problems[i.kind],i.owner,issues[j][1],issues[j][2]].filter(Boolean).join(' · ')).join(' / ');
    observe('incidents:'+o.id,JSON.stringify(issues),label+(summary||'Incidentes resolvidos. Conferir entrega e orçamento.'),!!issues.length,'offer',o.id);
  }
  const alerts = [];
  for (let i=0;i<changes.length;i+=25) {
    const chunk = changes.slice(i,i+25);
    const results = await db.batch(chunk.map(c=>db.prepare(`INSERT INTO ops_signals(key,value,at) VALUES(?,?,?)
      ON CONFLICT(key) DO UPDATE SET value=excluded.value,at=excluded.at
      WHERE ops_signals.value<>excluded.value AND ops_signals.at<=excluded.at`).bind(c.key,c.value,now)));
    const events = [];
    for (const [j,c] of chunk.entries()) {
      if (!results[j].meta.changes || !c.text) continue;
      alerts.push({kind:c.subject==='tiktok'?'preparation':'contingency',text:'<b>Central · '+(c.subject==='tiktok'?'Preparação':'Contingência')+'</b>\n'+escapeHtml(c.text.slice(0,800))});
      events.push(db.prepare('INSERT INTO ops_events(subject,ref,actor,message,at) VALUES(?,?,?,?,?)')
        .bind(c.subject,c.ref,'Monitor',c.text,now));
    }
    if (events.length) await db.batch(events);
  }
  if (alerts.length) await deliver(env,await loadSettings(env),alerts,now);
}
