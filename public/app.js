// Central de Contas · interface (sem framework).
// Todo texto vindo do banco passa por esc() antes de entrar no HTML.

const STATUS = [
  { key: 'config', label: 'Em configuração', sub: 'cadastro e acessos' },
  { key: 'aquecendo', label: 'Aquecendo', sub: 'uso gradual, 14 dias' },
  { key: 'pronta', label: 'Pronta', sub: 'liberada para anunciar' },
  { key: 'anunciando', label: 'Anunciando', sub: 'com campanha ativa' },
  { key: 'bloqueada', label: 'Bloqueada', sub: 'precisa de ação' },
  { key: 'inativa', label: 'Inativa', sub: 'fora de uso' }
];
const LABEL = Object.fromEntries(STATUS.map((s) => [s.key, s.label]));
const SEG = [
  { key: 'ativas', label: 'Ativas', color: '#1f7a4a' },
  { key: 'preparo', label: 'Em preparo', color: '#e0a33a' },
  { key: 'bloq', label: 'Bloqueadas', color: '#c8322b' },
  { key: 'inat', label: 'Inativas', color: '#6f86c9' }
];
const PROVIDERS = ['Gmail', 'Outlook', 'Hotmail', 'Yahoo', 'Outro'];
const DAY = 86400000;
const PER_PAGE = 25;
const NO_SUP = 'Sem fornecedor';
const REVEAL_MS = 30000;

const ICON = {
  grid: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
  users: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
  chart: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 21h18"/><path d="M6 17V11"/><path d="M11 17V5"/><path d="M16 17v-4"/><path d="M21 17V8"/></svg>',
  clock: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  shield: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6l8-3z"/><path d="M9 12l2 2 4-4"/></svg>',
  plus: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  x: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>',
  search: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>',
  left: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>',
  right: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg>',
  copy: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>',
  ok: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#17653a" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7"/></svg>',
  check: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7"/></svg>',
  eye: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  eyeOff: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 5.1A10.4 10.4 0 0 1 12 5c6.5 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.2"/><path d="M6.6 6.6A17.4 17.4 0 0 0 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>',
  lock: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
  key: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="15" r="4"/><path d="M11 12l9-9"/><path d="M17 6l3 3"/></svg>',
  bulb: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7V16h8v-1.3A7 7 0 0 0 12 2z"/></svg>',
  edit: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
  plug: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 2v6"/><path d="M15 2v6"/><path d="M6 8h12v4a6 6 0 0 1-12 0z"/><path d="M12 18v4"/></svg>',
  refresh: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 4v5h-5"/></svg>',
  send: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4z"/></svg>',
  gear: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>'
};
const AD_CHIP = { ok: 'st-pronta', warn: 'st-config', bad: 'st-bloqueada', missing: 'st-inativa' };

// ---------------------------------------------------------------- estado

const S = {
  me: '',
  accounts: [],
  loading: true,
  error: '',
  view: 'contas',
  q: '',
  fStatus: '',
  fBm: '',
  fOwner: '',
  fSupplier: '',
  late: false,
  page: 0,
  sel: new Set(),
  openId: null,
  detail: null,
  reason: '',
  bulkTo: '',
  reveal: {},
  copied: '',
  drafts: {},
  modal: null,
  audit: [],
  auditMore: false,
  auditLoaded: false,
  integ: null,
  integErr: '',
  warmupPlans: [],
  warmupLoaded: false,
  agentOnline: false,
  agentLastHB: null,
  warmModal: null,
  onlyProblems: false,
  tgToken: '',
  tgChats: null,
  metaModal: null,
  busy: '',
  adPage: 0,
  dolphinToken: ''
};

const app = document.getElementById('app');
const toastEl = document.getElementById('toast');
let toastTimer = 0;
let copiedTimer = 0;
const revealTimers = {};

// ---------------------------------------------------------------- utilidades

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
const pad = (n) => String(n).padStart(2, '0');
function fmtDate(t) {
  if (!t) return '—';
  const d = new Date(t);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}
