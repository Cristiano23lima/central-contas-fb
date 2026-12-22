export function readEvents(value) {
  let rows = value;
  if (typeof rows === 'string') {
    try { rows = JSON.parse(rows); } catch { rows = [rows]; }
  }
  if (!Array.isArray(rows)) return [];
  return rows.map(row => {
    const message = typeof row === 'string' ? row : row?.message;
    if (!message || typeof message !== 'string') return null;
    if (message === 'Post publicado') {
      return { message: 'Clique em Publicar registrado pelo agente', status: 'unverified' };
    }
    const status = /^(erro|falha)|não encontrado/i.test(message) ? 'error' : row.status;
    const legacy = !row.visit && /^(Google:|Notícias:|YouTube:|Assistindo |Visitou perfil próprio|Entrou em grupo)/i.test(message);
    return { message, status: legacy ? 'unverified' : status, at: row.at, image: row.image, visit: row.visit };
  }).filter(Boolean);
}

function hostname(url) {
  try {
    const parsed = new URL(url);
    if (['https:', 'http:'].includes(parsed.protocol)) return parsed.hostname.replace(/^www\./, '');
  } catch { /* no recorded destination */ }
  return '';
}

export function summarizeVisits(events) {
  const sites = new Set();
  let facebook = 0, failures = 0, inconclusive = 0;
  const visits = events.filter(e => e.visit);
  if (!visits.length) return null;
  for (const { status, visit } of visits) {
    const host = hostname(visit.final);
    if (status === 'error') failures++;
    else if (status !== 'loaded' || !host) inconclusive++;
    else if (/(^|\.)facebook\.com$/i.test(host)) facebook++;
    else sites.add(host);
  }
  return { facebook, sites: [...sites], failures, inconclusive };
}

