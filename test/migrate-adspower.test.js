import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { EventEmitter, once } from 'node:events';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { adsClient, adsCookies, adsFingerprint, adsProxy, askKey, dolphinClient, facebookLogin, migrateAll, parseTargets, remarkOf } from '../scripts/migrate-adspower.mjs';

const later = Math.floor(Date.now() / 1000) + 90 * 86400;
const login = (user, extra = []) => [
  { name: 'c_user', value: user, domain: '.facebook.com', path: '/', secure: true, httpOnly: false, sameSite: 'no_restriction', expirationDate: later * 1000 },
  { name: 'xs', value: 'SEGREDO-XS-' + user, domain: '.facebook.com', path: '/', secure: true, httpOnly: true, sameSite: 'no_restriction', expirationDate: later },
  ...extra
];
const profile = (id, name, extra = {}) => ({
  id: Number(id), name, platform: 'windows', running: false,
  useragent: { mode: 'manual', value: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' },
  webrtc: { mode: 'altered', ipAddress: '' }, canvas: { mode: 'real' }, webgl: { mode: 'noise' }, audio: { mode: 'real' }, clientRect: { mode: 'auto' },
  webglInfo: { mode: 'manual', vendor: 'Google Inc. (NVIDIA)', renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11)' },
  timezone: { mode: 'auto', value: '' }, locale: { mode: 'auto', value: '' }, geolocation: { mode: 'auto' },
  cpu: { mode: 'manual', value: 12 }, memory: { mode: 'manual', value: 16 }, screen: { mode: 'manual', resolution: '1920x1080' }, doNotTrack: false,
  proxy: { id: 5, type: 'http', host: 'proxy.exemplo.ca', port: 8080, login: 'usuario-proxy', password: 'SENHA-PROXY', lastCheck: { country: 'CA' } },
  ...extra
});

// Um servidor só faz o papel da nuvem do Dolphin e do AdsPower local.
async function world(t, { profiles, cookies, ads = [], tamper }) {
  const calls = [];
  const server = createServer(async (req, res) => {
    let text = '';
    for await (const part of req) text += part;
    const body = text ? JSON.parse(text) : null;
    const url = new URL(req.url, 'http://local');
    calls.push({ at: Date.now(), path: url.pathname, key: req.headers.authorization, body });
    const send = (data, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
    if (url.pathname.startsWith('/dolphin')) {
      if (req.headers.authorization !== 'Bearer chave-dolphin') return send({ success: false }, 401);
      if (url.pathname.endsWith('/list-cursor')) return send({ data: [] });
      const id = body?.browserProfileId ?? url.pathname.split('/').pop();
      if (!profiles[id]) return send({}, 404);
      if (url.pathname.endsWith('/cookies/export')) return send({ success: true, cookies: cookies[id] });
      return send({ data: profiles[id] });
    }
    if (req.headers.authorization !== 'Bearer chave-adspower') return send({ code: -1, msg: 'Require api-key' });
    if (url.pathname === '/api/v1/user/list') return send({ code: 0, data: { list: Number(url.searchParams.get('page')) === 1 ? ads : [] } });
    if (url.pathname.endsWith('/create')) {
      ads.push({ user_id: 'k1novo' + ads.length, last_open_time: '0', ...body });
      return send({ code: 0, data: { profile_id: ads.at(-1).user_id, profile_no: '9' } });
    }
    const row = ads.find(p => p.user_id === (body?.profile_id?.[0]?.length > 1 ? body.profile_id[0] : body?.profile_id ?? url.searchParams.get('profile_id')));
    if (url.pathname.endsWith('/update')) { Object.assign(row, body); return send({ code: 0, data: {} }); }
    if (url.pathname.endsWith('/browser-profile/list')) return send({ code: 0, data: { list: [{ profile_id: row.user_id, user_proxy_config: { ...row.user_proxy_config, ...tamper?.proxy } }] } });
    if (url.pathname.endsWith('/cookies')) return tamper?.noCookies ? send({ code: -1, msg: 'not supported' }) : send({ code: 0, data: { cookies: tamper?.cookies || row.cookie } });
    send({ code: -1, msg: 'rota desconhecida' });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const client = (gap = 0) => adsClient('chave-adspower', base, gap);
  const lines = [], saves = [];
  return {
    calls, ads, lines, saves, base, client,
    source: dolphinClient('chave-dolphin', { dolphin: base + '/dolphin', sync: base + '/dolphin/sync' }),
    async run(targets, options = {}) {
      const api = client();
      return migrateAll(targets, { ...options, source: this.source, ads: api, existing: await api.list(), log: l => lines.push(l), save: a => saves.push(JSON.stringify(a)) });
    }
  };
}

test('contas do comando: código e ID do Dolphin, sem repetição', () => {
  assert.deepEqual(parseTargets(['fb-007=909651450', 'FB-008=909651472']), [{ code: 'FB-007', dolphin: '909651450' }, { code: 'FB-008', dolphin: '909651472' }]);
  for (const bad of [['FB-007'], ['909651450'], ['FB-007=abc'], ['FB-007=909651450;rm']]) assert.throws(() => parseTargets(bad), /Conta inválida/);
  assert.throws(() => parseTargets(['FB-007=909651450', 'FB-008=909651450']), /repetidas/);
  assert.throws(() => parseTargets(['FB-007=909651450', 'FB-007=909651472']), /repetidas/);
});

test('cookies: validade em segundos, vencidos de fora e login reconhecido só no facebook.com', () => {
  const chromium = (later + 11644473600) * 1e6;
  const list = adsCookies([
    ...login('100'),
    { name: 'datr', value: 'a', domain: 'www.facebook.com', expirationDate: chromium, sameSite: 'Lax' },
    { name: 'velho', value: 'a', domain: '.facebook.com', expirationDate: 1717788735000 },
    { name: 'sessao', value: 'a', domain: '.facebook.com', session: true, expirationDate: later },
    { name: 'sem-prazo', value: 'a', domain: '.facebook.com', expirationDate: 0, sameSite: 'unspecified' },
    { name: 'sem-dominio', value: 'a' }, null
  ]);
  assert.deepEqual(list.map(c => c.name), ['c_user', 'xs', 'datr', 'sessao', 'sem-prazo']);
  assert.deepEqual(list.map(c => c.expirationDate), [later, later, later, undefined, undefined]);
  assert.deepEqual(list.map(c => c.sameSite), ['no_restriction', 'no_restriction', 'lax', 'unspecified', 'unspecified']);
  assert.deepEqual([list[0].hostOnly, list[2].hostOnly, list[3].session], [false, true, true]);
  assert.equal(facebookLogin(list), '100');
  assert.equal(facebookLogin(list.filter(c => c.name !== 'xs')), null);
  assert.equal(facebookLogin(list.map(c => ({ ...c, domain: '.notfacebook.com' }))), null);
  assert.deepEqual(adsCookies(undefined), []);
});

test('configuração do navegador: mesmos dados do Dolphin, dentro dos valores do AdsPower', () => {
  const auto = adsFingerprint(profile('1', 'x'));
  assert.deepEqual([auto.automatic_timezone, auto.language_switch, auto.location_switch, auto.webrtc], ['1', '1', '1', 'proxy']);
  assert.deepEqual([auto.canvas, auto.webgl_image, auto.audio, 'client_rects' in auto], ['0', '1', '0', false]);
  assert.deepEqual([auto.hardware_concurrency, auto.device_memory, auto.screen_resolution], ['8', '8', '1920_1080']);
  assert.match(auto.ua, /Chrome\/131/);
  assert.deepEqual([auto.webgl, auto.webgl_config.unmasked_vendor], ['2', 'Google Inc. (NVIDIA)']);
  const fixed = adsFingerprint(profile('1', 'x', {
    timezone: { mode: 'manual', value: 'America/Toronto' }, locale: { mode: 'manual', value: 'en-CA,en;q=0.9' }, webrtc: { mode: 'real' },
    geolocation: { mode: 'manual', latitude: 43.65107, longitude: -79.347015 }, screen: { mode: 'real', resolution: '1920x1080' }, webglInfo: { mode: 'real' }, useragent: null
  }));
  assert.deepEqual([fixed.automatic_timezone, fixed.timezone, fixed.language_switch, fixed.language], ['0', 'America/Toronto', '0', ['en-CA', 'en']]);
  assert.deepEqual([fixed.location_switch, fixed.latitude, fixed.longitude], ['0', '43.651070', '-79.347015']);
  assert.deepEqual([fixed.webrtc, fixed.screen_resolution, fixed.webgl, fixed.random_ua.ua_system_version], ['proxy', 'none', '3', ['Windows 10']]);
  const update = adsFingerprint(profile('1', 'x', { webglInfo: null, useragent: null }), { update: true });
  assert.deepEqual(['webgl' in update, 'random_ua' in update], [false, false]);
});

test('proxy: tipos aceitos passam inteiros e os outros param a migração', () => {
  assert.deepEqual(adsProxy({ type: 'socks5', host: '1.2.3.4', port: 1080, login: 'u', password: 'p', changeIpUrl: 'https://troca.exemplo/ip' }),
    { proxy_soft: 'other', proxy_type: 'socks5', proxy_host: '1.2.3.4', proxy_port: '1080', proxy_user: 'u', proxy_password: 'p', proxy_url: 'https://troca.exemplo/ip' });
  assert.deepEqual(adsProxy({ type: 'http', host: 'h', port: 80 }), { proxy_soft: 'other', proxy_type: 'http', proxy_host: 'h', proxy_port: '80' });
  assert.throws(() => adsProxy(null), /sem proxy/);
  assert.throws(() => adsProxy({ type: 'ssh', host: 'h', port: 22 }), /não aceita proxy do tipo ssh/);
});

test('migração completa: cria, confere, não repete e não mostra segredo', async t => {
  const w = await world(t, {
    profiles: { 909651450: profile('909651450', 'FB-007 · Sarah'), 909651472: profile('909651472', 'Outra', { running: true }) },
    cookies: { 909651450: login('700'), 909651472: login('800') }
  });
  const targets = parseTargets(['FB-007=909651450', 'FB-008=909651472']);
  const first = await w.run(targets);
  assert.deepEqual(first.map(a => [a.code, a.situacao, a.adspower, a.cookies, a.login_conferido]), [['FB-007', 'criado', 'k1novo0', 2, true], ['FB-008', 'criado', 'k1novo1', 2, true]]);
  assert.deepEqual(w.ads.map(p => p.name), ['FB-007 · Sarah', 'FB-008 · Outra']);
  assert.deepEqual(w.ads.map(p => [p.remark, p.group_id, p.platform]), [[remarkOf('909651450'), '0', 'facebook.com'], [remarkOf('909651472'), '0', 'facebook.com']]);
  assert.deepEqual([w.ads[0].user_proxy_config.proxy_user, w.ads[0].user_proxy_config.proxy_password], ['usuario-proxy', 'SENHA-PROXY']);
  assert.match(w.lines.join('\n'), /FB-008 · ATENÇÃO: este perfil está aberto/);
  assert.equal(w.saves.length, 2);

  // De novo: atualiza a cópia que ninguém abriu e preserva a que já está em uso.
  w.ads[1].last_open_time = '1766350000';
  const before = w.ads[1].cookie;
  const second = await w.run(targets);
  assert.deepEqual(second.map(a => [a.situacao, a.adspower]), [['atualizado', 'k1novo0'], ['mantido', 'k1novo1']]);
  assert.equal(w.ads.length, 2);
  assert.equal(w.ads[1].cookie, before);

  const shown = [...w.lines, ...w.saves].join('\n');
  for (const secret of ['SEGREDO-XS', 'SENHA-PROXY', 'usuario-proxy', 'chave-dolphin', 'chave-adspower', 'proxy.exemplo.ca']) assert.ok(!shown.includes(secret), secret);
  // Cada chave só vai para o programa dela.
  for (const c of w.calls) assert.equal(c.key, c.path.startsWith('/dolphin') ? 'Bearer chave-dolphin' : 'Bearer chave-adspower');
});

test('conta com problema não é criada e não atrapalha as outras', async t => {
  const w = await world(t, {
    profiles: {
      900000001: profile('900000001', 'FB-101', { proxy: null }), 900000002: profile('900000002', 'FB-102'),
      900000003: profile('900000003', 'FB-103'), 900000005: profile('900000005', 'FB-105')
    },
    cookies: { 900000001: login('1'), 900000002: login('2').slice(0, 1), 900000003: [], 900000005: login('5') }
  });
  const result = await w.run(parseTargets(['FB-101=900000001', 'FB-102=900000002', 'FB-103=900000003', 'FB-104=900000004', 'FB-105=900000005']));
  assert.deepEqual(result.map(a => a.situacao), ['falhou', 'falhou', 'falhou', 'falhou', 'criado']);
  assert.match(result[0].erro, /sem proxy/);
  assert.match(result[1].erro, /não têm o login/);
  assert.match(result[2].erro, /não devolveu cookies/);
  assert.match(result[3].erro, /não encontrado/);
  assert.equal(w.ads.length, 1);
});

test('sem proxy: só com a opção, e sem apagar o que foi adicionado no AdsPower', async t => {
  const w = await world(t, {
    profiles: {
      909651450: profile('909651450', 'FB-007', { proxy: null }), 909651472: profile('909651472', 'FB-008', { proxy: {} }),
      909497971: profile('909497971', 'FB-001')
    },
    cookies: { 909651450: login('700'), 909651472: login('800'), 909497971: login('100') }
  });
  const targets = parseTargets(['FB-007=909651450', 'FB-008=909651472', 'FB-001=909497971']);
  const refused = await w.run(targets.slice(0, 2));
  assert.deepEqual(refused.map(a => a.situacao), ['falhou', 'falhou']);
  assert.equal(w.ads.length, 0);
  const first = await w.run(targets, { withoutProxy: true });
  assert.deepEqual(first.map(a => [a.situacao, a.falta_proxy, a.login_conferido]), [['criado', true, true], ['criado', true, true], ['criado', undefined, true]]);
  assert.deepEqual(w.ads.map(p => p.user_proxy_config.proxy_soft), ['no_proxy', 'no_proxy', 'other']);
  assert.equal(w.ads[2].user_proxy_config.proxy_host, 'proxy.exemplo.ca');
  assert.match(w.lines.join('\n'), /FB-007 · FALTA O PROXY/);
  assert.doesNotMatch(w.lines.join('\n'), /FB-001 · FALTA O PROXY/);
  // O proxy entrou pelo AdsPower: uma nova cópia dos cookies não mexe nele.
  w.ads[0].user_proxy_config = { proxy_soft: 'other', proxy_type: 'socks5', proxy_host: 'novo.ca', proxy_port: '1080' };
  const second = await w.run(targets.slice(0, 2), { withoutProxy: true });
  assert.deepEqual(second.map(a => [a.situacao, a.falta_proxy]), [['atualizado', undefined], ['atualizado', true]]);
  assert.equal(w.ads[0].user_proxy_config.proxy_host, 'novo.ca');
  assert.equal(w.ads.length, 3);
});

test('cópia diferente do original vira alerta para conferir', async t => {
  const base = { profiles: { 909651450: profile('909651450', 'FB-007') }, cookies: { 909651450: login('700') } };
  const targets = parseTargets(['FB-007=909651450']);
  const proxy = await (await world(t, { ...base, tamper: { proxy: { proxy_host: 'outro' } } })).run(targets);
  assert.deepEqual([proxy[0].situacao, /proxy/.test(proxy[0].erro)], ['conferir', true]);
  const other = await (await world(t, { ...base, tamper: { cookies: JSON.stringify(login('999')) } })).run(targets);
  assert.deepEqual([other[0].situacao, /não são os desta conta/.test(other[0].erro)], ['conferir', true]);
  const old = await (await world(t, { ...base, tamper: { noCookies: true } })).run(targets);
  assert.deepEqual([old[0].situacao, old[0].erro, old[0].login_conferido], ['criado', undefined, false]);
});

test('chave recusada, programa fechado e limite de uma chamada por segundo', async t => {
  const w = await world(t, { profiles: {}, cookies: {} });
  await assert.rejects(adsClient('errada-errada', w.base, 0).list(), /Require api-key/);
  await assert.rejects(dolphinClient('errada-errada', { dolphin: w.base + '/dolphin', sync: w.base }).check(), /recusou a chave/);
  await assert.rejects(adsClient('chave-adspower', 'http://127.0.0.1:9', 0).list(), /não respondeu.*aberto/);
  // Uma chave com quebra de linha faz o fetch falhar citando o cabeçalho.
  await assert.rejects(dolphinClient('SEGREDO\nQUEBRADO', { dolphin: w.base + '/dolphin' }).check(), e => !/SEGREDO/.test(e.message));
  w.calls.length = 0;
  const api = w.client(200);
  await api.list();
  await api.list();
  assert.ok(w.calls[1].at - w.calls[0].at >= 180);
});

test('a chave digitada ou colada não aparece na tela', async () => {
  const terminal = () => {
    const stdin = Object.assign(new EventEmitter(), { isTTY: true, raw: [], setEncoding() {}, setRawMode(v) { this.raw.push(v); }, resume() {}, pause() {} });
    const shown = [];
    return { stdin, stdout: { write: s => shown.push(s) }, shown };
  };
  const paste = terminal();
  const pasted = askKey('Chave: ', paste);
  paste.stdin.emit('data', '\u001b[200~Bearer abc.DEF-123\u001b[201~');
  paste.stdin.emit('data', '\r');
  assert.equal(await pasted, 'abc.DEF-123');
  assert.deepEqual([paste.shown.join(''), paste.stdin.raw, paste.stdin.listenerCount('data')], ['Chave: \n', [true, false], 0]);
  const typing = terminal();
  const typed = askKey('Chave: ', typing);
  for (const ch of 'chavx\u007fe\n') typing.stdin.emit('data', ch);
  assert.equal(await typed, 'chave');
  assert.equal(typing.shown.join(''), 'Chave: \n');
});

test('sem terminal, o comando explica e não faz nada', () => {
  const script = fileURLToPath(new URL('../scripts/migrate-adspower.mjs', import.meta.url));
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', input: '', timeout: 20000 });
  const none = run();
  assert.deepEqual([none.status, /Informe as contas/.test(none.stderr)], [1, true]);
  const piped = run('--sem-proxy', 'FB-007=909651450');
  assert.deepEqual([piped.status, /direto no terminal/.test(piped.stderr)], [1, true]);
});