function fmtDT(t) {
  if (!t) return '—';
  const d = new Date(t);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${String(d.getFullYear()).slice(2)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function ago(t) {
  if (!t) return '—';
  const d = Math.floor((Date.now() - t) / DAY);
  return d <= 0 ? 'Hoje' : d === 1 ? 'Ontem' : `Há ${d} dias`;
}
const thousands = (s) => s.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
function brl(cents) {
  const [i, f] = (cents / 100).toFixed(2).split('.');
  return `R$ ${thousands(i)},${f}`;
}
const brlInt = (cents) => `R$ ${thousands(String(Math.round(cents / 100)))}`;
const centsToInput = (c) => (c === null || c === undefined ? '' : (c / 100).toFixed(2).replace('.', ','));
// "45,90" | "1.250,50" | "45.90" -> centavos; '' -> null; inválido -> NaN
function parseCents(v) {
  let t = String(v ?? '').trim().replace(/[^\d.,]/g, '');
  if (!t) return null;
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : NaN;
}
function hostOf(url) {
  const u = String(url || '').trim();
  if (!u) return '';
  return u.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').split(/[/?#]/)[0].toLowerCase().replace(/^www\./, '');
}
function hrefOf(url) {
  const u = String(url || '').trim();
  if (!u) return '';
  return /^https?:\/\//i.test(u) ? u : `https://${u}`;
}
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const supOf = (a) => a.supplier || NO_SUP;
const isLate = (a, now) => a.status !== 'inativa' && now - (a.last_check || a.created_at) > 3 * DAY;
function warmTxt(a, now) {
  if (a.status === 'aquecendo') return `Dia ${Math.min(14, Math.floor((now - (a.warm_start || a.created_at)) / DAY) + 1)} de 14`;
  if (a.status === 'config') return 'Não iniciado';
  if (a.status === 'pronta' || a.status === 'anunciando') return 'Concluído';
  return '—';
}
const uniq = (list) => [...new Set(list.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
const current = () => S.accounts.find((a) => a.id === S.openId) || null;

function toast(msg) {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toastEl.hidden = true), 3000);
}

// ---------------------------------------------------------------- API

async function api(path, opts = {}) {
  const init = { method: opts.method || 'GET', headers: {}, credentials: 'same-origin' };
  if (opts.body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(opts.body);
  }
  let res;
  try {
    res = await fetch(path, init);
  } catch {
    throw new Error('Sem resposta do servidor. Se a sessão do Cloudflare Access expirou, recarregue a página.');
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* resposta sem JSON */
  }
  if (res.status === 401) throw new Error('Sua sessão expirou. Recarregue a página para entrar de novo.');
  if (!res.ok) throw new Error((data && data.error) || `Erro ${res.status}`);
  return data;
}

async function loadAccounts() {
  const d = await api('/api/accounts');
  S.accounts = d.accounts;
  const ids = new Set(S.accounts.map((a) => a.id));
  for (const id of [...S.sel]) if (!ids.has(id)) S.sel.delete(id);
}

async function loadDetail(id) {
  const d = await api(`/api/accounts/${id}`);
  if (S.openId === id) S.detail = d;
  replaceAccount(d.account);
}

function replaceAccount(acc) {
  const i = S.accounts.findIndex((a) => a.id === acc.id);
  if (i >= 0) S.accounts[i] = acc;
  else S.accounts.unshift(acc);
}

// ---------------------------------------------------------------- área de transferência

async function writeClipboard(valueP) {
  // Safari só aceita copiar dentro do clique; o ClipboardItem com promessa resolve isso.
  if (navigator.clipboard && window.ClipboardItem && navigator.clipboard.write) {
    try {
      const blob = valueP.then((t) => new Blob([t], { type: 'text/plain' }));
      await navigator.clipboard.write([new window.ClipboardItem({ 'text/plain': blob })]);
      return true;
    } catch {
      /* tenta o próximo jeito */
    }
  }
  let text;
  try {
    text = await valueP;
  } catch {
    return false;
  }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      /* tenta o próximo jeito */
    }
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

const FIELD_INFO = {
  fb_email: { what: 'e-mail do Facebook', fem: false, secret: false },
  fb_pass: { what: 'senha do Facebook', fem: true, secret: true },
  mail_address: { what: 'e-mail', fem: false, secret: false },
  mail_pass: { what: 'senha do e-mail', fem: true, secret: true }
};

async function copyField(field) {
  const a = current();
  if (!a) return;
  const info = FIELD_INFO[field];
  let valueP;
  if (info.secret) {
    valueP = api(`/api/accounts/${a.id}/secret`, { method: 'POST', body: { field, action: 'copy' } }).then((d) => d.value);
  } else {
    const v = a[field];
    if (!v) return toast('Nada para copiar neste campo');
    valueP = Promise.resolve(v);
  }
  valueP.catch(() => {});
  const ok = await writeClipboard(valueP);
  if (!ok) {
    try {
      await valueP;
      toast('O navegador bloqueou a cópia. Clique no olho para mostrar e copie manualmente.');
    } catch (e) {
      toast(e.message);
    }
    return;
  }
  S.copied = field;
  render();
  const what = info.what.charAt(0).toUpperCase() + info.what.slice(1);
  toast(`${what} ${info.fem ? 'copiada' : 'copiado'} · ${a.code}`);
  clearTimeout(copiedTimer);
  copiedTimer = setTimeout(() => {
    S.copied = '';
    render();
  }, 1800);
  if (info.secret) loadDetail(a.id).then(render, () => {});
}

async function toggleReveal(field) {
  const a = current();
  if (!a) return;
  if (S.reveal[field] !== undefined) {
    delete S.reveal[field];
    clearTimeout(revealTimers[field]);
    return render();
  }
  try {
    const d = await api(`/api/accounts/${a.id}/secret`, { method: 'POST', body: { field, action: 'reveal' } });
    if (S.openId !== a.id) return;
    S.reveal[field] = d.value;
    render();
    clearTimeout(revealTimers[field]);
    revealTimers[field] = setTimeout(() => {
      delete S.reveal[field];
      render();
    }, REVEAL_MS);
    loadDetail(a.id).then(render, () => {});
  } catch (e) {
    toast(e.message);
  }
}

// ---------------------------------------------------------------- ações

function setFilter(patch) {
  Object.assign(S, patch, { page: 0 });
  S.sel.clear();
  render();
}

function clearReveal() {
  S.reveal = {};
  for (const k of Object.keys(revealTimers)) clearTimeout(revealTimers[k]);
}

async function openAccount(id) {
  S.openId = id;
  S.detail = null;
  S.reason = '';
  S.drafts = {};
  clearReveal();
  S.view = 'contas';
  render();
  try {
    await loadDetail(id);
    render();
  } catch (e) {
    toast(e.message);
  }
}

async function moveTo(to) {
  const a = current();
  if (!a || a.status === to) return;
  try {
    await api(`/api/accounts/${a.id}/status`, { method: 'POST', body: { to, reason: S.reason } });
    S.reason = '';
    await Promise.all([loadAccounts(), loadDetail(a.id)]);
    render();
    toast(`${a.code} movida para ${LABEL[to]}`);
  } catch (e) {
    toast(e.message);
  }
}

async function applyBulk() {
  if (!S.bulkTo || !S.sel.size) return;
  try {
    const d = await api('/api/accounts/bulk-status', { method: 'POST', body: { ids: [...S.sel], to: S.bulkTo } });
    const to = S.bulkTo;
    S.sel.clear();
    S.bulkTo = '';
    await loadAccounts();
    if (S.openId) await loadDetail(S.openId);
    render();
    toast(d.changed === 1 ? `1 conta movida para ${LABEL[to]}` : `${d.changed} contas movidas para ${LABEL[to]}`);
  } catch (e) {
    toast(e.message);
  }
}

async function checkNow() {
  const a = current();
  if (!a) return;
  try {
    const d = await api(`/api/accounts/${a.id}/check`, { method: 'POST', body: {} });
    a.last_check = d.last_check;
    render();
    toast(`Verificação registrada para ${a.code}`);
  } catch (e) {
    toast(e.message);
  }
}

async function saveInline(field, value) {
  const a = current();
  if (!a) return;
  let body;
  if (field === 'price') {
    const c = parseCents(value);
    if (Number.isNaN(c)) return toast('Valor pago inválido. Use, por exemplo, 45,90');
    if (c === a.price_cents) return;
    body = { price_cents: c };
  } else {
    if ((value || '').trim() === (a[field] || '')) return;
    body = { [field]: value };
  }
  try {
    const d = await api(`/api/accounts/${a.id}`, { method: 'PATCH', body });
    replaceAccount(d.account);
    if (S.openId === a.id) S.detail = d;
    delete S.drafts[field];
    render();
    if (d.dolphin_error) toast(`Salvo, mas Dolphin falhou: ${d.dolphin_error}`);
    else toast('Salvo');
  } catch (e) {
    toast(e.message);
  }
}

function blankForm() {
  return {
    code: '', name: '', status: 'config', phone: '', fb_email: '', fb_pass: '', mail_provider: 'Gmail',
    mail_address: '', mail_pass: '', supplier_url: '', price: '', bm: '', owner: '', proxy: '',
    browser_profile: '', page: '', ad_accounts: '0', spend_limit: '', twofa: false, notes: ''
  };
}

function openNew() {
  S.modal = { mode: 'new', form: blankForm(), err: '', saving: false };
  render();
  focusFirstField();
}

function openEdit() {
  const a = current();
  if (!a) return;
  const f = blankForm();
  for (const k of Object.keys(f)) if (k in a && a[k] !== null && k !== 'twofa') f[k] = String(a[k]);
  f.twofa = !!a.twofa;
  f.price = centsToInput(a.price_cents);
  f.fb_pass = '';
  f.mail_pass = '';
  S.modal = { mode: 'edit', id: a.id, form: f, err: '', saving: false, hasFb: !!a.has_fb_pass, hasMail: !!a.has_mail_pass };
  render();
  focusFirstField();
}

function focusFirstField() {
  const el = app.querySelector('[data-k="f-name"]');
  if (el) el.focus();
}

async function saveForm() {
  const m = S.modal;
  if (!m || m.saving) return;
  const f = m.form;
  if (!f.name.trim()) {
    m.err = 'Informe o nome do perfil.';
    return render();
  }
  const cents = parseCents(f.price);
  if (Number.isNaN(cents)) {
    m.err = 'Valor pago inválido. Use, por exemplo, 45,90';
    return render();
  }
  const body = {
    name: f.name, phone: f.phone, fb_email: f.fb_email, mail_provider: f.mail_provider, mail_address: f.mail_address,
    supplier_url: f.supplier_url, price_cents: cents, bm: f.bm, owner: f.owner, proxy: f.proxy,
    browser_profile: f.browser_profile, page: f.page, ad_accounts: Number(f.ad_accounts || 0) || 0,
    spend_limit: f.spend_limit, twofa: !!f.twofa, notes: f.notes
  };
  if (f.code.trim()) body.code = f.code;
  if (f.fb_pass) body.fb_pass = f.fb_pass;
  if (f.mail_pass) body.mail_pass = f.mail_pass;
  if (m.mode === 'new') body.status = f.status;

  m.saving = true;
  m.err = '';
  render();
  try {
    const d =
      m.mode === 'new'
        ? await api('/api/accounts', { method: 'POST', body })
        : await api(`/api/accounts/${m.id}`, { method: 'PATCH', body });
    S.modal = null;
    await loadAccounts();
    if (m.mode === 'new') {
      Object.assign(S, { q: '', fStatus: '', fBm: '', fOwner: '', fSupplier: '', late: false, page: 0 });
    }
    S.openId = d.account.id;
    S.detail = d;
    S.drafts = {};
    clearReveal();
    render();
    if (d.dolphin_error) toast(`Conta criada, mas o Dolphin falhou: ${d.dolphin_error}`);
    else toast(m.mode === 'new' ? `Conta ${d.account.code} cadastrada` : 'Alterações salvas');
  } catch (e) {
    m.saving = false;
    m.err = e.message;
    render();
  }
}

async function loadAudit(more) {
  try {
    const before = more && S.audit.length ? S.audit[S.audit.length - 1].at : '';
    const d = await api(`/api/audit?limit=100${before ? `&before=${before}` : ''}`);
    S.audit = more ? S.audit.concat(d.events) : d.events;
    S.auditMore = d.more;
    S.auditLoaded = true;
    render();
  } catch (e) {
    toast(e.message);
  }
}

// ---------------------------------------------------------------- telas

function navBtn(view, icon, label, count) {
  return `<button class="nav ${S.view === view ? 'on' : ''}" type="button" data-act="view" data-view="${view}" ${S.view === view ? 'aria-current="page"' : ''}>
    ${icon}<span>${label}</span>${count !== undefined ? `<span class="count">${count}</span>` : ''}</button>`;
}

function renderSide() {
  return `<aside class="side">
  <div class="brand"><div class="brand-mark">${ICON.grid}</div><div><strong>Central de Contas</strong><span>Facebook Ads</span></div></div>
  <nav class="nav-list" aria-label="Seções">
    ${navBtn('contas', ICON.users, 'Contas', S.accounts.length)}
    ${navBtn('fornecedores', ICON.chart, 'Fornecedores')}
    ${navBtn('aquecimento', ICON.bulb, 'Aquecimento')}
    ${navBtn('auditoria', ICON.clock, 'Auditoria')}
    ${navBtn('integracoes', ICON.plug, 'Integrações')}
  </nav>
  <div class="side-foot">
    <div class="side-cf">${ICON.shield}<span>Cloudflare Access</span></div>
    <span class="side-email">${esc(S.me)}</span>
    <a class="side-out" href="/cdn-cgi/access/logout">Sair</a>
  </div>
</aside>`;
}

function chip(status) {
  return `<span class="chip st-${esc(status)}"><i></i>${esc(LABEL[status] || status)}</span>`;
}

function renderKpis(now) {
  const count = (k) => S.accounts.filter((a) => a.status === k).length;
  const noFilter = !S.fStatus && !S.late;
  const cards = [{ key: '', label: 'Total', n: S.accounts.length, cls: 'st-total', on: noFilter, sub: 'perfis cadastrados' }]
    .concat(STATUS.map((s) => ({ key: s.key, label: s.label, n: count(s.key), cls: `st-${s.key}`, on: S.fStatus === s.key, sub: s.sub })))
    .concat([{ key: '__late', label: 'Verificação atrasada', n: S.accounts.filter((a) => isLate(a, now)).length, cls: 'st-late', on: S.late, sub: 'sem checar há 3+ dias' }]);
  return `<div class="kpis">${cards
    .map(
      (c) => `<button class="kpi ${c.on ? 'on' : ''}" type="button" data-act="kpi" data-key="${c.key}" aria-pressed="${c.on}">
      <span class="kpi-label"><span class="dot ${c.cls}"></span>${c.label}</span>
      <span class="kpi-n">${c.n}</span><span class="kpi-sub">${c.sub}</span></button>`
    )
    .join('')}</div>`;
}

function filtered(now) {
  const q = S.q.trim().toLowerCase();
  return S.accounts.filter((a) => {
    if (S.fStatus && a.status !== S.fStatus) return false;
    if (S.fBm && (S.fBm === '__none' ? a.bm : a.bm !== S.fBm)) return false;
    if (S.fOwner && a.owner !== S.fOwner) return false;
    if (S.fSupplier && supOf(a) !== S.fSupplier) return false;
    if (S.late && !isLate(a, now)) return false;
    if (q) {
      const hay = [a.code, a.name, a.fb_email, a.mail_address, a.proxy, a.bm, a.owner, supOf(a), a.phone].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderList(now) {
  const list = filtered(now);
  const pages = Math.max(1, Math.ceil(list.length / PER_PAGE));
  S.page = Math.min(S.page, pages - 1);
  const slice = list.slice(S.page * PER_PAGE, S.page * PER_PAGE + PER_PAGE);
  const allChecked = slice.length > 0 && slice.every((a) => S.sel.has(a.id));
  const bms = uniq(S.accounts.map((a) => a.bm));
  const owners = uniq(S.accounts.map((a) => a.owner));
  const hasFilter = S.q || S.fStatus || S.fBm || S.fOwner || S.fSupplier || S.late;
  const opt = (v, label, cur) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(label)}</option>`;

  const rows = slice
    .map(
      (a) => `<tr class="${a.id === S.openId ? 'open' : ''}">
      <td><input type="checkbox" data-act="sel" data-id="${a.id}" ${S.sel.has(a.id) ? 'checked' : ''} aria-label="Selecionar ${esc(a.code)}"></td>
      <th scope="row"><div class="cell-2"><button class="lnk" type="button" data-act="open" data-id="${a.id}">${esc(a.name)}</button><small>${esc(a.code)}</small></div></th>
      <td><div class="cell-2">${chip(a.status)}${
        a.ad_problems ? `<small class="late">${a.ad_problems === 1 ? '1 conta de anúncio com problema' : `${a.ad_problems} contas de anúncio com problema`}</small>` : ''
      }</div></td>
      <td>${esc(a.bm || 'Sem BM')}</td>
      <td>${esc(a.proxy || '—')}</td>
      <td>${esc(a.owner || '—')}</td>
      <td>${esc(warmTxt(a, now))}</td>
      <td><span class="${isLate(a, now) ? 'late' : ''}">${esc(ago(a.last_check || a.created_at))}</span></td>
    </tr>`
    )
    .join('');

  const from = list.length ? S.page * PER_PAGE + 1 : 0;
  const to = S.page * PER_PAGE + slice.length;
  const range = list.length
    ? `Mostrando ${from}–${to} de ${list.length}${list.length === S.accounts.length ? ' contas' : ' (filtradas)'}`
    : '0 contas';

  return `<section class="card list" aria-label="Lista de contas">
  <div class="toolbar">
    <label class="search"><span class="sr">Buscar contas</span>${ICON.search}
      <input class="in" type="search" data-k="q" data-model="q" value="${esc(S.q)}" placeholder="Buscar nome, código, e-mail, proxy ou fornecedor"></label>
    <label class="sel"><span class="sr">Business Manager</span>
      <select class="in" data-model="fBm">${opt('', 'Todos os BMs', S.fBm)}${bms.map((b) => opt(b, b, S.fBm)).join('')}${opt('__none', 'Sem BM', S.fBm)}</select></label>
    <label class="sel"><span class="sr">Responsável</span>
      <select class="in" data-model="fOwner">${opt('', 'Todos os responsáveis', S.fOwner)}${owners.map((o) => opt(o, o, S.fOwner)).join('')}</select></label>
    ${S.fSupplier ? `<button class="btn soft" type="button" data-act="clear-sup" aria-label="Remover filtro de fornecedor ${esc(S.fSupplier)}"><span>Fornecedor: ${esc(S.fSupplier)}</span>${ICON.x}</button>` : ''}
    ${hasFilter ? `<button class="btn" type="button" data-act="clear-filters">${ICON.x}Limpar filtros</button>` : ''}
  </div>
  ${
    S.sel.size
      ? `<div class="bulk"><strong>${S.sel.size === 1 ? '1 conta selecionada' : `${S.sel.size} contas selecionadas`}</strong>
    <label><span>Mover para</span><select class="in" data-model="bulkTo">${opt('', 'Escolha o status', S.bulkTo)}${STATUS.map((s) => opt(s.key, s.label, S.bulkTo)).join('')}</select></label>
    <button class="btn pri" type="button" data-act="bulk-apply" ${S.bulkTo ? '' : 'disabled'}>Aplicar</button>
    <button class="btn" type="button" data-act="bulk-clear">Limpar seleção</button></div>`
      : ''
  }
  <div class="tbl"><table class="t">
    <thead><tr>
      <th scope="col" style="width:4%"><input type="checkbox" data-act="sel-all" ${allChecked ? 'checked' : ''} aria-label="Selecionar as contas desta página"></th>
      <th scope="col" style="width:22%">Conta</th>
      <th scope="col" style="width:15%">Status</th>
      <th scope="col" style="width:14%">Business Manager</th>
      <th scope="col" style="width:14%">Proxy</th>
      <th scope="col" style="width:10%">Responsável</th>
      <th scope="col" style="width:11%">Aquecimento</th>
      <th scope="col" style="width:10%">Verificada</th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table>
  ${
    !S.accounts.length
      ? `<div class="empty"><span>Nenhuma conta cadastrada ainda.</span><button class="btn pri" type="button" data-act="new">${ICON.plus}Cadastrar a primeira conta</button></div>`
      : !list.length
        ? '<div class="empty">Nenhuma conta com esses filtros.</div>'
        : ''
  }
  </div>
  <div class="foot"><span>${range}</span><div class="pager"><span>Página ${S.page + 1} de ${pages}</span>
    <button class="ib" type="button" data-act="prev" ${S.page === 0 ? 'disabled' : ''} aria-label="Página anterior">${ICON.left}</button>
    <button class="ib" type="button" data-act="next" ${S.page >= pages - 1 ? 'disabled' : ''} aria-label="Próxima página">${ICON.right}</button></div></div>
</section>`;
}

function credRow(a, field, label) {
  const info = FIELD_INFO[field];
  const what = field === 'mail_address' ? `e-mail${a.mail_provider && a.mail_provider !== 'Outro' ? ` do ${a.mail_provider}` : ''}` : info.what;
  let shown;
  let has;
  if (info.secret) {
    has = !!(field === 'fb_pass' ? a.has_fb_pass : a.has_mail_pass);
    shown = S.reveal[field] !== undefined ? S.reveal[field] : has ? '••••••••••••' : 'Não cadastrada';
  } else {
    has = !!a[field];
    shown = a[field] || 'Não cadastrado';
  }
  const revealed = S.reveal[field] !== undefined;
  const copied = S.copied === field;
  const off = has ? '' : 'disabled';
  return `<div class="cred ${copied ? 'ok' : ''}">
    <div class="cred-txt"><small>${label}</small><span class="${has ? '' : 'muted'}">${esc(shown)}</span></div>
    ${info.secret ? `<button class="ib" type="button" data-act="reveal" data-field="${field}" ${off} aria-pressed="${revealed}" aria-label="${revealed ? 'Ocultar' : 'Mostrar'} ${esc(what)}" title="${revealed ? 'Ocultar' : 'Mostrar por 30 segundos'}">${revealed ? ICON.eyeOff : ICON.eye}</button>` : ''}
    <button class="ib" type="button" data-act="copy" data-field="${field}" ${off} aria-label="Copiar ${esc(what)}" title="Copiar ${esc(what)}">${copied ? ICON.ok : ICON.copy}</button>
  </div>`;
}

function renderDrawer(now) {
  const a = current();
  if (!a) return '';
  const d = S.detail && S.detail.account.id === a.id ? S.detail : null;
  const prov = a.mail_provider || 'Outro';
  const draft = (k, v) => (k in S.drafts ? S.drafts[k] : v);
  const hist = d
    ? d.history
        .map(
          (h) => `<li><span class="dot st-${esc(h.to_status)}"></span><div>
          <strong>${esc(h.from_status ? LABEL[h.from_status] : 'Nova conta')} → ${esc(LABEL[h.to_status])}</strong>
          <span>${esc(h.reason || 'Sem motivo informado')}</span><small>${esc(h.actor)} · ${fmtDT(h.at)}</small></div></li>`
        )
        .join('')
    : '<li class="muted">Carregando…</li>';
  const access =
    d && d.access.length
      ? `<ul class="hist">${d.access
          .slice(0, 5)
          .map(
            (l) => `<li><span class="dot st-total"></span><div><strong>${l.action === 'copy' ? 'Copiou' : 'Visualizou'} ${l.field === 'fb_pass' ? 'senha do Facebook' : 'senha do e-mail'}</strong>
            <small>${esc(l.actor)} · ${fmtDT(l.at)}</small></div></li>`
          )
          .join('')}</ul>`
      : '<span class="muted" style="font-size:13px">Ninguém usou as senhas desta conta ainda.</span>';
  const supUrl = a.supplier_url || '';

  return `<aside class="card drawer" aria-label="Detalhes da conta">
  <div class="d-head">
    <div class="d-title"><small>${esc(a.code)} · cadastrada em ${fmtDate(a.created_at)}</small><h2>${esc(a.name)}</h2>${chip(a.status)}</div>
    <div class="d-actions">
      <button class="ib" type="button" data-act="edit" aria-label="Editar conta" title="Editar">${ICON.edit}</button>
      <button class="ib" type="button" data-act="close" aria-label="Fechar detalhes">${ICON.x}</button>
    </div>
  </div>

  <div class="sec">
    <div class="cap-row"><h3 class="cap">Acesso rápido</h3><span>Uso de senhas fica na auditoria</span></div>
    <div class="grp"><span class="grp-title">Facebook</span>${credRow(a, 'fb_email', 'E-mail de login')}${credRow(a, 'fb_pass', 'Senha')}</div>
    <div class="grp"><span class="grp-title">E-mail · ${esc(prov)}</span>${credRow(a, 'mail_address', 'Endereço')}${credRow(a, 'mail_pass', 'Senha')}</div>
  </div>

  <div class="sec">
    <h3 class="cap">Mudar status</h3>
    <label><span class="sr">Motivo da mudança</span><input class="in" data-k="reason" data-model="reason" value="${esc(S.reason)}" placeholder="Motivo (fica no histórico)" maxlength="300"></label>
    <div class="moves">${STATUS.map(
      (s) => `<button class="sb ${s.key === a.status ? `on st-${s.key}` : ''}" type="button" data-act="move" data-to="${s.key}" ${s.key === a.status ? 'disabled aria-pressed="true"' : 'aria-pressed="false"'}>${s.label}</button>`
    ).join('')}</div>
  </div>

  <div class="sec">
    <h3 class="cap">Fornecedor</h3>
    <div class="sup-grid">
      <label class="fld">Link<input class="in" data-k="i-supplier_url" data-inline="supplier_url" value="${esc(draft('supplier_url', supUrl))}" placeholder="Cole aqui o link" maxlength="500"></label>
      <label class="fld">Valor pago (R$)<input class="in" data-k="i-price" data-inline="price" inputmode="decimal" value="${esc(draft('price', centsToInput(a.price_cents)))}" placeholder="0,00" style="text-align:right"></label>
    </div>
    <div class="sup-info"><span>Agrupado como <strong>${esc(supOf(a))}</strong></span>
      ${supUrl ? `<a href="${esc(hrefOf(supUrl))}" target="_blank" rel="noopener noreferrer"><strong style="color:inherit">Abrir link</strong></a>` : ''}
      <button class="lnk blue" type="button" data-act="view" data-view="fornecedores">Ver análise do fornecedor</button></div>
  </div>

  <div class="sec">
    <h3 class="cap">Ambiente</h3>
    <dl class="dl">
      <dt>Proxy</dt><dd>${esc(a.proxy || '—')}</dd>
      <dt>Navegador</dt><dd>${esc(a.browser_profile || '—')}</dd>
      <dt>Dolphin</dt><dd>${a.dolphin_profile_id
        ? `<span class="good">Perfil ${esc(a.dolphin_profile_id)}</span>`
        : '<span class="muted">Sem perfil</span>'}</dd>
      <dt>Telefone</dt><dd>${esc(a.phone || '—')}</dd>
      <dt>2FA</dt><dd><span class="${a.twofa ? '' : 'late'}">${a.twofa ? 'Ativo' : 'Pendente'}</span></dd>
      <dt>Verificada</dt><dd><span class="${isLate(a, now) ? 'late' : ''}">${esc(ago(a.last_check || a.created_at))} · ${fmtDT(a.last_check || a.created_at)}</span></dd>
    </dl>
    <button class="btn" type="button" data-act="check" style="align-self:flex-start">${ICON.check}Marcar como verificada agora</button>
    ${!a.dolphin_profile_id ? `<button class="btn" type="button" data-act="dolphin-create" data-id="${a.id}" style="align-self:flex-start" ${S.busy ? 'disabled' : ''}>${busyTxt('dolphin-create', 'Criar perfil no Dolphin', 'Criando…')}</button>` : ''}
  </div>

  ${renderDrawerWarmup(a)}

  <div class="sec">
    <div class="cap-row"><h3 class="cap">Contas de anúncio (Meta)</h3><span>Atualiza a cada 10 min</span></div>
    ${
      !d
        ? '<span class="muted" style="font-size:13px">Carregando…</span>'
        : d.ad_accounts && d.ad_accounts.length
          ? `<ul class="ads">${d.ad_accounts
              .map(
                (x) => `<li><div><strong>${esc(x.name || x.id)}</strong><small>${esc(x.id)}${x.reason_label ? ` · ${esc(x.reason_label)}` : ''}</small></div>
                <span class="chip ${AD_CHIP[x.status_level]}"><i></i>${esc(x.status_label)}</span></li>`
              )
              .join('')}</ul>`
          : `<span class="muted" style="font-size:13px">Nenhuma conta de anúncio vinculada.</span>
             <button class="lnk blue" type="button" data-act="view" data-view="integracoes" style="align-self:flex-start">Vincular em Integrações</button>`
    }
  </div>

  <div class="sec">
    <h3 class="cap">Anúncios</h3>
    <dl class="dl">
      <dt>Business Manager</dt><dd>${esc(a.bm || 'Ainda não vinculado')}</dd>
      <dt>Contas de anúncio</dt><dd>${a.ad_accounts ? `${a.ad_accounts} ${a.ad_accounts > 1 ? 'contas' : 'conta'}` : 'Nenhuma'}</dd>
      <dt>Página</dt><dd>${esc(a.page || 'Nenhuma')}</dd>
      <dt>Limite de gasto</dt><dd>${esc(a.spend_limit || '—')}</dd>
      <dt>Aquecimento</dt><dd>${esc(warmTxt(a, now))}</dd>
      <dt>Responsável</dt><dd>${esc(a.owner || '—')}</dd>
    </dl>
  </div>

  <div class="sec">
    <label class="fld"><span class="cap">Notas</span>
      <textarea class="in" rows="3" data-k="i-notes" data-inline="notes" maxlength="5000" placeholder="Observações da equipe sobre esta conta">${esc(draft('notes', a.notes || ''))}</textarea></label>
  </div>

  <div class="sec"><h3 class="cap">Histórico de status</h3><ol class="hist">${hist}</ol></div>
  <div class="sec"><h3 class="cap">Uso das senhas</h3>${d ? access : '<span class="muted">Carregando…</span>'}</div>
</aside>`;
}

// ---------------------------------------------------------------- aquecimento

async function loadWarmupPlans() {
  try {
    const d = await api('/api/warmup/plans');
    S.warmupPlans = d.plans;
    S.warmupLoaded = true;
  } catch { /* ok */ }
}

async function loadAgentStatus() {
  try {
    const d = await api('/api/warmup/agent-status');
    S.agentOnline = d.online;
    S.agentLastHB = d.last_heartbeat;
  } catch { /* ok */ }
}

function planForAccount(accountId) {
  return S.warmupPlans.find(p => p.account_id === accountId && ['pending', 'running', 'paused'].includes(p.status));
}

function donePlanForAccount(accountId) {
  return S.warmupPlans.find(p => p.account_id === accountId && p.status === 'done');
}

const PHASE_LABELS = {
  warm_profile: 'Perfil',
  create_page: 'Criar Página',
  warm_page: 'Aquecer Página',
  create_bm: 'Criar BM',
  done: 'Concluído'
};

function renderDrawerWarmup(a) {
  const plan = planForAccount(a.id);
  const done = donePlanForAccount(a.id);
  let body;
  if (plan) {
    const phaseLbl = PHASE_LABELS[plan.phase] || plan.phase;
    const pct = plan.day_total ? Math.round((plan.day_current / plan.day_total) * 100) : 0;
    const statusLbl = plan.status === 'paused' ? ' (pausado)' : '';
    body = `<div class="warm-progress">
      <div class="warm-info">
        <strong>Fase: ${esc(phaseLbl)}${statusLbl}</strong>
        <span>Dia ${plan.day_current}/${plan.day_total} · Sessão ${plan.sessions_today}/${plan.sessions_per_day}</span>
        ${plan.current_step ? `<small>${esc(plan.current_step)}</small>` : ''}
        ${plan.next_session_at ? `<small>Próxima sessão: ${fmtDT(plan.next_session_at)}</small>` : ''}
      </div>
      <div class="warm-bar"><div class="warm-fill" style="width:${pct}%"></div></div>
      <div class="warm-phases">
        ${['warm_profile', 'create_page', 'warm_page', 'create_bm'].map(ph => {
          const active = plan.phase === ph ? 'active' : '';
          const doneC = phaseOrder(plan.phase) > phaseOrder(ph) ? 'done' : '';
          return `<span class="warm-phase ${active} ${doneC}">${esc(PHASE_LABELS[ph])}</span>`;
        }).join('')}
      </div>
      <div class="row-actions" style="margin-top:8px">
        ${plan.status === 'paused'
          ? `<button class="btn pri" type="button" data-act="warm-resume" data-id="${plan.id}" ${S.busy ? 'disabled' : ''}>Retomar</button>`
          : `<button class="btn" type="button" data-act="warm-pause" data-id="${plan.id}" ${S.busy ? 'disabled' : ''}>Pausar</button>`}
        <button class="btn" type="button" data-act="warm-cancel" data-id="${plan.id}" ${S.busy ? 'disabled' : ''}>Cancelar</button>
      </div>
    </div>`;
  } else if (done) {
    body = `<p class="ok-line">${ICON.check}<span>Pronto para anunciar · concluído em ${fmtDate(done.finished_at)}</span></p>`;
  } else {
    body = `<button class="btn pri" type="button" data-act="warm-start" data-id="${a.id}" ${S.busy || !a.dolphin_profile_id ? 'disabled' : ''}>${ICON.bulb}Iniciar aquecimento</button>
    ${!a.dolphin_profile_id ? '<small class="muted">Crie o perfil no Dolphin antes</small>' : ''}`;
  }
  return `<div class="sec">
    <h3 class="cap">Aquecimento</h3>
    ${body}
  </div>`;
}

function phaseOrder(phase) {
  return { warm_profile: 0, create_page: 1, warm_page: 2, create_bm: 3, done: 4 }[phase] || 0;
}

function openWarmModal(accountId) {
  const a = S.accounts.find(x => x.id === accountId);
  if (!a) return;
  S.warmModal = {
    account_id: accountId,
    day_total: 7,
    sessions_per_day: 2,
    session_duration: '30-45',
    interval_hours: 4,
    page_name: a.page_name || '',
    page_category: a.page_category || '',
    bm_name: a.bm_name || a.bm || '',
    err: '',
    saving: false
  };
  render();
}

async function saveWarmup() {
  const m = S.warmModal;
  if (!m || m.saving) return;
  const minMax = { '15-30': [900000, 1800000], '30-45': [1800000, 2700000], '45-60': [2700000, 3600000] };
  const [minMs, maxMs] = minMax[m.session_duration] || [1800000, 2700000];

  m.saving = true;
  m.err = '';
  render();
  try {
    await api('/api/warmup/plans', {
      method: 'POST',
      body: {
        account_id: m.account_id,
        day_total: m.day_total,
        sessions_per_day: m.sessions_per_day,
        session_min_ms: minMs,
        session_max_ms: maxMs,
        interval_hours: m.interval_hours,
        page_name: m.page_name || null,
        page_category: m.page_category || null,
        bm_name: m.bm_name || null
      }
    });
    // save page/bm fields to account too
    if (m.page_name || m.page_category || m.bm_name) {
      await api(`/api/accounts/${m.account_id}`, {
        method: 'PATCH',
        body: { page_name: m.page_name || null, page_category: m.page_category || null, bm_name: m.bm_name || null }
      }).catch(() => {});
    }
    S.warmModal = null;
    await Promise.all([loadWarmupPlans(), loadAccounts()]);
    render();
    toast('Aquecimento iniciado');
  } catch (e) {
    m.saving = false;
    m.err = e.message;
    render();
  }
}

function renderWarmModal() {
  const m = S.warmModal;
  if (!m) return '';
  const a = S.accounts.find(x => x.id === m.account_id);
  const opt = (v, label, cur) => `<option value="${esc(v)}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(label)}</option>`;
  const presets = { 7: 'Perfil 1-4, Página 5-6, BM 7', 14: 'Perfil 1-7, Página 8-12, BM 13-14', 21: 'Perfil 1-10, Página 11-18, BM 19-21' };
  return `<div class="overlay"><form class="dialog" id="warm-form" aria-label="Iniciar aquecimento" novalidate>
  <div class="dialog-head"><div><h2>Iniciar aquecimento</h2><p>${a ? `${esc(a.code)} · ${esc(a.name)}` : ''}</p></div>
    <button class="ib" type="button" data-act="warm-close" aria-label="Fechar">${ICON.x}</button></div>
  <div class="form-grid">
    <label class="fld">Cronograma<select class="in" data-wf="day_total">${opt(7, '7 dias (padrão)', m.day_total)}${opt(14, '14 dias (recomendado)', m.day_total)}${opt(21, '21 dias (seguro)', m.day_total)}</select></label>
    <label class="fld">Sessões/dia<select class="in" data-wf="sessions_per_day">${opt(1, '1', m.sessions_per_day)}${opt(2, '2 (recomendado)', m.sessions_per_day)}${opt(3, '3', m.sessions_per_day)}</select></label>
    <label class="fld">Duração<select class="in" data-wf="session_duration">${opt('15-30', '15-30 min', m.session_duration)}${opt('30-45', '30-45 min (recomendado)', m.session_duration)}${opt('45-60', '45-60 min', m.session_duration)}</select></label>
    <label class="fld">Intervalo entre sessões<select class="in" data-wf="interval_hours">${[2, 3, 4, 5, 6, 8].map(h => opt(h, `${h} horas`, m.interval_hours)).join('')}</select></label>
    <span class="grp-h">Dados da página e BM</span>
    <label class="fld">Nome da página<input class="in" data-wf="page_name" value="${esc(m.page_name)}" placeholder="Ex.: Restaurante do João"></label>
    <label class="fld">Categoria<input class="in" data-wf="page_category" value="${esc(m.page_category)}" placeholder="Ex.: Restaurante, Loja Online"></label>
    <label class="fld">Nome do BM<input class="in" data-wf="bm_name" value="${esc(m.bm_name)}" placeholder="Ex.: Agência XYZ"></label>
    <div class="full" style="background:var(--bg);border-radius:8px;padding:12px;font-size:13px;color:var(--muted)">
      <strong style="color:var(--text)">Cronograma:</strong> ${esc(presets[m.day_total] || '')}
    </div>
    ${m.err ? `<p class="form-err" role="alert">${esc(m.err)}</p>` : ''}
  </div>
  <div class="dialog-foot"><button class="btn" type="button" data-act="warm-close">Cancelar</button>
    <button class="btn pri" type="submit" ${m.saving ? 'disabled' : ''}>${m.saving ? 'Iniciando…' : 'Iniciar aquecimento'}</button></div>
</form></div>`;
}

function renderAquecimento() {
  if (!S.warmupLoaded) {
    loadWarmupPlans().then(() => render());
    loadAgentStatus().then(() => render());
    return '<header class="page-head"><div><h1>Aquecimento</h1></div></header><div class="card empty">Carregando…</div>';
  }
  const active = S.warmupPlans.filter(p => ['pending', 'running'].includes(p.status));
  const paused = S.warmupPlans.filter(p => p.status === 'paused');
  const done = S.warmupPlans.filter(p => p.status === 'done');
  const failed = S.warmupPlans.filter(p => p.status === 'failed');

  const planRow = (p) => {
    const phaseLbl = PHASE_LABELS[p.phase] || p.phase;
    const pct = p.day_total ? Math.round((p.day_current / p.day_total) * 100) : 0;
    return `<tr>
      <td><button class="lnk" type="button" data-act="open" data-id="${p.account_id}">${esc(p.account_code || '?')} · ${esc(p.account_name || '—')}</button></td>
      <td>${esc(phaseLbl)}</td>
      <td>Dia ${p.day_current}/${p.day_total}</td>
      <td><div class="warm-bar sm"><div class="warm-fill" style="width:${pct}%"></div></div></td>
      <td>${p.current_step ? esc(p.current_step) : p.status === 'paused' ? 'Pausado' : '—'}</td>
      <td>${p.next_session_at ? fmtDT(p.next_session_at) : '—'}</td>
      <td class="row-actions">
        ${p.status === 'paused'
          ? `<button class="btn" type="button" data-act="warm-resume" data-id="${p.id}" ${S.busy ? 'disabled' : ''}>Retomar</button>`
          : `<button class="btn" type="button" data-act="warm-pause" data-id="${p.id}" ${S.busy ? 'disabled' : ''}>Pausar</button>`}
        <button class="btn" type="button" data-act="warm-cancel" data-id="${p.id}" ${S.busy ? 'disabled' : ''}>Cancelar</button>
      </td>
    </tr>`;
  };

  return `<header class="page-head"><div><h1>Aquecimento</h1>
    <p>Aquecimento automatizado de perfis via Dolphin Anty. ${active.length} ativo${active.length !== 1 ? 's' : ''}, ${paused.length} pausado${paused.length !== 1 ? 's' : ''}, ${done.length} concluído${done.length !== 1 ? 's' : ''}.</p></div>
    <div class="head-actions">
      <span class="${S.agentOnline ? 'good' : 'late'}">${S.agentOnline ? 'Agente online' : 'Agente offline'}${S.agentLastHB ? ` · ${agoShort(S.agentLastHB)}` : ''}</span>
      <button class="btn" type="button" data-act="warm-refresh" ${S.busy ? 'disabled' : ''}>${ICON.refresh}Atualizar</button>
    </div></header>
  ${active.length || paused.length ? `<section class="card" aria-label="Planos ativos">
    <div class="card-head"><div><h2>Ativos</h2></div></div>
    <div class="tbl"><table class="t">
      <thead><tr><th>Conta</th><th>Fase</th><th>Progresso</th><th style="width:15%"></th><th>Passo</th><th>Próxima</th><th>Ações</th></tr></thead>
      <tbody>${[...active, ...paused].map(planRow).join('')}</tbody>
    </table></div>
  </section>` : '<div class="card empty">Nenhum aquecimento ativo. Inicie um pela tela de detalhes de uma conta.</div>'}
  ${failed.length ? `<section class="card" aria-label="Falhas">
    <div class="card-head"><div><h2>Com falha</h2></div></div>
    <div class="tbl"><table class="t">
      <thead><tr><th>Conta</th><th>Fase</th><th>Erro</th><th>Quando</th></tr></thead>
      <tbody>${failed.map(p => `<tr>
        <td><button class="lnk" type="button" data-act="open" data-id="${p.account_id}">${esc(p.account_code || '?')}</button></td>
        <td>${esc(PHASE_LABELS[p.phase] || p.phase)}</td>
        <td class="late">${esc(p.error || 'Erro desconhecido')}</td>
        <td>${fmtDT(p.finished_at || p.created_at)}</td>
      </tr>`).join('')}</tbody>
    </table></div>
  </section>` : ''}
  ${done.length ? `<section class="card" aria-label="Concluídos">
    <div class="card-head"><div><h2>Concluídos</h2></div></div>
    <div class="tbl"><table class="t">
      <thead><tr><th>Conta</th><th>Duração</th><th>Concluído em</th></tr></thead>
      <tbody>${done.slice(0, 50).map(p => `<tr>
        <td><button class="lnk" type="button" data-act="open" data-id="${p.account_id}">${esc(p.account_code || '?')} · ${esc(p.account_name || '—')}</button></td>
        <td>${p.day_total} dias</td>
        <td>${fmtDate(p.finished_at)}</td>
      </tr>`).join('')}</tbody>
    </table></div>
  </section>` : ''}`;
}

function renderContas(now) {
  return `<header class="page-head"><div><h1>Contas do Facebook</h1><p>Status, acessos e histórico de cada perfil usado nos anúncios.</p></div>
    <button class="btn pri" type="button" data-act="new">${ICON.plus}Nova conta</button></header>
  ${renderKpis(now)}
  <div class="split">${renderList(now)}${renderDrawer(now)}</div>`;
}

function supplierStats() {
  const blank = (name) => ({ name, n: 0, ativas: 0, preparo: 0, bloq: 0, inat: 0, lifeSum: 0, lifeN: 0, last: 0, priced: 0, spent: 0, mature: 0, lost: 0 });
  const map = new Map();
  const tot = blank('Todos');
  const add = (g, a) => {
    const price = a.price_cents ?? null;
    g.n++;
    if (price !== null) {
      g.priced++;
      g.spent += price;
    }
    if (a.status === 'pronta' || a.status === 'anunciando') g.ativas++;
    else if (a.status === 'config' || a.status === 'aquecendo') g.preparo++;
    else if (a.status === 'bloqueada') {
      g.bloq++;
      if (price !== null) g.lost += price;
      if (a.blocked_at) {
        g.lifeSum += (a.blocked_at - a.created_at) / DAY;
        g.lifeN++;
      }
    } else g.inat++;
    if (price !== null && a.status !== 'config' && a.status !== 'aquecendo') g.mature += price;
    g.last = Math.max(g.last, a.created_at);
  };
  for (const a of S.accounts) {
    const k = supOf(a);
    if (!map.has(k)) map.set(k, blank(k));
    add(map.get(k), a);
    add(tot, a);
  }
  const shape = (g) => ({
    ...g,
    href: g.name === NO_SUP || g.name === 'Todos' ? '' : hrefOf(g.name),
    rateN: g.n ? g.bloq / g.n : 0,
    rate: `${pct(g.bloq, g.n)}%`,
    activeN: g.n ? g.ativas / g.n : 0,
    lifeAvg: g.lifeN ? g.lifeSum / g.lifeN : 0,
    life: g.lifeN ? `${Math.round(g.lifeSum / g.lifeN)} dias` : '—',
    avg: g.priced ? brl(g.spent / g.priced) : '—',
    spentTxt: g.priced ? brlInt(g.spent) : '—',
    costN: g.priced && g.ativas ? g.mature / g.ativas : null,
    cost: g.priced && g.ativas ? brl(g.mature / g.ativas) : '—',
    mix: `${g.ativas} ${g.ativas === 1 ? 'ativa' : 'ativas'} · ${g.preparo} em preparo · ${g.inat} ${g.inat === 1 ? 'inativa' : 'inativas'}`,
    rateCls: '',
    costCls: ''
  });
  const rows = [...map.values()].map(shape).sort((x, y) => y.rateN - x.rateN || y.n - x.n);
  const total = shape(tot);
  const insights = [];
  let tip = '';
  const elig = rows.filter((g) => g.n >= 5 && g.name !== NO_SUP);
  if (elig.length) {
    const worst = elig.reduce((m, g) => (g.rateN > m.rateN ? g : m));
    const best = elig.reduce((m, g) => (g.activeN > m.activeN ? g : m));
    const fastPool = elig.filter((g) => g.lifeN >= 2);
    const costPool = elig.filter((g) => g.costN !== null);
    if (worst.bloq) {
      worst.rateCls = 'late';
      insights.push({
        title: 'Mais bloqueios', color: '#c8322b', name: worst.name,
        text: `${worst.rate} das contas bloqueadas (${worst.bloq} de ${worst.n}), ${pct(worst.bloq, total.bloq)}% de todos os bloqueios.${worst.lost ? ` ${brlInt(worst.lost)} pagos em contas que bloquearam.` : ''}`
      });
    }
    if (fastPool.length) {
      const fast = fastPool.reduce((m, g) => (g.lifeAvg < m.lifeAvg ? g : m));
      insights.push({ title: 'Bloqueia mais rápido', color: '#c8322b', name: fast.name, text: `Contas bloqueadas em média ${Math.round(fast.lifeAvg)} dias depois do cadastro.` });
    }
    insights.push({ title: 'Melhor aproveitamento', color: '#1f7a4a', name: best.name, text: `${pct(best.ativas, best.n)}% prontas ou anunciando (${best.ativas} de ${best.n}).` });
    if (costPool.length) {
      const cheap = costPool.reduce((m, g) => (g.costN < m.costN ? g : m));
      cheap.costCls = 'good';
      insights.push({ title: 'Menor custo por conta ativa', color: '#1f7a4a', name: cheap.name, text: `${cheap.cost} por conta pronta ou anunciando, pagando em média ${cheap.avg} por conta.` });
      if (worst.bloq) {
        tip =
          cheap.name !== worst.name
            ? `Para a próxima compra: ${cheap.name} entrega a conta ativa mais barata (${cheap.cost}) e ${worst.name} tem a maior taxa de bloqueio (${worst.rate}).`
            : `Para a próxima compra: ${cheap.name} tem o menor custo por conta ativa (${cheap.cost}), mesmo com a maior taxa de bloqueio (${worst.rate}).`;
      }
    } else if (worst.bloq && best.name !== worst.name) {
      tip = `Para a próxima compra: priorize ${best.name} e reavalie ${worst.name}.`;
    }
  }
  return { rows, total, insights, tip };
}

function bar(g) {
  const segs = SEG.filter((s) => g[s.key] > 0)
    .map((s) => `<span title="${esc(`${s.label}: ${g[s.key]} (${pct(g[s.key], g.n)}%)`)}" style="flex:${g[s.key]} 1 0px;background:${s.color}"></span>`)
    .join('');
  const label = SEG.map((s) => `${s.label} ${pct(g[s.key], g.n)}%`).join(', ');
  return `<div class="bar" role="img" aria-label="${esc(label)}">${segs}</div>`;
}

function renderFornecedores() {
  const { rows, total, insights, tip } = supplierStats();
  const head = `<header class="page-head"><div><h1>Fornecedores</h1><p>Calculado a partir do link e do valor pago de cada conta, agrupado pelo domínio do fornecedor.</p></div></header>`;
  if (!S.accounts.length) return `${head}<div class="card empty">Cadastre contas com o link do fornecedor para ver a análise.</div>`;
  const row = (g, foot) => `<tr>
    ${
      foot
        ? '<th scope="row">Todos os fornecedores</th>'
        : `<th scope="row"><div class="cell-2"><span style="font-weight:600;overflow-wrap:anywhere">${esc(g.name)}</span>
        <span style="display:flex;flex-wrap:wrap;gap:4px 12px;font-size:12px"><button class="lnk blue" type="button" data-act="sup-view" data-sup="${esc(g.name)}">Ver contas</button>
        ${g.href ? `<a href="${esc(g.href)}" target="_blank" rel="noopener noreferrer" style="font-weight:600">Abrir site</a>` : ''}</span></div></th>`
    }
    <td class="num">${g.n}</td>
    <td class="num">${g.bloq}</td>
    <td class="num"><span class="${g.rateCls}">${g.rate}</span></td>
    <td><div style="display:flex;flex-direction:column;gap:6px">${bar(g)}<span style="font-size:12px;font-weight:400;color:var(--muted)">${g.mix}</span></div></td>
    <td class="num">${g.life}</td>
    <td class="num">${g.avg}</td>
    <td class="num">${g.spentTxt}</td>
    <td class="num"><span class="${g.costCls}">${g.cost}</span></td>
    <td class="num">${g.last ? fmtDate(g.last) : '—'}</td>
  </tr>`;
  return `${head}
  ${insights.length ? `<div class="ins">${insights.map((i) => `<div class="ins-card"><span class="lbl"><span class="sw" style="background:${i.color}"></span>${esc(i.title)}</span><span class="name">${esc(i.name)}</span><span class="txt">${esc(i.text)}</span></div>`).join('')}</div>` : ''}
  ${tip ? `<div class="tip">${ICON.bulb}<div><strong>${esc(tip)}</strong><small>Os destaques só consideram fornecedores com 5 contas ou mais.</small></div></div>` : ''}
  <section class="card" aria-label="Comparativo de fornecedores">
    <div class="legend"><strong>Distribuição das contas</strong>${SEG.map((s) => `<span><span class="sw" style="background:${s.color}"></span>${s.key === 'ativas' ? 'Ativas (prontas + anunciando)' : s.key === 'preparo' ? 'Em preparo (configuração + aquecimento)' : s.label}</span>`).join('')}</div>
    <div class="tbl"><table class="t wide">
      <thead><tr>
        <th scope="col" style="width:16%">Fornecedor</th>
        <th scope="col" class="num" style="width:5%">Contas</th>
        <th scope="col" class="num" style="width:7%">Bloqueadas</th>
        <th scope="col" class="num" style="width:7%">Taxa de bloqueio</th>
        <th scope="col" style="width:19%">Distribuição</th>
        <th scope="col" class="num" style="width:8%">Vida até bloqueio</th>
        <th scope="col" class="num" style="width:8%">Valor médio</th>
        <th scope="col" class="num" style="width:9%">Investido</th>
        <th scope="col" class="num" style="width:11%">Custo por conta ativa</th>
        <th scope="col" class="num" style="width:10%">Última compra</th>
      </tr></thead>
      <tbody>${rows.map((g) => row(g, false)).join('')}</tbody>
      <tfoot>${row(total, true)}</tfoot>
    </table></div>
    <p class="note">Custo por conta ativa = valor pago pelas contas que já saíram do preparo ÷ contas prontas ou anunciando hoje. Contas sem valor informado ficam fora dos cálculos de valor.</p>
  </section>`;
}

function renderAuditoria() {
  if (!S.auditLoaded) {
    return '<header class="page-head"><div><h1>Auditoria</h1></div></header><div class="card empty">Carregando…</div>';
  }
  const rows = S.audit
    .map((e) => {
      const action =
        e.kind === 'status'
          ? `<div class="change">${e.from_status ? chip(e.from_status) : '<span class="chip st-total"><i></i>Nova conta</span>'}<span aria-hidden="true" class="muted">→</span><span class="sr">para</span>${chip(e.to_status)}</div>`
          : e.kind === 'config'
            ? `<span class="act">${ICON.gear}${esc(e.action)}</span>`
            : `<span class="act">${ICON.key}${e.action === 'copy' ? 'Copiou' : 'Visualizou'} ${e.field === 'fb_pass' ? 'senha do Facebook' : 'senha do e-mail'}</span>`;
      const conta = e.account_id
        ? `<div class="cell-2"><button class="lnk" type="button" data-act="open" data-id="${e.account_id}">${esc(e.name)}</button><small>${esc(e.code)}</small></div>`
        : '<span class="muted">Integrações</span>';
      return `<tr>
        <td style="white-space:nowrap">${fmtDT(e.at)}</td>
        <td style="overflow-wrap:anywhere">${esc(e.actor)}</td>
        <td>${conta}</td>
        <td>${action}</td>
        <td>${esc(e.kind === 'access' ? '—' : e.reason || '—')}</td>
      </tr>`;
    })
    .join('');
  return `<header class="page-head"><div><h1>Auditoria</h1><p>Mudanças de status e uso de senhas, com o e-mail do admin autenticado pelo Cloudflare Access.</p></div></header>
  <section class="card" aria-label="Registro de alterações">
    <div class="tbl"><table class="t">
      <thead><tr><th scope="col" style="width:14%">Quando</th><th scope="col" style="width:22%">Admin</th><th scope="col" style="width:20%">Conta</th><th scope="col" style="width:26%">Ação</th><th scope="col" style="width:18%">Motivo</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>${S.audit.length ? '' : '<div class="empty">Nada registrado ainda.</div>'}</div>
    ${S.auditMore ? '<div class="foot"><span></span><button class="btn" type="button" data-act="audit-more">Carregar mais</button></div>' : ''}
  </section>`;
}

// ---------------------------------------------------------------- integrações

const AD_PER_PAGE = 30;

function agoShort(t) {
  if (!t) return 'nunca';
  const m = Math.floor((Date.now() - t) / 60000);
  if (m < 1) return 'agora há pouco';
  if (m < 60) return `há ${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `há ${h} h`;
  return fmtDT(t);
}

function money(cents, currency) {
  if (cents === null || cents === undefined) return '—';
  if (!currency || currency === 'BRL') return brl(cents);
  const [i, f] = (cents / 100).toFixed(2).split('.');
  return `${esc(currency)} ${thousands(i)},${f}`;
}

async function loadIntegrations() {
  try {
    S.integ = await api('/api/integrations');
    S.integErr = '';
  } catch (e) {
    S.integErr = e.message;
  }
  if (S.view === 'integracoes') render();
}

async function integAction(key, fn, okMsg, after) {
  if (S.busy) return;
  S.busy = key;
  render();
  try {
    const r = await fn();
    if (okMsg) toast(typeof okMsg === 'function' ? okMsg(r) : okMsg);
    await Promise.all([loadIntegrations(), after ? after(r) : null]);
  } catch (e) {
    toast(e.message);
  } finally {
    S.busy = '';
    render();
  }
}

const busyTxt = (key, idle, busy) => (S.busy === key ? busy : idle);

function stepItem(n, done, title, text) {
  return `<li class="${done ? 'done' : ''}"><span class="step-n">${done ? ICON.check : n}</span><div><strong>${title}</strong><small>${text}</small></div></li>`;
}

function toggleItem(I, key, title, text) {
  return `<label class="toggle"><input type="checkbox" data-setting="${key}" ${I.settings[key] ? 'checked' : ''} ${S.busy ? 'disabled' : ''}>
    <span><strong>${title}</strong><small>${text}</small></span></label>`;
}

function renderChats() {
  if (!S.tgChats) return '';
  if (!S.tgChats.length) {
    return `<p class="note-box">Nenhum grupo encontrado ainda. Confira se o bot foi adicionado ao grupo e mande <code>/start@${esc((S.integ && S.integ.telegram.bot) || 'seu_bot')}</code> lá. Depois procure de novo.</p>`;
  }
  return `<ul class="rows">${S.tgChats
    .map(
      (c) => `<li><div class="row-main"><strong>${esc(c.title)}</strong><small>${esc(c.type)}</small></div>
      <div class="row-actions"><button class="btn pri" type="button" data-act="tg-use" data-chat="${esc(c.id)}" data-title="${esc(c.title)}" ${S.busy ? 'disabled' : ''}>Usar este</button></div></li>`
    )
    .join('')}</ul>`;
}

function renderTelegramCard(I) {
  const t = I.telegram;
  const bot = esc(t.bot || 'seu_bot');
  let body;
  if (!t.configured) {
    body = `<ol class="howto">
        <li>No Telegram, abra o <strong>@BotFather</strong>, mande <code>/newbot</code> e escolha um nome (ex.: Alertas Central).</li>
        <li>Ele responde com um token parecido com <code>123456789:AAE…</code>. Cole aqui:</li>
      </ol>
      <div class="inline-form">
        <label class="fld grow">Token do bot<input class="in mono" type="password" data-k="tg-token" data-model="tgToken" value="${esc(S.tgToken)}" autocomplete="off" spellcheck="false" placeholder="123456789:AAE…"></label>
        <button class="btn pri" type="button" data-act="tg-save" ${S.busy ? 'disabled' : ''}>${busyTxt('tg-save', 'Salvar token', 'Conferindo…')}</button>
      </div>`;
  } else if (!t.chat_id) {
    body = `<p class="ok-line">${ICON.check}<span>Bot <strong>@${bot}</strong> conectado. Falta escolher o grupo:</span></p>
      <ol class="howto">
        <li>Crie um grupo com a equipe (ou use um que já existe) e adicione o <strong>@${bot}</strong>.</li>
        <li>No grupo, mande <code>/start@${bot}</code>.</li>
        <li>Clique em <strong>Procurar grupos</strong> e escolha o grupo.</li>
      </ol>
      <div class="row-actions">
        <button class="btn pri" type="button" data-act="tg-find" ${S.busy ? 'disabled' : ''}>${busyTxt('tg-find', 'Procurar grupos', 'Procurando…')}</button>
        <button class="btn" type="button" data-act="tg-remove" ${S.busy ? 'disabled' : ''}>Trocar bot</button>
      </div>
      ${renderChats()}`;
  } else {
    body = `<p class="ok-line">${ICON.check}<span>Enviando alertas para <strong>${esc(t.chat_title)}</strong> pelo <strong>@${bot}</strong>.</span></p>
      <div class="row-actions">
        <button class="btn" type="button" data-act="tg-test" ${S.busy ? 'disabled' : ''}>${ICON.send}${busyTxt('tg-test', 'Enviar teste', 'Enviando…')}</button>
        <button class="btn" type="button" data-act="tg-find" ${S.busy ? 'disabled' : ''}>${busyTxt('tg-find', 'Trocar grupo', 'Procurando…')}</button>
        <button class="btn" type="button" data-act="tg-remove" ${S.busy ? 'disabled' : ''}>Desconectar</button>
      </div>
      ${renderChats()}`;
  }
  return `<section class="card" aria-label="Telegram">
    <div class="card-head"><div><h2>Telegram</h2><p>Os alertas chegam num grupo da equipe.</p></div></div>
    <div class="card-body">${body}
      <div class="toggles">
        ${toggleItem(I, 'alerts_enabled', 'Mandar alertas no Telegram', 'Quando uma conta de anúncio é desativada, entra em análise, tem problema de pagamento, perde o acesso ou volta a funcionar.')}
        ${toggleItem(I, 'daily_summary', 'Resumo diário às 08:00', 'Quantas contas de anúncio estão ativas, com atenção e desativadas.')}
        ${toggleItem(I, 'auto_block', 'Mover o perfil para "Bloqueada" sozinho', 'Quando todas as contas de anúncio vinculadas a um perfil forem desativadas. Fica no histórico como "Monitor automático".')}
      </div>
    </div>
  </section>`;
}

function renderMetaCard(I) {
  const rows = I.connections
    .map(
      (c) => `<li>
      <div class="row-main"><strong>${esc(c.label)}</strong>
        <small>${c.ad_count} ${c.ad_count === 1 ? 'conta' : 'contas'} de anúncio · conectado por ${esc(c.created_by)} em ${fmtDate(c.created_at)}</small>
        ${c.last_error ? `<small class="late">${esc(c.last_error)}</small>` : `<small class="good">Funcionando · verificado ${agoShort(c.last_ok_at)}</small>`}
      </div>
      <div class="row-actions">
        <button class="btn" type="button" data-act="meta-token" data-id="${c.id}" ${S.busy ? 'disabled' : ''}>Trocar token</button>
        <button class="btn" type="button" data-act="meta-remove" data-id="${c.id}" data-label="${esc(c.label)}" ${S.busy ? 'disabled' : ''}>Remover</button>
      </div></li>`
    )
    .join('');
  return `<section class="card" aria-label="Meta">
    <div class="card-head"><div><h2>Meta · Business Managers</h2><p>Um token por Business Manager. Ele só lê as contas de anúncio e fica criptografado.</p></div>
      <button class="btn pri" type="button" data-act="meta-new" ${S.busy ? 'disabled' : ''}>${ICON.plus}Conectar Business Manager</button></div>
    ${I.connections.length ? `<ul class="rows">${rows}</ul>` : '<div class="empty">Nenhum Business Manager conectado ainda.</div>'}
  </section>`;
}

function renderDolphinCard(I) {
  const d = I.dolphin || {};
  let body;
  if (!d.configured) {
    body = `<ol class="howto">
        <li>No Dolphin Anty, vá em <strong>Configurações → API</strong>.</li>
        <li>Crie um token e cole aqui:</li>
      </ol>
      <div class="inline-form">
        <label class="fld grow">Token da API<input class="in mono" type="password" data-k="dolphin-token" data-model="dolphinToken" value="${esc(S.dolphinToken)}" autocomplete="off" spellcheck="false" placeholder="eyJ…"></label>
        <button class="btn pri" type="button" data-act="dolphin-save" ${S.busy ? 'disabled' : ''}>${busyTxt('dolphin-save', 'Salvar token', 'Verificando…')}</button>
      </div>`;
  } else {
    body = `<p class="ok-line">${ICON.check}<span>Dolphin Anty conectado. Perfis são criados automaticamente ao cadastrar contas.</span></p>
      <div class="row-actions">
        <button class="btn" type="button" data-act="dolphin-test" ${S.busy ? 'disabled' : ''}>${ICON.send}${busyTxt('dolphin-test', 'Testar conexão', 'Testando…')}</button>
        <button class="btn" type="button" data-act="dolphin-remove" ${S.busy ? 'disabled' : ''}>Desconectar</button>
      </div>
      <div class="toggles">
        <label class="toggle"><input type="checkbox" data-dolphin-setting="auto_create" ${d.auto_create ? 'checked' : ''} ${S.busy ? 'disabled' : ''}>
          <span><strong>Criar perfil no Dolphin automaticamente</strong><small>Ao cadastrar uma nova conta, cria o perfil no navegador com as tags (código, nome, status, BM, responsável, fornecedor) e o proxy.</small></span></label>
      </div>`;
  }
  return `<section class="card" aria-label="Dolphin Anty">
    <div class="card-head"><div><h2>Dolphin Anty</h2><p>Cria um perfil de navegador para cada conta, com tags e proxy.</p></div></div>
    <div class="card-body">${body}</div>
  </section>`;
}

function renderAgentCard() {
  return `<section class="card" aria-label="Agente de aquecimento">
    <div class="card-head"><div><h2>Agente de aquecimento</h2><p>Roda ao lado do Dolphin Anty, aquece os perfis automaticamente.</p></div></div>
    <div class="card-body">
      <p class="${S.agentOnline ? 'ok-line' : ''}">${S.agentOnline ? ICON.check : ''}<span>${S.agentOnline ? 'Agente online' : 'Agente offline'}${S.agentLastHB ? ` · último sinal ${agoShort(S.agentLastHB)}` : ''}</span></p>
      <div class="row-actions">
        <button class="btn pri" type="button" data-act="agent-token" ${S.busy ? 'disabled' : ''}>${busyTxt('agent-token', 'Gerar novo token', 'Gerando…')}</button>
      </div>
      <details class="howto-box"><summary>Como rodar o agente</summary>
        <ol class="howto">
          <li>Instale o <strong>Node.js 20+</strong> na máquina onde o Dolphin Anty está aberto.</li>
          <li>Clone o projeto e instale: <code>npm install</code> e <code>npm install puppeteer-core</code></li>
          <li>Copie <code>agent/.env.example</code> para <code>agent/.env</code> e preencha o token gerado acima.</li>
          <li>Rode: <code>npm run warm</code></li>
        </ol>
      </details>
    </div>
  </section>`;
}

function renderAdCard(I) {
  const all = I.ad_accounts;
  const count = (lvl) => all.filter((x) => x.status_level === lvl).length;
  const list = S.onlyProblems ? all.filter((x) => x.status_level !== 'ok') : all;
  const pages = Math.max(1, Math.ceil(list.length / AD_PER_PAGE));
  S.adPage = Math.min(S.adPage || 0, pages - 1);
  const slice = list.slice(S.adPage * AD_PER_PAGE, S.adPage * AD_PER_PAGE + AD_PER_PAGE);
  const perfis = [...S.accounts].sort((a, b) => String(a.code).localeCompare(String(b.code), 'pt-BR', { numeric: true }));
  const options = (sel) =>
    `<option value="" ${sel ? '' : 'selected'}>Não vinculado</option>` +
    perfis.map((p) => `<option value="${p.id}" ${p.id === sel ? 'selected' : ''}>${esc(p.code)} · ${esc(p.name)}</option>`).join('');
  const rows = slice
    .map(
      (x) => `<tr>
      <th scope="row"><div class="cell-2"><span style="font-weight:600;overflow-wrap:anywhere">${esc(x.name || 'Sem nome')}</span><small>${esc(x.id)}${x.business_name ? ` · ${esc(x.business_name)}` : ''}</small></div></th>
      <td><div class="cell-2"><span class="chip ${AD_CHIP[x.status_level]}"><i></i>${esc(x.status_label)}</span>${x.reason_label ? `<small>${esc(x.reason_label)}</small>` : ''}</div></td>
      <td class="num">${x.spend_today === null ? '—' : money(x.spend_today, x.currency)}</td>
      <td class="num">${money(x.amount_spent, x.currency)}</td>
      <td><label><span class="sr">Perfil vinculado à conta ${esc(x.name || x.id)}</span>
        <select class="in sel-sm" data-link="${esc(x.id)}" ${S.busy ? 'disabled' : ''}>${options(x.account_id)}</select></label></td>
      <td>${esc(x.connection_label || '—')}</td>
      <td style="white-space:nowrap">${agoShort(x.status_changed_at)}</td>
    </tr>`
    )
    .join('');
  return `<section class="card" aria-label="Contas de anúncio">
    <div class="card-head"><div><h2>Contas de anúncio</h2>
      <p>${count('ok')} ativas · ${count('warn')} com atenção · ${count('bad')} desativadas${count('missing') ? ` · ${count('missing')} sem acesso` : ''}. Vincule cada uma ao perfil dela para o alerta dizer de quem é.</p></div>
      <label class="check-inline"><input type="checkbox" data-model="onlyProblems" ${S.onlyProblems ? 'checked' : ''}>Só com problema</label></div>
    ${
      all.length
        ? `<div class="tbl"><table class="t wide">
      <thead><tr>
        <th scope="col" style="width:22%">Conta de anúncio</th>
        <th scope="col" style="width:16%">Situação</th>
        <th scope="col" class="num" style="width:10%">Gasto hoje</th>
        <th scope="col" class="num" style="width:11%">Gasto total</th>
        <th scope="col" style="width:20%">Perfil</th>
        <th scope="col" style="width:12%">Conexão</th>
        <th scope="col" style="width:9%">Mudou</th>
      </tr></thead><tbody>${rows}</tbody></table>
      ${list.length ? '' : '<div class="empty">Nenhuma conta de anúncio com problema.</div>'}</div>
      <div class="foot"><span>${list.length} ${list.length === 1 ? 'conta' : 'contas'}</span><div class="pager"><span>Página ${S.adPage + 1} de ${pages}</span>
        <button class="ib" type="button" data-act="ad-prev" ${S.adPage === 0 ? 'disabled' : ''} aria-label="Página anterior">${ICON.left}</button>
        <button class="ib" type="button" data-act="ad-next" ${S.adPage >= pages - 1 ? 'disabled' : ''} aria-label="Próxima página">${ICON.right}</button></div></div>`
        : '<div class="empty">Conecte um Business Manager para ver as contas de anúncio aqui.</div>'
    }
  </section>`;
}

function renderAlertsCard(I) {
  const lvl = (k) => (['disabled', 'connection_error', 'auto_block'].includes(k) ? 'st-bloqueada' : k === 'warning' || k === 'missing' ? 'st-config' : 'st-pronta');
  return `<section class="card" aria-label="Últimos alertas">
    <div class="card-head"><div><h2>Últimos alertas</h2><p>Os 15 mais recentes, enviados ou não.</p></div></div>
    ${
      I.alerts.length
        ? `<ul class="alerts">${I.alerts
            .map(
              (a) => `<li><span class="dot ${lvl(a.kind)}"></span><div><span>${esc(a.message).replace(/\n/g, '<br>')}</span>
              <small>${fmtDT(a.at)} · ${a.sent ? 'enviado no Telegram' : `não enviado: ${esc(a.error || 'motivo desconhecido')}`}</small></div></li>`
            )
            .join('')}</ul>`
        : '<div class="empty">Nenhum alerta ainda.</div>'
    }
  </section>`;
}

function renderIntegracoes() {
  const I = S.integ;
  const hasMeta = !!(I && I.connections.length);
  const head = `<header class="page-head"><div><h1>Integrações</h1>
      <p>Confere as contas de anúncio na API oficial da Meta a cada 10 minutos e avisa no Telegram quando alguma muda de situação. Só leitura: nada é alterado na Meta.</p></div>
    ${
      I
        ? `<div class="head-actions"><span>Última verificação: ${agoShort(I.last_run && I.last_run.at)}</span>
      <button class="btn" type="button" data-act="sync" ${hasMeta && !S.busy ? '' : 'disabled'}>${ICON.refresh}${busyTxt('sync', 'Verificar agora', 'Verificando…')}</button></div>`
        : ''
    }</header>`;
  if (!I) return `${head}<div class="card empty">${S.integErr ? esc(S.integErr) : 'Carregando…'}</div>`;
  const hasTg = I.telegram.configured && !!I.telegram.chat_id;
  const linked = I.ad_accounts.filter((x) => x.account_id).length;
  return `${head}
  <ol class="steps card">
    ${stepItem(1, hasMeta, 'Conectar a Meta', hasMeta ? `${I.connections.length} Business Manager${I.connections.length > 1 ? 's' : ''} conectado${I.connections.length > 1 ? 's' : ''}` : 'Cole o token do Business Manager')}
    ${stepItem(2, hasTg, 'Conectar o Telegram', hasTg ? `Alertas em ${esc(I.telegram.chat_title)}` : 'Crie o bot e escolha o grupo')}
    ${stepItem(3, linked > 0, 'Vincular aos perfis', I.ad_accounts.length ? `${linked} de ${I.ad_accounts.length} contas de anúncio vinculadas` : 'Depois de conectar a Meta')}
  </ol>
  <div class="integ-grid">${renderMetaCard(I)}${renderTelegramCard(I)}${renderDolphinCard(I)}${renderAgentCard()}</div>
  ${renderAdCard(I)}
  ${renderAlertsCard(I)}`;
}

function renderMetaModal() {
  const m = S.metaModal;
  if (!m) return '';
  const isNew = m.mode === 'new';
  return `<div class="overlay"><form class="dialog" id="meta-form" aria-label="${isNew ? 'Conectar Business Manager' : 'Trocar token'}" novalidate>
  <div class="dialog-head"><div><h2>${isNew ? 'Conectar Business Manager' : 'Trocar token'}</h2>
    <p>${isNew ? 'O token só lê as contas de anúncio. Ele fica criptografado e nunca aparece de novo na tela.' : `Conexão: ${esc(m.label)}`}</p></div>
    <button class="ib" type="button" data-act="meta-close" aria-label="Fechar">${ICON.x}</button></div>
  <div class="form-grid">
    ${isNew ? `<label class="fld full">Nome da conexão<input class="in" data-k="m-label" data-mf="label" value="${esc(m.label)}" placeholder="Ex.: BM da agência" maxlength="80"></label>` : ''}
    <label class="fld full">Token de acesso<textarea class="in mono" rows="3" data-k="m-token" data-mf="token" autocomplete="off" spellcheck="false" placeholder="EAAB…">${esc(m.token)}</textarea></label>
    <details class="full howto-box" ${isNew ? 'open' : ''}><summary>Como gerar o token (uns 10 minutos, sem programar)</summary>
      <ol class="howto">
        <li>Em <strong>developers.facebook.com</strong> → Meus apps → <strong>Criar aplicativo</strong>. Caso de uso <strong>Criar e gerenciar anúncios com a API de Marketing</strong> e selecione o seu Business Manager. Não precisa publicar o app.</li>
        <li>Em <strong>business.facebook.com</strong> → Configurações → Usuários → <strong>Usuários do sistema</strong> → Adicionar. Nome sem espaços (ex.: ZivoMonitor) e função <strong>Funcionário (Employee)</strong>.</li>
        <li>No usuário do sistema, clique em <strong>Atribuir ativos</strong>: em Contas de anúncios, marque todas (inclusive as que clientes compartilharam com vocês) com <strong>Ver desempenho</strong>; em Apps, marque o app do passo 1 com <strong>Desenvolver app</strong>.</li>
        <li>Clique em <strong>Gerar token</strong>, escolha o app do passo 1, validade <strong>Nunca</strong> e só a permissão <code>ads_read</code>.</li>
        <li>Copie o token e cole acima. Contas de anúncio novas: é só atribuir ao mesmo usuário do sistema que o painel encontra sozinho.</li>
      </ol>
    </details>
    ${m.err ? `<p class="form-err" role="alert">${esc(m.err)}</p>` : ''}
  </div>
  <div class="dialog-foot"><button class="btn" type="button" data-act="meta-close">Cancelar</button>
    <button class="btn pri" type="submit" ${m.saving ? 'disabled' : ''}>${m.saving ? 'Conectando e verificando…' : isNew ? 'Conectar' : 'Salvar token'}</button></div>
</form></div>`;
}

async function saveMeta() {
  const m = S.metaModal;
  if (!m || m.saving) return;
  if (m.mode === 'new' && !m.label.trim()) {
    m.err = 'Dê um nome para a conexão (ex.: BM da agência).';
    return render();
  }
  if (m.token.trim().length < 20) {
    m.err = 'Cole o token completo.';
    return render();
  }
  m.saving = true;
  m.err = '';
  render();
  try {
    const r =
      m.mode === 'new'
        ? await api('/api/integrations/meta', { method: 'POST', body: { label: m.label, token: m.token.trim() } })
        : await api(`/api/integrations/meta/${m.id}/token`, { method: 'POST', body: { token: m.token.trim() } });
    S.metaModal = null;
    await Promise.all([loadIntegrations(), loadAccounts()]);
    render();
    const n = r.summary.accounts;
    toast(r.summary.failed ? 'Token salvo, mas a primeira verificação falhou. Veja o aviso na conexão.' : `Conectado: ${n} ${n === 1 ? 'conta' : 'contas'} de anúncio encontradas`);
  } catch (e) {
    m.saving = false;
    m.err = e.message;
    render();
  }
}

function field(key, label, opts = {}) {
  const f = S.modal.form;
  const cls = opts.full ? 'fld full' : 'fld';
  const attrs = `class="in${opts.mono ? ' mono' : ''}" data-k="f-${key}" data-f="${key}"`;
  if (opts.select) {
    return `<label class="${cls}">${label}<select ${attrs}>${opts.select.map(([v, l]) => `<option value="${esc(v)}" ${f[key] === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
  }
  if (opts.textarea) return `<label class="${cls}">${label}<textarea ${attrs} rows="3" maxlength="5000">${esc(f[key])}</textarea></label>`;
  return `<label class="${cls}">${label}<input ${attrs} value="${esc(f[key])}" ${opts.type ? `type="${opts.type}"` : ''} ${opts.list ? `list="${opts.list}"` : ''} placeholder="${esc(opts.ph || '')}" ${opts.secret ? 'autocomplete="off" spellcheck="false"' : ''} ${opts.inputmode ? `inputmode="${opts.inputmode}"` : ''}></label>`;
}

function renderModal() {
  const m = S.modal;
  if (!m) return '';
  const isNew = m.mode === 'new';
  const sup = hostOf(m.form.supplier_url);
  const keepPh = (has) => (has ? 'Cadastrada · em branco mantém a atual' : 'Ainda não cadastrada');
  return `<div class="overlay"><form class="dialog" id="acc-form" aria-label="${isNew ? 'Cadastrar nova conta' : 'Editar conta'}" novalidate>
  <div class="dialog-head"><div><h2>${isNew ? 'Cadastrar nova conta' : 'Editar conta'}</h2><p>${isNew ? 'O código é gerado sozinho se você deixar em branco.' : 'Senhas em branco continuam as mesmas.'}</p></div>
    <button class="ib" type="button" data-act="modal-close" aria-label="Fechar">${ICON.x}</button></div>
  <div class="form-grid">
    ${field('name', 'Nome do perfil *', { ph: 'Ex.: Mariana Costa' })}
    ${field('code', 'Código', { ph: 'Automático (FB-001…)' })}
    ${isNew ? field('status', 'Status inicial', { select: STATUS.map((s) => [s.key, s.label]) }) : ''}
    ${field('phone', 'Telefone', { ph: '+55 11 9…', type: 'tel' })}

    <span class="grp-h">Facebook</span>
    ${field('fb_email', 'E-mail de login', { ph: 'perfil@gmail.com' })}
    ${field('fb_pass', 'Senha do Facebook', { mono: true, secret: true, ph: isNew ? '' : keepPh(m.hasFb) })}

    <span class="grp-h">Caixa de e-mail</span>
    ${field('mail_provider', 'Provedor', { select: PROVIDERS.map((p) => [p, p]) })}
    ${field('mail_address', 'Endereço do e-mail', { ph: 'Em branco = mesmo do Facebook' })}
    ${field('mail_pass', 'Senha do e-mail', { mono: true, secret: true, ph: isNew ? '' : keepPh(m.hasMail) })}

    <span class="grp-h">Fornecedor</span>
    ${field('supplier_url', 'Link do fornecedor', { full: true, ph: 'https://site-do-fornecedor.com/pedido/123' })}
    ${sup ? `<span class="hint">Vai entrar na análise como <strong>${esc(sup)}</strong></span>` : ''}
    ${field('price', 'Valor pago (R$)', { ph: '0,00', inputmode: 'decimal' })}

    <span class="grp-h">Operação</span>
    ${field('bm', 'Business Manager', { list: 'dl-bm' })}
    ${field('owner', 'Responsável', { list: 'dl-owner' })}
    ${field('proxy', 'Proxy', { ph: 'socks5:host:porta:user:senha ou socks5://user:senha@host:porta' })}
    ${field('browser_profile', 'Perfil do navegador', { ph: 'Ex.: Perfil isolado #125' })}
    ${field('page', 'Página vinculada')}
    ${field('ad_accounts', 'Contas de anúncio', { type: 'number' })}
    ${field('spend_limit', 'Limite de gasto', { ph: 'Ex.: R$ 250/dia' })}
    <label class="check"><input type="checkbox" data-f="twofa" data-k="f-twofa" ${m.form.twofa ? 'checked' : ''}>2FA ativado</label>
    ${field('notes', 'Notas', { full: true, textarea: true })}
    <div class="lock-note">${ICON.lock}<span>As senhas são criptografadas antes de ir para o banco. Cada vez que alguém mostra ou copia uma senha, isso fica na auditoria.</span></div>
    ${m.err ? `<p class="form-err" role="alert">${esc(m.err)}</p>` : ''}
  </div>
  <datalist id="dl-bm">${uniq(S.accounts.map((a) => a.bm)).map((v) => `<option value="${esc(v)}"></option>`).join('')}</datalist>
  <datalist id="dl-owner">${uniq(S.accounts.map((a) => a.owner)).map((v) => `<option value="${esc(v)}"></option>`).join('')}</datalist>
  <div class="dialog-foot"><button class="btn" type="button" data-act="modal-close">Cancelar</button>
    <button class="btn pri" type="submit" ${m.saving ? 'disabled' : ''}>${m.saving ? 'Salvando…' : isNew ? 'Salvar conta' : 'Salvar alterações'}</button></div>
</form></div>`;
}

function render() {
  const active = document.activeElement;
  const key = active && active.dataset ? active.dataset.k : '';
  let start = null;
  let end = null;
  if (key) {
    try {
      start = active.selectionStart;
      end = active.selectionEnd;
    } catch {
      /* campo sem seleção */
    }
  }

  const now = Date.now();
  let main;
  if (S.loading) main = '<p class="boot">Carregando…</p>';
  else if (S.error) main = `<div class="card empty"><strong>Não foi possível carregar.</strong><span>${esc(S.error)}</span></div>`;
  else if (S.view === 'fornecedores') main = renderFornecedores();
  else if (S.view === 'aquecimento') main = renderAquecimento();
  else if (S.view === 'auditoria') main = renderAuditoria();
  else if (S.view === 'integracoes') main = renderIntegracoes();
  else main = renderContas(now);

  app.innerHTML = `<div class="shell">${renderSide()}<main class="main">${main}</main></div>${renderModal()}${renderMetaModal()}${renderWarmModal()}`;

  if (key) {
    const el = app.querySelector(`[data-k="${CSS.escape(key)}"]`);
    if (el) {
      el.focus({ preventScroll: true });
      if (start !== null && typeof el.setSelectionRange === 'function') {
        try {
          el.setSelectionRange(start, end);
        } catch {
          /* tipo de campo sem seleção */
        }
      }
    }
  }
}

// ---------------------------------------------------------------- eventos

const ACTIONS = {
  view: (el) => {
    S.view = el.dataset.view;
    if (S.view === 'auditoria') {
      S.auditLoaded = false;
      loadAudit(false);
    }
    if (S.view === 'integracoes') {
      S.tgChats = null;
      loadIntegrations();
    }
    if (S.view === 'aquecimento') {
      S.warmupLoaded = false;
      loadWarmupPlans().then(() => render());
      loadAgentStatus().then(() => render());
    }
    render();
    window.scrollTo(0, 0);
  },
  kpi: (el) => {
    const k = el.dataset.key;
    if (k === '__late') setFilter({ late: !S.late, fStatus: '' });
    else if (!k) setFilter({ fStatus: '', late: false });
    else setFilter({ fStatus: S.fStatus === k ? '' : k, late: false });
  },
  open: (el) => openAccount(Number(el.dataset.id)),
  close: () => {
    S.openId = null;
    S.detail = null;
    clearReveal();
    render();
  },
  'clear-sup': () => setFilter({ fSupplier: '' }),
  'clear-filters': () => setFilter({ q: '', fStatus: '', fBm: '', fOwner: '', fSupplier: '', late: false }),
  prev: () => {
    S.page = Math.max(0, S.page - 1);
    render();
  },
  next: () => {
    S.page += 1;
    render();
  },
  'bulk-apply': applyBulk,
  'bulk-clear': () => {
    S.sel.clear();
    S.bulkTo = '';
    render();
  },
  move: (el) => moveTo(el.dataset.to),
  check: checkNow,
  copy: (el) => copyField(el.dataset.field),
  reveal: (el) => toggleReveal(el.dataset.field),
  new: openNew,
  edit: openEdit,
  'modal-close': () => {
    S.modal = null;
    render();
  },
  'sup-view': (el) => {
    S.view = 'contas';
    setFilter({ fSupplier: el.dataset.sup, fStatus: '', fBm: '', fOwner: '', q: '', late: false });
    window.scrollTo(0, 0);
  },
  'audit-more': () => loadAudit(true),
  sync: () =>
    integAction(
      'sync',
      () => api('/api/integrations/sync', { method: 'POST', body: {} }),
      (r) => (r.summary.failed ? 'Verificação feita, mas alguma conexão falhou. Veja o aviso.' : `Verificado: ${r.summary.accounts} contas de anúncio`),
      loadAccounts
    ),
  'meta-new': () => {
    S.metaModal = { mode: 'new', label: '', token: '', err: '', saving: false };
    render();
    focusMeta();
  },
  'meta-token': (el) => {
    const c = S.integ && S.integ.connections.find((x) => x.id === Number(el.dataset.id));
    if (!c) return;
    S.metaModal = { mode: 'token', id: c.id, label: c.label, token: '', err: '', saving: false };
    render();
    focusMeta();
  },
  'meta-close': () => {
    S.metaModal = null;
    render();
  },
  'meta-remove': (el) => {
    if (!window.confirm(`Remover a conexão "${el.dataset.label}"?\n\nAs contas de anúncio dela saem do monitoramento e os vínculos com perfis são apagados. Dá para conectar de novo depois.`)) return;
    integAction('meta-remove', () => api(`/api/integrations/meta/${el.dataset.id}/remove`, { method: 'POST', body: {} }), 'Conexão removida', loadAccounts);
  },
  'tg-save': () => {
    const token = S.tgToken.trim();
    if (!token) return toast('Cole o token do bot primeiro.');
    integAction(
      'tg-save',
      () => api('/api/integrations/telegram', { method: 'POST', body: { bot_token: token } }),
      (r) => `Bot @${r.bot} conectado`,
      async () => {
        S.tgToken = '';
        S.tgChats = null;
      }
    );
  },
  'tg-find': () =>
    integAction('tg-find', async () => {
      const r = await api('/api/integrations/telegram/chats', { method: 'POST', body: {} });
      S.tgChats = r.chats;
      return r;
    }),
  'tg-use': (el) =>
    integAction(
      'tg-use',
      () => api('/api/integrations/telegram/chat', { method: 'POST', body: { chat_id: el.dataset.chat, chat_title: el.dataset.title } }),
      'Grupo conectado. Mandei uma mensagem de confirmação lá.',
      async () => {
        S.tgChats = null;
      }
    ),
  'tg-test': () => integAction('tg-test', () => api('/api/integrations/telegram/test', { method: 'POST', body: {} }), 'Teste enviado. Confira no grupo.'),
  'tg-remove': () => {
    if (!window.confirm('Desconectar o bot do Telegram? Os alertas param de ser enviados até você conectar de novo.')) return;
    integAction(
      'tg-remove',
      () => api('/api/integrations/telegram/remove', { method: 'POST', body: {} }),
      'Telegram desconectado',
      async () => {
        S.tgChats = null;
      }
    );
  },
  'ad-prev': () => {
    S.adPage = Math.max(0, (S.adPage || 0) - 1);
    render();
  },
  'ad-next': () => {
    S.adPage = (S.adPage || 0) + 1;
    render();
  },
  'dolphin-save': () => {
    const token = S.dolphinToken.trim();
    if (!token) return toast('Cole o token do Dolphin primeiro.');
    integAction(
      'dolphin-save',
      () => api('/api/integrations/dolphin', { method: 'POST', body: { token } }),
      'Dolphin Anty conectado',
      async () => { S.dolphinToken = ''; }
    );
  },
  'dolphin-test': () => integAction('dolphin-test', () => api('/api/integrations/dolphin/test', { method: 'POST', body: {} }), 'Conexão com o Dolphin funcionando.'),
  'dolphin-remove': () => {
    if (!window.confirm('Desconectar o Dolphin Anty?\n\nOs perfis já criados continuam no Dolphin, mas novos não serão criados automaticamente.')) return;
    integAction('dolphin-remove', () => api('/api/integrations/dolphin/remove', { method: 'POST', body: {} }), 'Dolphin desconectado');
  },
  'dolphin-create': (el) => {
    const id = Number(el.dataset.id);
    integAction(
      'dolphin-create',
      () => api(`/api/accounts/${id}/dolphin`, { method: 'POST', body: {} }),
      'Perfil criado no Dolphin',
      async () => { if (S.openId === id) await loadDetail(id); await loadAccounts(); }
    );
  },
  'warm-start': (el) => openWarmModal(Number(el.dataset.id)),
  'warm-close': () => { S.warmModal = null; render(); },
  'warm-pause': (el) => integAction('warm-pause', () => api(`/api/warmup/plans/${el.dataset.id}/pause`, { method: 'POST', body: {} }), 'Aquecimento pausado', loadWarmupPlans),
  'warm-resume': (el) => integAction('warm-resume', () => api(`/api/warmup/plans/${el.dataset.id}/resume`, { method: 'POST', body: {} }), 'Aquecimento retomado', loadWarmupPlans),
  'warm-cancel': (el) => {
    if (!window.confirm('Cancelar este aquecimento? Ele não pode ser retomado depois.')) return;
    integAction('warm-cancel', () => api(`/api/warmup/plans/${el.dataset.id}/cancel`, { method: 'POST', body: {} }), 'Aquecimento cancelado', loadWarmupPlans);
  },
  'warm-refresh': () => {
    S.warmupLoaded = false;
    render();
    Promise.all([loadWarmupPlans(), loadAgentStatus()]).then(() => render());
  },
  'agent-token': () => {
    if (!window.confirm('Gerar um novo token? O anterior será invalidado.')) return;
    integAction(
      'agent-token',
      () => api('/api/warmup/agent-token', { method: 'POST', body: {} }),
      null,
      (r) => {
        if (r && r.token) window.prompt('Copie o token abaixo e cole no .env do agente:', r.token);
        loadAgentStatus().then(() => render());
      }
    );
  }
};

function focusMeta() {
  const el = app.querySelector('#meta-form [data-mf]');
  if (el) el.focus();
}

document.addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-act]');
  if (!el || !app.contains(el)) return;
  const act = el.dataset.act;
  if (act === 'sel' || act === 'sel-all') return; // tratados no "change"
  const fn = ACTIONS[act];
  if (fn) {
    ev.preventDefault();
    fn(el);
  }
});

document.addEventListener('input', (ev) => {
  const el = ev.target;
  if (el.dataset.model === 'q') {
    S.q = el.value;
    S.page = 0;
    S.sel.clear();
    render();
  } else if (el.dataset.model === 'reason') {
    S.reason = el.value;
  } else if (el.dataset.model === 'tgToken') {
    S.tgToken = el.value;
  } else if (el.dataset.model === 'dolphinToken') {
    S.dolphinToken = el.value;
  } else if (el.dataset.mf && S.metaModal) {
    S.metaModal[el.dataset.mf] = el.value;
  } else if (el.dataset.wf && S.warmModal) {
    const v = el.value;
    S.warmModal[el.dataset.wf] = ['day_total', 'sessions_per_day', 'interval_hours'].includes(el.dataset.wf) ? Number(v) : v;
  } else if (el.dataset.inline) {
    S.drafts[el.dataset.inline] = el.value;
  } else if (el.dataset.f && S.modal && el.type !== 'checkbox') {
    S.modal.form[el.dataset.f] = el.value;
    if (el.dataset.f === 'supplier_url') {
      // atualiza a dica "vai entrar na análise como" sem perder o foco
      render();
    }
  }
});

document.addEventListener('change', (ev) => {
  const el = ev.target;
  const act = el.dataset.act;
  if (act === 'sel') {
    const id = Number(el.dataset.id);
    if (el.checked) S.sel.add(id);
    else S.sel.delete(id);
    return render();
  }
  if (act === 'sel-all') {
    const now = Date.now();
    const list = filtered(now);
    const slice = list.slice(S.page * PER_PAGE, S.page * PER_PAGE + PER_PAGE);
    for (const a of slice) {
      if (el.checked) S.sel.add(a.id);
      else S.sel.delete(a.id);
    }
    return render();
  }
  const model = el.dataset.model;
  if (model === 'fBm' || model === 'fOwner') return setFilter({ [model]: el.value });
  if (model === 'bulkTo') {
    S.bulkTo = el.value;
    return render();
  }
  if (el.dataset.inline) return saveInline(el.dataset.inline, el.value);
  if (model === 'onlyProblems') {
    S.onlyProblems = el.checked;
    S.adPage = 0;
    return render();
  }
  if (el.dataset.setting) {
    const key = el.dataset.setting;
    const on = el.checked;
    return integAction('setting', () => api('/api/integrations/settings', { method: 'POST', body: { [key]: on } }), on ? 'Ligado' : 'Desligado');
  }
  if (el.dataset.dolphinSetting) {
    const key = el.dataset.dolphinSetting;
    const on = el.checked;
    return integAction('dolphin-setting', () => api('/api/integrations/dolphin/settings', { method: 'POST', body: { [key]: on } }), on ? 'Ligado' : 'Desligado');
  }
  if (el.dataset.link) {
    const adId = el.dataset.link;
    const value = el.value;
    return integAction(
      'link',
      () => api(`/api/ad-accounts/${encodeURIComponent(adId)}/link`, { method: 'POST', body: { account_id: value || null } }),
      value ? 'Conta de anúncio vinculada ao perfil' : 'Vínculo removido',
      loadAccounts
    );
  }
  if (el.dataset.f && S.modal) {
    S.modal.form[el.dataset.f] = el.type === 'checkbox' ? el.checked : el.value;
  }
});

document.addEventListener('submit', (ev) => {
  if (ev.target.id === 'acc-form') {
    ev.preventDefault();
    saveForm();
  } else if (ev.target.id === 'meta-form') {
    ev.preventDefault();
    saveMeta();
  } else if (ev.target.id === 'warm-form') {
    ev.preventDefault();
    saveWarmup();
  }
});

// ---------------------------------------------------------------- início

(async function init() {
  try {
    const [me] = await Promise.all([api('/api/me'), loadAccounts(), loadWarmupPlans()]);
    S.me = me.email;
  } catch (e) {
    S.error = e.message;
  }
  S.loading = false;
  render();
})();
