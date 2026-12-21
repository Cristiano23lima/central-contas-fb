// Copia perfis do Dolphin para o AdsPower: proxy, configuração do navegador e
// cookies. Rode no terminal, com um par CÓDIGO=ID do Dolphin por conta:
//   node scripts/migrate-adspower.mjs FB-007=909651450 FB-008=909651472
// Conta sem proxy no Dolphin é recusada. Com --sem-proxy, ela é criada sem ele,
// para o proxy ser adicionado no AdsPower antes da primeira abertura.
// As chaves são digitadas na hora e não ficam gravadas. Cookies e senhas de
// proxy nunca aparecem na tela nem no arquivo de resultado. Nenhum perfil é
// aberto, e nada muda no Dolphin nem na Central.
import { writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const endpoints = {
  dolphin: 'https://dolphin-anty-api.com',
  sync: 'https://darkwing.dolphin-anty-api.com/api/v1',
  adspower: 'http://127.0.0.1:50325'
};
const resultFile = fileURLToPath(new URL('../migracao-adspower.json', import.meta.url));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export function parseTargets(args) {
  const targets = args.map(arg => {
    const [, code, dolphin] = arg.match(/^([A-Z]{2}-\d{3,})=(\d{6,12})$/i) || [];
    if (!code) throw new Error(`Conta inválida: ${arg}. Use CÓDIGO=ID do Dolphin, como FB-007=909651450.`);
    return { code: code.toUpperCase(), dolphin };
  });
  for (const key of ['code', 'dolphin']) {
    if (new Set(targets.map(t => t[key])).size !== targets.length) throw new Error('Há contas repetidas no comando.');
  }
  return targets;
}

// O Dolphin devolve a validade em segundos ou milissegundos, conforme a rota, e
// o Chromium guarda em microssegundos desde 1601. O AdsPower espera segundos.
function seconds(value) {
  const n = Number(value);
  if (!(n > 0)) return 0;
  if (n > 1e15) return Math.floor(n / 1e6 - 11644473600);
  return Math.floor(n > 1e11 ? n / 1000 : n);
}

const sites = { no_restriction: 'no_restriction', none: 'no_restriction', lax: 'lax', strict: 'strict' };

export function adsCookies(list, now = Date.now()) {
  const kept = [];
  for (const c of Array.isArray(list) ? list : []) {
    if (!c?.name || !c.domain || typeof c.value !== 'string') continue;
    const expires = c.session === true ? 0 : seconds(c.expirationDate ?? c.expires);
    if (expires && expires * 1000 <= now) continue;
    kept.push({
      name: c.name,
      value: c.value,
      domain: c.domain,
      path: c.path || '/',
      secure: c.secure === true,
      httpOnly: c.httpOnly === true,
      hostOnly: c.hostOnly ?? !c.domain.startsWith('.'),
      sameSite: sites[String(c.sameSite).toLowerCase()] || 'unspecified',
      ...(expires ? { session: false, expirationDate: expires } : { session: true })
    });
  }
  return kept;
}

// Sem c_user e xs, o perfil chega ao AdsPower deslogado do Facebook.
export function facebookLogin(cookies) {
  const value = name => cookies.find(c => c.name === name && c.value && /(^|\.)facebook\.com$/i.test(c.domain))?.value;
  return value('xs') && value('c_user') || null;
}

export function adsProxy(proxy) {
  if (!proxy?.host || !proxy.port) throw new Error('perfil sem proxy no Dolphin');
  const type = String(proxy.type || 'http').toLowerCase();
  if (!['http', 'https', 'socks5'].includes(type)) throw new Error(`o AdsPower não aceita proxy do tipo ${type}`);
  return {
    proxy_soft: 'other',
    proxy_type: type,
    proxy_host: String(proxy.host),
    proxy_port: String(proxy.port),
    ...(proxy.login ? { proxy_user: String(proxy.login), proxy_password: String(proxy.password ?? '') } : {}),
    ...(/^https?:\/\//i.test(proxy.changeIpUrl || '') ? { proxy_url: proxy.changeIpUrl } : {})
  };
}

const modeOf = v => String((v && typeof v === 'object' ? v.mode : v) ?? '').toLowerCase();
const manual = v => modeOf(v) === 'manual' && v.value ? String(v.value) : null;
// O AdsPower só aceita valores fixos: use o maior que não passe do original.
const upTo = (v, allowed) => {
  const n = Number(v && typeof v === 'object' ? v.value : v);
  return n > 0 ? String(allowed.filter(a => a <= n).pop() ?? allowed[0]) : null;
};
const noise = v => ['real', 'off', 'disabled', 'disable'].includes(modeOf(v)) ? '0'
  : ['noise', 'manual', 'random'].includes(modeOf(v)) ? '1' : null;

export function adsFingerprint(p, { update = false } = {}) {
  const ua = typeof p.useragent === 'string' ? p.useragent : p.useragent?.value;
  const zone = manual(p.timezone);
  const locale = manual(p.locale)?.split(',').map(l => l.split(';')[0].trim()).filter(Boolean);
  const place = modeOf(p.geolocation) === 'manual' && Number.isFinite(p.geolocation.latitude) && Number.isFinite(p.geolocation.longitude)
    ? p.geolocation : null;
  const size = modeOf(p.screen) === 'manual'
    ? String(p.screen.resolution || `${p.screen.width}x${p.screen.height}`).match(/^(\d{3,5})\D(\d{3,5})$/) : null;
  const gpu = p.webglInfo?.vendor && p.webglInfo?.renderer ? p.webglInfo : null;
  const config = {
    automatic_timezone: zone ? '0' : '1',
    timezone: zone,
    // Qualquer modo do Dolphin que deixaria o IP real visível vira IP do proxy.
    webrtc: ['off', 'disabled', 'disable'].includes(modeOf(p.webrtc)) ? 'disabled' : 'proxy',
    location: 'ask',
    location_switch: place ? '0' : '1',
    latitude: place && place.latitude.toFixed(6),
    longitude: place && place.longitude.toFixed(6),
    accuracy: place && '1000',
    language_switch: locale?.length ? '0' : '1',
    language: locale?.length ? [...new Set([...locale, locale[0].split('-')[0]])] : null,
    ua: ua || null,
    random_ua: ua || update ? null : { ua_browser: ['chrome'], ua_system_version: ['Windows 10'] },
    browser_kernel_config: { version: 'ua_auto', type: 'chrome' },
    screen_resolution: size ? `${size[1]}_${size[2]}` : 'none',
    canvas: noise(p.canvas),
    webgl_image: noise(p.webgl),
    audio: noise(p.audio),
    client_rects: noise(p.clientRect),
    // O sorteio de placa de vídeo só existe na criação do perfil.
    webgl: gpu ? '2' : update ? null : '3',
    webgl_config: gpu && { unmasked_vendor: gpu.vendor, unmasked_renderer: gpu.renderer, webgpu: { webgpu_switch: '1' } },
    hardware_concurrency: upTo(p.cpu, [2, 4, 6, 8, 16]),
    device_memory: upTo(p.memory, [2, 4, 6, 8]),
    do_not_track: p.doNotTrack === true ? 'true' : 'default'
  };
  return Object.fromEntries(Object.entries(config).filter(([, v]) => v !== null && v !== undefined));
}

// Nunca repasse a mensagem original do fetch: ela pode conter o cabeçalho com a
// chave. Um redirecionamento também é recusado, para a chave não sair do destino.
async function call(url, { key, body, timeout = 60000 }) {
  const init = { method: 'GET', headers: { Authorization: `Bearer ${key}` }, redirect: 'error', signal: AbortSignal.timeout(timeout) };
  if (body !== undefined) {
    init.method = 'POST';
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  try {
    const res = await fetch(url, init);
    return { status: res.status, data: await res.json().catch(() => null) };
  } catch (e) {
    return { status: 0, data: null, reason: e.name === 'TimeoutError' ? 'demorou demais para responder' : 'não respondeu' };
  }
}

export function dolphinClient(key, base = endpoints) {
  const failure = (r, cookies) => new Error(
    r.status === 401 ? 'o Dolphin recusou a chave'
    : r.status === 402 ? 'o plano do Dolphin não libera essa consulta'
    : r.status === 403 ? 'essa chave do Dolphin não tem acesso ao perfil, ou o perfil tem senha'
    : r.status === 404 ? 'perfil não encontrado nessa conta do Dolphin'
    : r.status === 400 && cookies ? 'a sincronização na nuvem está desligada nesse perfil do Dolphin'
    : r.status === 200 ? 'o Dolphin respondeu em um formato inesperado'
    : `o Dolphin ${r.reason || 'respondeu com erro ' + r.status}`);
  return {
    async check() {
      const r = await call(`${base.dolphin}/browser_profiles/list-cursor?limit=1`, { key });
      if (r.status !== 200) throw failure(r);
    },
    async profile(id) {
      const r = await call(`${base.dolphin}/browser_profiles/${id}`, { key });
      if (r.status !== 200 || String(r.data?.data?.id) !== id) throw failure(r);
      return r.data.data;
    },
    async cookies(id) {
      const r = await call(`${base.sync}/cookies/export`, { key, body: { browserProfileId: Number(id) }, timeout: 180000 });
      if (r.status !== 200 || r.data?.success === false || !Array.isArray(r.data?.cookies)) throw failure(r, true);
      return r.data.cookies;
    }
  };
}

// A API do AdsPower aceita uma chamada por segundo nas rotas de perfil.
export function adsClient(key, base = endpoints.adspower, gap = 1100) {
  let last = 0;
  async function request(path, body) {
    await sleep(Math.max(0, last + gap - Date.now()));
    const r = await call(base + path, { key, body, timeout: 120000 });
    last = Date.now();
    if (!r.status) throw new Error(`o AdsPower ${r.reason}. Confira se ele está aberto e conectado neste computador`);
    if (r.status !== 200 || r.data?.code !== 0) {
      // Trechos longos podem ser pedaços de cookie ou de chave.
      const reason = String(r.data?.msg || 'erro ' + r.status).replace(/\S{25,}/g, '…').slice(0, 160);
      throw new Error(`o AdsPower recusou: ${reason}`);
    }
    return r.data.data || {};
  }
  return {
    async list() {
      const all = [];
      for (let page = 1; ; page++) {
        const rows = (await request(`/api/v1/user/list?page=${page}&page_size=100`)).list || [];
        all.push(...rows);
        if (rows.length < 100) return all;
      }
    },
    find: async id => (await request('/api/v2/browser-profile/list', { profile_id: [id] })).list?.find(p => p.profile_id === id),
    create: async body => (await request('/api/v2/browser-profile/create', body)).profile_id,
    update: body => request('/api/v2/browser-profile/update', body),
    async cookies(id) {
      const { cookies } = await request(`/api/v2/browser-profile/cookies?profile_id=${encodeURIComponent(id)}`);
      return typeof cookies === 'string' ? JSON.parse(cookies || '[]') : cookies || [];
    }
  };
}

// A observação liga o perfil do AdsPower ao do Dolphin. Rodar de novo atualiza a
// cópia em vez de criar outra, e nunca mexe num perfil já usado no AdsPower:
// a sessão mais nova do Facebook passa a ser a de lá.
export const remarkOf = id => `Migrado do Dolphin, perfil ${id}`;
const sourceOf = row => String(row?.remark || '').match(/Migrado do Dolphin, perfil (\d+)/)?.[1];

export async function migrateAccount({ code, dolphin }, { source, ads, existing, log, withoutProxy = false }) {
  const say = text => log(`${code} · ${text}`);
  const known = existing.find(row => sourceOf(row) === dolphin);
  if (known && Number(known.last_open_time) > 0) {
    say(`já está no AdsPower (${known.user_id}) e já foi aberto lá. Mantive como está.`);
    return { adspower: known.user_id, situacao: 'mantido' };
  }

  say('lendo o perfil e os cookies no Dolphin...');
  const profile = await source.profile(dolphin);
  // A opção só vale para quem não tem proxy: quem tem nunca o perde.
  const proxy = withoutProxy && !(profile.proxy?.host && profile.proxy.port) ? null : adsProxy(profile.proxy);
  const cookies = adsCookies(await source.cookies(dolphin));
  const login = facebookLogin(cookies);
  if (!login) throw new Error(cookies.length
    ? 'os cookies do Dolphin não têm o login do Facebook. Entre na conta pelo Dolphin, feche o perfil e rode de novo'
    : 'o Dolphin não devolveu cookies. Abra e feche o perfil uma vez no Dolphin e rode de novo');

  const country = typeof profile.proxy?.lastCheck?.country === 'string' ? ` (${profile.proxy.lastCheck.country})` : '';
  const chrome = String(profile.useragent?.value || profile.useragent || '').match(/Chrome\/(\d+)/)?.[1];
  say(`${proxy ? `proxy ${proxy.proxy_type}${country}` : 'SEM PROXY'}, ${profile.platform || 'sistema não informado'}${chrome ? `, Chrome ${chrome}` : ''}, ${cookies.length} cookies com o login do Facebook.`);
  const open = profile.running === true || profile.runs?.length > 0;
  if (open) say('ATENÇÃO: este perfil está aberto no Dolphin em algum computador. Usei os cookies do último fechamento.');

  const name = String(profile.name || '');
  const body = {
    name: (name.includes(code) ? name : `${code} · ${name}`).slice(0, 100),
    remark: remarkOf(dolphin),
    platform: 'facebook.com',
    cookie: JSON.stringify(cookies),
    fingerprint_config: adsFingerprint(profile, { update: !!known }),
    // Ao atualizar uma conta sem proxy no Dolphin, fica o que já foi adicionado no AdsPower.
    ...(proxy ? { user_proxy_config: proxy } : known ? {} : { user_proxy_config: { proxy_soft: 'no_proxy' } })
  };
  let id = known?.user_id;
  if (known) await ads.update({ profile_id: id, ...body });
  else id = await ads.create({ ...body, group_id: '0' });
  if (!id) throw new Error('o AdsPower não devolveu o ID do perfil. Confira a lista antes de rodar de novo');
  say(`${known ? 'atualizado' : 'criado'} no AdsPower: ${id}`);

  const result = { adspower: id, situacao: known ? 'atualizado' : 'criado', cookies: cookies.length, aberto_no_dolphin: open };
  const saved = (await ads.find(id))?.user_proxy_config;
  const missing = !proxy && (!saved || saved.proxy_soft === 'no_proxy');
  if (missing) result.falta_proxy = true;
  if (proxy && (String(saved?.proxy_host) !== proxy.proxy_host || String(saved?.proxy_port) !== proxy.proxy_port)) {
    return { ...result, situacao: 'conferir', erro: 'o proxy do perfil no AdsPower não ficou igual ao do Dolphin. Corrija antes de abrir' };
  }
  // Algumas versões só mostram os cookies depois da primeira abertura.
  const copied = await ads.cookies(id).catch(() => []);
  if (copied.length && facebookLogin(copied) !== login) {
    return { ...result, situacao: 'conferir', erro: 'os cookies do perfil no AdsPower não são os desta conta. Não abra o perfil' };
  }
  const about = proxy ? 'proxy igual ao do Dolphin' : missing ? 'perfil criado sem proxy' : 'proxy adicionado no AdsPower mantido';
  say(`conferido: ${about}, ${copied.length ? 'login do Facebook igual ao do Dolphin' : 'login só aparece na primeira abertura'}.`);
  if (missing) say('FALTA O PROXY. Adicione no AdsPower antes de abrir este perfil.');
  return { ...result, login_conferido: copied.length > 0 };
}

export async function migrateAll(targets, { source, ads, existing, withoutProxy = false, log = console.log, save = () => {} }) {
  const accounts = [];
  for (const target of targets) {
    let result;
    try {
      result = await migrateAccount(target, { source, ads, existing, log, withoutProxy });
    } catch (e) {
      result = { situacao: 'falhou', erro: e.message };
    }
    if (result.erro) log(`${target.code} · ${result.situacao === 'falhou' ? 'não migrado' : 'CONFIRA'}: ${result.erro}.`);
    accounts.push({ ...target, ...result });
    save(accounts);
  }
  return accounts;
}

// Lê uma chave sem mostrar na tela. Colar também funciona.
export function askKey(question, { stdin, stdout } = process) {
  if (!stdin.isTTY) throw new Error('Rode este comando direto no terminal, para digitar as chaves.');
  return new Promise(resolve => {
    let typed = '';
    const read = chunk => {
      for (const ch of chunk) {
        if (ch === '\u0003') {
          stdin.setRawMode(false);
          stdout.write('\nCancelado. Nada foi alterado depois deste ponto.\n');
          process.exit(130);
        }
        if (ch === '\r' || ch === '\n') {
          stdin.off('data', read);
          // Pare de ler antes de sair do modo oculto. Uma leitura pendente
          // engoliria o começo da senha que o SSH pede em seguida.
          stdin.pause();
          stdin.setRawMode(false);
          stdout.write('\n');
          return resolve(typed.replace(/\u001b?\[20[01]~/g, '').replace(/^\s*Bearer\s+/i, '').trim());
        }
        typed = ch === '\b' || ch === '\u007f' ? typed.slice(0, -1) : typed + ch;
      }
    };
    stdout.write(question);
    stdin.setEncoding('utf8');
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on('data', read);
  });
}

async function connect(name, question, open) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const key = await askKey(question);
    if (!/^[\x21-\x7e]{8,}$/.test(key)) {
      console.log('  Chave vazia ou incompleta. Copie e cole de novo.');
      continue;
    }
    try {
      const result = await open(key);
      console.log(`  Chave aceita (${key.length} caracteres). ${name} conectado.`);
      return result;
    } catch (e) {
      console.log(`  Não entrou: ${e.message}.`);
    }
  }
  throw new Error(`Não consegui conectar ao ${name}. Nada foi alterado.`);
}

async function main() {
  const args = process.argv.slice(2);
  const withoutProxy = args.includes('--sem-proxy');
  const targets = parseTargets(args.filter(arg => arg !== '--sem-proxy'));
  if (!targets.length) throw new Error('Informe as contas: node scripts/migrate-adspower.mjs FB-007=909651450 FB-008=909651472');
  console.log(`Migração do Dolphin para o AdsPower: ${targets.map(t => t.code).join(', ')}`);
  console.log('Nenhum perfil será aberto, e nada muda no Dolphin.\n');
  const { ads, existing } = await connect('AdsPower', 'Chave da API do AdsPower (não aparece na tela), depois Enter: ', async key => {
    const ads = adsClient(key);
    return { ads, existing: await ads.list() };
  });
  const source = await connect('Dolphin', 'Chave da API do Dolphin (não aparece na tela), depois Enter: ', async key => {
    const source = dolphinClient(key);
    await source.check();
    return source;
  });
  console.log('');
  const accounts = await migrateAll(targets, {
    source, ads, existing, withoutProxy,
    save: contas => writeFileSync(resultFile, JSON.stringify({ em: new Date().toISOString(), total: targets.length, contas }, null, 2) + '\n')
  });
  const done = accounts.filter(a => !a.erro);
  console.log(`\nPronto: ${done.length} de ${accounts.length} no AdsPower. Resultado em migracao-adspower.json (sem senhas nem cookies).`);
  const missing = done.filter(a => a.falta_proxy).map(a => a.code);
  if (missing.length) console.log(`Adicione o proxy no AdsPower antes de abrir: ${missing.join(', ')}.`);
  if (done.length) console.log('Não abra as contas em aquecimento no AdsPower ainda: falta ligar cada perfil na Central.');
  process.exitCode = done.length === accounts.length ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(e => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