function duration(ms) {
  const seconds = Math.max(0, Math.round(ms / 1000) || 0);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}min ${seconds % 60}s`;
}

export function failureMessage(error) {
  if (/Runtime\.callFunctionOn timed out/i.test(error)) {
    return 'O navegador demorou para responder a um comando na página. A sessão foi interrompida.';
  }
  return error || 'Erro desconhecido';
}

const labels = {
  page_verified: 'Página verificada',
  failed_recovery: 'Falha recuperável',
  error: 'Falha', confirmed: 'Confirmação do Facebook', unverified: 'Sem confirmação',
  attempt: 'Tentativa', loaded: 'Página carregada', redirected: 'Redirecionamento',
  diagnostic: 'Diagnóstico', dismissed: 'Aviso fechado'
};

export function showHistory(id, { plans, api, esc, fmtDT, phases, icons }) {
  const current = plans.find(p => p.id === id);
  if (!current) return;
  const choices = plans.filter(p => p.account_id === current.account_id);
  const dialog = document.createElement('dialog');
  dialog.className = 'dialog warm-log';
  dialog.setAttribute('aria-labelledby', 'log-title');
  dialog.innerHTML = `<div class="dialog-head">
    <div><h2 id="log-title">Histórico de aquecimento</h2>
      <p>${esc(current.account_code)} · ${esc(current.account_name || 'Sem nome')}</p></div>
    <button class="ib" aria-label="Fechar">${icons.x}</button></div>
    <div class="log-tools">
      <select aria-label="Plano de aquecimento" class="in">${choices.map(p =>
        `<option value="${p.id}" ${p.id === id ? 'selected' : ''}>Plano #${p.id} · ${fmtDT(p.created_at)} · ${p.day_total} dias</option>`
      ).join('')}</select>
      <button class="btn">${icons.refresh}Atualizar</button>
    </div><div class="log-body" aria-live="polite"></div>`;
  const select = dialog.querySelector('select');
  const body = dialog.querySelector('.log-body');

  function summary(events) {
    const data = summarizeVisits(events);
    if (!data) return '<p class="muted">Sem dados de verificação de visitas nesta sessão.</p>';
    const { facebook, sites, failures, inconclusive } = data;
    const accessWarning = events.some(({visit}) =>
      /^Possível tela de acesso/i.test(visit?.reason) &&
      [visit.requested,visit.final].some(url => /(^|\.)facebook\.com$/i.test(hostname(url))));
    const metrics = [
      ['Aberturas do Facebook', facebook, facebook ? 'good' : ''],
      ['Outros sites distintos', sites.length, ''],
      ['Inconclusivas', inconclusive, inconclusive ? 'review' : ''],
      ['Falhas de visita', failures, failures ? 'late' : '']
    ];
    return `<section class="log-proof" aria-label="Resumo da navegação">
      <dl>${metrics.map(([name, count, tone]) => `<div><dt>${name}</dt><dd class="${tone}">${count}</dd></div>`).join('')}</dl>
      ${accessWarning ? '<p class="review">Possível tela de acesso ou verificação do Facebook. Confira o perfil da conta antes de retomar.</p>' : ''}
      ${!facebook ? '<p>Nenhum carregamento do Facebook foi confirmado.</p>' : ''}
      ${sites.length ? `<p>Sites carregados · ${sites.map(esc).join(', ')}</p>` : ''}
    </section>`;
  }

  function eventRow(event) {
    const { message, at, status, image, visit } = event;
    const label = Object.hasOwn(labels, status) ? labels[status] : '';
    const tone = status === 'error' ? 'late' : ['loaded', 'confirmed', 'page_verified'].includes(status) ? 'good' :
      ['redirected', 'unverified', 'failed_recovery'].includes(status) ? 'review' : '';
    const hasImage = typeof image === 'string' && /^\/9j\/[a-zA-Z0-9+/=]+$/.test(image);
    const site = hostname(visit?.final || visit?.requested);
    const technical = status === 'error' && failureMessage(message) !== message;
    return `<li><i class="dot ${tone}"></i>
      <div>${at ? `<small>${new Date(at).toLocaleTimeString('pt-BR')}</small>` : ''}
      <strong>${esc(technical ? failureMessage(message) : message)}${site ? ' · ' + esc(site) : ''}</strong>
      ${technical ? `<details><summary>Detalhes técnicos</summary>${esc(message)}</details>` : ''}
      ${label ? `<small><b class="${tone}">${label}</b>${visit?.http ? ' · HTTP ' + esc(visit.http) : ''}${visit?.popup ? ' · Nova aba' : ''}</small>` : ''}
      ${visit?.reason ? `<small>${esc(visit.reason)}</small>` : ''}
      ${visit ? `<details class="log-url"><summary>Detalhes da visita</summary>
        <dl><dt>Solicitado</dt><dd>${esc(visit.requested || 'Não identificado')}</dd>
        <dt>Destino</dt><dd>${esc(visit.final || 'Não confirmado')}</dd>
        ${visit.title ? `<dt>Título</dt><dd>${esc(visit.title)}</dd>` : ''}</dl></details>` : ''}
      ${hasImage ? `<details><summary>Ver captura</summary><img alt="${visit ? 'Trecho da página carregada' : 'Aviso exibido pelo Facebook'}" loading="lazy" src="data:image/jpeg;base64,${image}"></details>` : ''}</div></li>`;
  }

  function sessionRow(s, i) {
    const events = readEvents(s.activities);
    const missingPage = ['create_page','warm_page'].includes(s.phase) && !events.some(e=>e.status === 'page_verified');
    const skipped = events.filter(e => e.status === 'failed_recovery').length;
    const issues = missingPage || events.some(e => ['error', 'unverified', 'redirected'].includes(e.status));
    const badge = s.error ? 'Falhou' : missingPage ? 'Página não confirmada' : skipped ? 'Encerrada com avisos' : issues ? 'Revisar' : 'Encerrada';
    return `<details class="log-session" ${i === 0 ? 'open' : ''}>
      <summary><span><strong>Dia ${Number(s.day)} · ${esc(phases[s.phase] || s.phase)}</strong>
        <small>${fmtDT(s.started_at)} · ${duration(s.duration_ms)} · ${events.length} ${events.length === 1 ? 'registro' : 'registros'}</small></span>
        <b class="log-badge ${s.error ? 'late' : issues || skipped ? 'review' : ''}">${badge}</b></summary>
      ${s.error ? `<p class="late">${esc(failureMessage(s.error))}</p>` : ''}
      ${missingPage && !s.error ? '<p class="review">Esta sessão não registrou a verificação do ID e do acesso à Página. Confira as Páginas gerenciadas no perfil da conta antes de criar outra.</p>' : ''}
      ${skipped ? `<p class="review">${skipped === 1 ? '1 etapa opcional ignorada' : skipped + ' etapas opcionais ignoradas'} por falha recuperável.</p>` : ''}
      ${events.length ? `${summary(events)}<ol class="hist">${events.map(eventRow).join('')}</ol>` : '<p>Sem atividades detalhadas.</p>'}
    </details>`;
  }

  let request = 0;
  async function load(before = null) {
    const seq = ++request;
    const more = before && body.querySelector('.log-more');
    if (more) more.disabled = true;
    else body.innerHTML = '<p>Carregando sessões…</p>';
    try {
      const { plan, sessions, next } = await api('/api/warmup/plans/' + select.value + '?limit=5' + (before ? '&before=' + before : ''));
      if (seq !== request || !dialog.open) return;
      const rows = sessions.map((s, i) => sessionRow(s, before ? i + 1 : i)).join('');
      if (more) {
        more.insertAdjacentHTML('beforebegin', rows);
        more.remove();
      } else {
        body.innerHTML = `${plan.current_step && plan.status === 'running' ? `<div class="log-now">Em andamento · ${esc(plan.current_step)}</div>` : ''}
          ${plan.error && !sessions.some(s => s.error === plan.error) ? `<p class="late">${esc(failureMessage(plan.error))}</p>` : ''}
          <p>Os registros aparecem ao fim da sessão. Uma página carregada confirma a abertura no navegador, sem comprovar login ou interação.</p>
          ${rows || '<div class="empty">Nenhuma sessão registrada neste plano.</div>'}`;
      }
      if (next) {
        const button = document.createElement('button');
        button.className = 'btn log-more';
        button.textContent = 'Ver sessões anteriores';
        button.onclick = () => load(next);
        body.append(button);
      }
    } catch (err) {
      if (seq !== request) return;
      if (more) {
        more.disabled = false;
        more.textContent = 'Falha ao carregar. Tentar novamente';
      } else body.innerHTML = `<p class="late">Não foi possível carregar o histórico. ${esc(err.message)}</p>`;
    }
  }

  dialog.querySelector('.ib').onclick = () => dialog.close();
  dialog.onclose = () => dialog.remove();
  select.onchange = () => load();
  dialog.querySelector('.btn').onclick = () => load();
  document.body.append(dialog);
  dialog.showModal();
  load();
}
