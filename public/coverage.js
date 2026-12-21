export const networks = { tiktok: 'TikTok', facebook: 'Facebook' };
export const problems = {
  warning: 'Advertência', rejected: 'Anúncio reprovado', payment: 'Pagamento recusado',
  access: 'Perda de acesso', suspension: 'Suspensão', tracking: 'Falha de rastreamento',
  checkout: 'Falha no checkout', limit: 'Limite de investimento', monitoring: 'Monitoramento indisponível'
};
export const actions = {
  warning: 'Conferir as violações e os avisos na plataforma.',
  rejected: 'Revisar o anúncio e o destino. Corrigir ou contestar a decisão.',
  payment: 'Conferir a cobrança, o saldo e o meio de pagamento no painel financeiro.',
  access: 'Acionar o administrador substituto e recuperar o acesso oficial.',
  suspension: 'Registrar o motivo e acompanhar o recurso. Ao retornar, conferir os gastos dos dois canais.',
  tracking: 'Validar a conversão de teste e a atribuição antes de investir.',
  checkout: 'Conferir domínio e checkout antes de retomar os canais afetados.',
  limit: 'Reconciliar orçamento e compromissos dos dois canais.',
  monitoring: 'Conferir a entrega no Ads Manager e restaurar a conexão.'
};
export const checks = {
  identity: 'Acesso ao perfil e vínculo da conta conferidos',
  billing: 'Faturamento e dados da empresa conferidos'
};
export const reviews = { unknown: 'Sem confirmação', pending: 'Em análise', approved: 'Aprovado', restricted: 'Restrição', suspended: 'Suspenso' };
export const health = { unknown:'Não informada', good:'Boa', attention:'Exige atenção', poor:'Crítica' };
export const canStart = t => !!t.identity && !t.error && !t.negative && t.finance?.health !== 'poor' && !['restricted','suspended'].includes(t.review);
export const duration = 72 * 3600000;
export const elapsed = (t, now) => t.start ? Math.max(0, (t.pause || now) - t.start - t.paused) : 0;
export const due = t => t.start + t.paused + duration;
export const ready = (t, now) => !!t.start && !t.pause && elapsed(t, now) >= duration &&
  canStart(t) && t.review === 'approved' &&
  t.verified >= due(t) && (!t.connected || (t.synced >= due(t) && now - t.synced <= 1200000)) &&
  Object.keys(checks).every(k => t[k]);

export function localDay(time, zone) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: zone, dateStyle: 'short' }).format(time);
}

export function budget(d, now) {
  const fresh = d.moneyAt && now >= d.moneyAt && now - d.moneyAt <= 1200000 &&
    localDay(now, d.zone) === localDay(d.moneyAt, d.zone);
  const remaining = fresh && [d.cap,d.spent,d.committed].every(Number.isSafeInteger)
    ? Math.max(0, d.cap - d.spent - d.committed) : null;
  const total = d.facebook.week + d.tiktok.week;
  const share = d.weekAt && localDay(d.weekAt, d.zone) === localDay(now,d.zone) &&
    d.facebook.week != null && d.tiktok.week != null && total > 0 ? Math.round(100*d.tiktok.week/total) : null;
  return { remaining, share };
}

export function coverage(offer, accounts, ads, incidents, now) {
  const d = offer.details;
  const open = incidents.filter(i => i.offer_id === offer.id && !i.resolved_at);
  function inspect(channel) {
    const link = d[channel];
    const profile = accounts.find(a => a.id === offer[channel] && a.platform === channel);
    if (!profile) return { label: 'Sem vínculo' };
    const issue = open.find(i => ['shared',channel].includes(i.channel));
    if (issue) return { label: problems[issue.kind] };
    if (['bloqueada','inativa'].includes(profile.status)) return { label: profile.status === 'bloqueada' ? 'Bloqueada' : 'Inativa' };
    if (channel === 'facebook' && link.ad) {
      const ad = ads.find(a => a.id === link.ad && a.account_id === profile.id);
      if (!ad || ad.missing || !ad.last_seen_at || now - ad.last_seen_at > 1200000) return { label: 'Sem leitura recente' };
      if (![1,201].includes(ad.account_status)) return { label: ad.status_label || 'Revisar na Meta' };
    }
    if (channel === 'tiktok') {
      const tt = JSON.parse(profile.tt_data);
      if (tt.finance?.health === 'poor') return {label:'Saúde crítica'};
      if (tt.connected && (tt.error || !tt.synced || now - tt.synced > 1200000)) return { label: 'Sem leitura recente' };
      if (tt.review !== 'approved') return { label: reviews[tt.review] };
      if (tt.advertiser !== link.ad) return { label: 'Conferir vínculo' };
      if (!ready(tt,now)) return { label: 'Revisar preparação' };
    }
    if (!['pronta','anunciando'].includes(profile.status)) return { label: 'Em preparo' };
    if (!link.checked || !link.campaign) return { label: 'Falta validar' };
    if (link.checked <= (link.invalidated || 0) || now - link.checked > 7 * 86400000) return { label: 'Revalidar teste' };
    return { ok:true, label: link.active ? 'Em veiculação' : 'Testada', active:link.active };
  }
  const facebook = inspect('facebook'), tiktok = inspect('tiktok');
  const count = Number(!!facebook.ok) + Number(!!tiktok.ok);
  const label = count === 2 ? 'Dois canais validados' : count === 1
    ? (open.length && (facebook.active || tiktok.active) ? 'Contingência ativa' : 'Canal único')
    : 'Sem cobertura confirmada';
  return { facebook,tiktok,count,label,open };
}
