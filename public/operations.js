import { reviews, checks, due, elapsed, duration, health, canStart } from './coverage.js';

export function createOperations({S,api,esc,fmtDT,icons,render,toast,loadAccounts,loadDetail}) {
  const account = id => S.accounts.find(a=>a.id===id);
  const userLabel = t => t.handle ? '@'+t.handle : 'Sem usuário';
  const btn = (op,id,label,cls='') => `<button class="btn ${cls}" type="button" data-act="ops" data-op="${op}" data-id="${id}">${label}</button>`;
  const label = (a) => a ? esc(a.code+' · '+a.name) : 'Sem perfil';
  const field = (name,title,value='',attrs='',full=false) =>
    `<label class="fld ${full?'full':''}">${title}<input class="in" name="${name}" value="${esc(value)}" maxlength="${({token:2000,description:400,shared:200,destination:200,note:300})[name]||120}" ${attrs}></label>`;
  const select = (name,title,entries,current) =>
    `<label class="fld">${title}<select class="in" name="${name}">${Object.entries(entries).map(([key,val])=>
      `<option value="${esc(key)}" ${key===String(current)?'selected':''}>${esc(val)}</option>`).join('')}</select></label>`;
  const check = (k,title,value=false) => `<label class="check full"><input type="checkbox" name="${k}" ${value?'checked':''}>${title}</label>`;
  const hint = text => `<span class="hint">${text}</span>`;
  function modal(heading,subtitle,html,onSave,save='Salvar') {
    const el=document.createElement('dialog');
    el.className='dialog warm-log op-modal';
    el.setAttribute('aria-label',heading);
    el.innerHTML=`<div class="dialog-head"><div><h2>${esc(heading)}</h2><p>${esc(subtitle)}</p></div><button class="ib" aria-label="Fechar">${icons.x}</button></div>
      <form><div class="form-grid">${html}</div><p role="alert" class="form-err" hidden></p>
      ${onSave?`<div class="dialog-foot"><button type="button" class="btn">Cancelar</button><button class="btn pri" type="submit">${save}</button></div>`:''}</form>`;
    const form=el.querySelector('form'), err=form.querySelector('[role=alert]');
    el.querySelectorAll('.ib, .dialog-foot [type=button]').forEach(b=>b.onclick=()=>el.close());
    el.onclose=()=>el.remove();
    el.addEventListener('cancel',()=>el.remove(),{once:true});
    form.onsubmit=async e=>{
      e.preventDefault();
      if (!onSave || form.dataset.busy) return;
      form.dataset.busy='1';
      const submit=form.querySelector('[type=submit]');
      submit.disabled=true;
      err.hidden=true;
      const values=Object.fromEntries(new FormData(form));
      for (const c of form.querySelectorAll('[type=checkbox]')) values[c.name]=c.checked;
      try { await onSave(values); el.close(); }
      catch(e) { err.hidden=false;err.textContent=e.message; }
      finally { submit.disabled=false; delete form.dataset.busy; }
    };
    document.body.append(el);el.showModal();
    return el;
  }
  function history(subject,id,name) {
    const el=modal('Histórico de atividades',name,'<ol class="hist full"></ol><button class="btn full" type="button">Carregando…</button>');
    const more=el.querySelector('form button');
    let cursor='';
    async function load() {
      more.disabled=true;
      try {
        const res=await api('/api/ops/history?subject='+subject+'&id='+id+cursor);
        el.querySelector('ol').insertAdjacentHTML('beforeend',res.events.map(e=>`<li><span class="dot st-total"></span><div><strong>${esc(e.message)}</strong><small>${esc(e.actor)} · ${fmtDT(e.at)}</small></div></li>`).join('')||'<li>Nenhum registro.</li>');
        cursor='&before='+res.next;
        more.hidden=!res.next;
        more.textContent='Ver anteriores';
      } catch { more.textContent='Tentar novamente'; }
      finally {more.disabled=false;}
    }
    more.onclick=load;load();
  }
  async function save(b) {
    const result=await api('/api/ops/tiktok',{method:'POST',body:b});
    if (S.openId===b.id) {
      await loadDetail(b.id);
      if (result.dolphin_error && S.detail?.account.id===b.id) S.detail.dolphin_error=result.dolphin_error;
    }
    else await loadAccounts();
    render();
    toast(result.dolphin_error ? 'Cadastro salvo. '+result.dolphin_error : 'Registro atualizado');
  }

  function progress(a,now) {
    const t=JSON.parse(a.tt_data);
    if (!t.start) return 'Sem plano';
    if (t.pause) return 'Pausado';
    const time=elapsed(t,now);
    if (time>=duration) return a.status==='aquecendo'?'72 h · revisar':'72 h completas';
    return Math.floor(time/3600000)+' de 72 h';
  }
  function preparations() {
    const profiles=S.accounts.filter(a=>a.platform==='tiktok');
    if (!profiles.length) return '';
    return `<section class="card"><div class="card-head"><div><h2>TikTok · preparação</h2><p>Prazo de 72 horas com acompanhamento manual e conferência final</p></div></div>
      <div class="tbl"><table class="t"><thead><tr><th>Conta</th><th>Tempo de preparação</th><th>País de registro</th><th>Anunciante</th><th>Atividades</th></tr></thead>
      <tbody>${profiles.map(a=>{
        const t=JSON.parse(a.tt_data);
        return `<tr><td><div class="cell-2"><button class="lnk" data-act="open" data-id="${a.id}">${label(a)}</button><small>${esc(userLabel(t))}</small></div></td>
        <td>${progress(a,Date.now())}</td><td>${esc(a.registration_country || '—')}</td><td>${reviews[t.review]}</td><td>${btn('tt-history',a.id,'Ver histórico')}</td></tr>`;
      }).join('')}</tbody></table></div></section>`;
  }
  function drawer(a,head,hist,now,{quickAccess='',passwordHistory='',proxyRow='',price=''}={}) {
    const t=JSON.parse(a.tt_data);
    const button=(action,label,cls)=>btn('tt-'+action,a.id,label,cls);
    const pairs = [['Usuário',userLabel(t)],['Business Center',t.center],['Anunciante',t.advertiser],
      ['País de registro',a.registration_country],['Responsável',a.owner],
      ...(a.phone?[['Telefone',a.phone]]:[]),['2FA',a.twofa?'Ativo':'Pendente'],
      ...(a.supplier?[['Fornecedor',a.supplier]]:[]),...(a.price_cents!=null?[['Valor pago',price]]:[]),['Notas',a.notes]];
    const active=a.status==='aquecendo', hours=elapsed(t,now)/3600000;
    return `<aside class="card drawer" aria-label="Detalhes TikTok">${head}${quickAccess}
      <div class="sec"><h3 class="cap">TikTok Ads</h3><dl class="dl">${pairs.map(([k,v])=>`<dt>${k}</dt><dd>${esc(v||'—')}</dd>`).join('')}</dl>
      <div class="row-actions">${!t.handle?button('link-handle','Adicionar usuário','pri'):''}
      ${a.status==='config'&&!t.connected&&!t.negative?button('configure','Corrigir cadastro'):''}<a class="btn" href="https://business.tiktok.com/" target="_blank" rel="noopener noreferrer">Business Center ↗</a>
      <a class="btn" href="https://ads.tiktok.com/" target="_blank" rel="noopener noreferrer">Ads Manager ↗</a></div></div>
      <div class="sec"><h3 class="cap">Dolphin Anty</h3>
      <dl class="dl">${proxyRow}</dl>
      ${a.dolphin_profile_id ? `<strong>Perfil ${esc(a.dolphin_profile_id)}</strong>
        <small>TikTok · ${t.handle?'Com usuário':'Sem usuário'}</small>
        <div class="row-actions">${button('dolphin-sync','Sincronizar identificação')}</div>` :
        a.browser_profile ? `<strong>${esc(a.browser_profile)}</strong><small>Referência manual. A Central não altera esse perfil.</small>` :
        `<small>Sem perfil vinculado no Dolphin.</small><div class="row-actions"><button class="btn" type="button" data-act="dolphin-create" data-id="${a.id}" ${S.busy?'disabled':''}>${S.busy==='dolphin-create'?'Criando…':'Criar perfil no Dolphin'}</button></div>`}
      </div>
      <div class="sec"><h3 class="cap">Preparação manual</h3>
      <strong>${progress(a,now)}</strong><small>O contador acompanha o prazo de preparação. As atividades no TikTok são manuais.</small><progress class="op-progress" max="72" value="${Math.min(hours,72)}"></progress>
      ${active && !t.pause ? `<small>${hours>=72?'Prazo cumprido. Reconfirme as verificações e a aprovação.':'Primeira liberação possível · '+fmtDT(due(t))}</small>`:''}
      <dl class="dl"><dt>Anunciante</dt><dd>${reviews[t.review]} · ${t.connected?'API':'manual'}</dd></dl>
      ${Object.entries(checks).map(([k,v])=>`<small class="${t[k]?'good':'muted'}">${t[k]?'✓':'○'} ${v}</small>`).join('')}
      ${t.verified?`<small>Conferência · ${fmtDT(t.verified)} · ${esc(t.by)}</small>`:''}
      <div class="row-actions">${button('verify','Conferir requisitos','pri')}
      ${active?button(t.pause?'resume':'pause',t.pause?'Retomar':'Pausar')+button('cancel','Cancelar plano'):
        a.status==='config' && canStart(t) ? button('start','Iniciar 72 horas','soft') :
        a.status==='pronta'?button('deliver','Marcar como entregue'):a.status==='anunciando'?button('return','Devolver às prontas'):''}
      ${button('history','Ver histórico')}</div>
      ${!canStart(t) && a.status==='config'?'<small>Confira o acesso ao perfil e a situação da conta para iniciar.</small>':''}</div>
      ${t.advertiser?`<div class="sec"><h3 class="cap">API TikTok · leitura</h3>
      <small>${t.connected?'Último sucesso · '+fmtDT(t.synced):'Acompanhamento manual. Conecte um token autorizado para consultar a situação do anunciante.'}</small>
      ${t.error?'<span class="late">Consulta indisponível. Confira o Ads Manager.</span>':''}
      <div class="row-actions">${t.connected?button('sync','Consultar agora')+button('disconnect','Desconectar'):button('connect','Conectar token')}</div></div>`:''}
      <div class="sec"><h3 class="cap">Histórico de status</h3><ol class="hist">${hist}</ol></div>
      ${passwordHistory}</aside>`;
  }
  async function act(el) {
    const op=el.dataset.op, id=Number(el.dataset.id);
    try {
      const a=account(id), t=JSON.parse(a.tt_data), action=op.slice(3);
      const post=values=>save({...values,action,id,version:a.tt_version});
      if(action==='history') return history('tiktok',id,a.code+' · '+a.name);
      if(action==='dolphin-sync') {
        el.disabled=true;
        await api('/api/accounts/'+id+'/dolphin/sync',{method:'POST',body:{}});
        return toast('Identificação atualizada no Dolphin');
      }
      if(action==='link-handle') return modal('Adicionar usuário TikTok',a.code+' · '+a.name,
        field('handle','Usuário TikTok','','required placeholder="@marca"',true)+
        hint(a.dolphin_profile_id?'O mesmo perfil no Dolphin passará a indicar “Com usuário”.':'O @ ficará registrado neste cadastro.'),
        post,'Adicionar usuário');
      if(action==='configure') return modal('Corrigir cadastro TikTok','Alterar o vínculo apaga as conferências atuais. O histórico será preservado.',
        field('handle','Usuário TikTok (opcional)',t.handle||'','placeholder="@marca"')+field('advertiser','ID do anunciante',t.advertiser)+
        field('center','Business Center',t.center),post,'Salvar e revalidar');
      if(action==='verify') return modal('Conferir requisitos',a.code+' · '+a.name,
        (t.connected?hint('Anunciante · '+reviews[t.review]+' (API)'):select('review','Situação do anunciante',reviews,t.review))+
        (t.finance?select('health','Saúde da conta',health,t.finance.health):'')+
        Object.entries(checks).map(([k,v])=>check(k,v,t[k])).join('')+
        field('note','Observação da conferência','','',true)+
        hint('Ao fim das 72 horas, confirme os acessos, o faturamento e a aprovação do anunciante. Restrições e suspensões interrompem o preparo.'),post,'Registrar conferência');
      if(action==='connect') return modal('Conectar API TikTok','Apenas consulta do anunciante '+t.advertiser,
        field('token','Access token autorizado','','type="password" autocomplete="off" required',true)+
        hint('O token é validado e salvo com criptografia. Nenhuma campanha será publicada.'),post,'Validar e conectar');
      if(['cancel','disconnect','deliver'].includes(action) && !confirm({cancel:'Cancelar a preparação? O novo ciclo começará do zero.',disconnect:'Remover o token e exigir nova conferência manual?',deliver:'Registrar que a conta foi entregue ao gestor? Nenhum acesso será enviado.'}[action])) return;
      el.disabled=true;
      await post({});
    } catch(e) {toast(e.message);}
    finally {el.disabled=false;}
  }
  return { act,progress,drawer,preparations,userLabel };
}

