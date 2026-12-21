import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { blockedPorts, check, proxyExit, publicPorts } from '../scripts/adspower-check.mjs';
import { installScript, reachable, release, runRemote, statusScript } from '../scripts/adspower-vps.mjs';

const accounts = [{ code: 'FB-007', id: 'k1a2b3c' }, { code: 'FB-008', id: 'k1a2b3d' }];

// O bash que vem com o Git, mesmo quando o terminal não o encontra sozinho.
const bash = process.platform === 'win32'
  ? join(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '../../../bin/bash.exe') : '/bin/bash';
const withBash = { skip: !existsSync(bash) && 'bash não encontrado neste computador' };

// Uma VPS de mentira: os comandos do sistema só anotam o que receberam, e as
// pastas do sistema apontam para uma pasta temporária.
function fakeVps(t, { installed = '', api = true, busy = false, agent = 'antigo', deb = 'conteúdo do instalador', portUsed = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'central-vps-')).replaceAll('\\', '/');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const folder of ['bin', 'etc/systemd/system', 'usr/local/sbin', 'root/central-contas-fb/agent']) mkdirSync(join(root, folder), { recursive: true });
  writeFileSync(join(root, 'etc/os-release'), 'ID=ubuntu\nVERSION_ID="24.04"\n');
  writeFileSync(join(root, 'root/central-contas-fb/agent/warm.mjs'), agent === 'novo' ? root + '/etc/adspower/chave' : '// antigo');
  const log = `${root}/chamadas`;
  const command = (name, body = '') => {
    writeFileSync(join(root, 'bin', name), `#!/bin/bash\nprintf '%s\\n' "${name} $*" >> '${log}'\n${body}\n`);
    chmodSync(join(root, 'bin', name), 0o755);
  };
  writeFileSync(log, '');
  command('uname', 'echo x86_64');
  command('df', 'printf "Avail\\n187252\\n"');
  command('pgrep', `exit ${busy ? 0 : 1}`);
  command('ss', portUsed ? 'echo LISTEN' : '');
  command('dpkg-query', `printf %s '${installed}'; [ -n '${installed}' ]`);
  command('dpkg', `[ "$2" = "$4" ] || [ "$2" = 9.0.0 ]`);
  command('apt-get', 'for a in "$@"; do case "$a" in *.deb) [ -f "$a" ] || exit 9;; esac; done; echo "saída longa do apt"');
  command('id', 'exit 1');
  command('useradd');
  // O Windows não aceita a permissão de pasta. O teste confere o pedido.
  command('install', 'mkdir -p "${!#}"');
  command('sleep');
  command('journalctl', `echo "falha ao entrar com $(sed -n "s/^ADSPOWER_API_KEY='\\(.*\\)'$/\\1/p" '${root}/etc/adspower/chave')"`);
  command('systemctl', `case "$*" in *NRestarts*) echo ${api ? 0 : 3};; 'is-active --quiet adspower') exit ${portUsed ? 1 : 0};; 'is-active adspower') echo active;; esac`);
  command('curl', `out=; for a in "$@"; do [ "$prev" = -o ] && out=$a; prev=$a; done
if [ -n "$out" ]; then printf %s '${deb}' > "$out"; else ${api ? `echo '{"code":0,"msg":"success"}'` : 'exit 7'}; fi`);
  command('node', `cat > '${root}/programa.mjs'`);
  const local = text => text.replace(/(?<![\w.:])\/(etc|usr|root|proc)\//g, `${root}/$1/`);
  return {
    read: path => readFileSync(join(root, path), 'utf8').replaceAll(root, ''),
    exists: path => existsSync(join(root, path)),
    calls: () => readFileSync(log, 'utf8').replaceAll(root, '').trim().split('\n'),
    run(script) {
      const result = spawnSync(bash, ['-se'], { input: `export PATH='${root}/bin':"$PATH"\n` .replace(/'([A-Za-z]):\//, (_, drive) => `'/${drive.toLowerCase()}/`) + local(script), encoding: 'utf8', timeout: 60000 });
      return { status: result.status, output: result.stdout + result.stderr };
    }
  };
}
const fake = text => ({ version: '8.11.17', url: 'https://exemplo.test/adspower.deb', size: Buffer.byteLength(text), md5: createHash('md5').update(text).digest('hex') });

test('instalação: confere o arquivo oficial, guarda a chave só para o root, fecha as portas e liga o serviço', withBash, t => {
  const vps = fakeVps(t);
  const key = `Ab1$HOME"\`x\`\\n%s&+/=`;
  const { status, output } = vps.run(installScript(key, accounts, fake('conteúdo do instalador')));
  assert.equal(status, 0, output);
  assert.equal(vps.read('etc/adspower/chave'), `ADSPOWER_API_KEY='${key}'\n`);
  const calls = vps.calls();
  const at = text => calls.findIndex(call => call.includes(text));
  assert.ok(at('https://exemplo.test/adspower.deb') < at('install -y --no-install-recommends'), calls.join('\n'));
  assert.ok(at('install -y') < at('useradd --create-home --shell /usr/sbin/nologin adspower'));
  assert.ok(at('systemctl enable --quiet adspower') < at('systemctl restart adspower'));
  assert.ok(calls.includes('install -d -m 700 /etc/adspower'));
  assert.ok(!calls.some(call => /dolphin|warmup-agent/.test(call)), 'a instalação mexeu em outro serviço');
  const unit = vps.read('etc/systemd/system/adspower.service');
  assert.match(unit, /^User=adspower$/m);
  assert.match(unit, /^EnvironmentFile=\/etc\/adspower\/chave$/m);
  assert.match(unit, /^ExecStartPre=\+\/usr\/local\/sbin\/adspower-portas$/m);
  assert.match(unit, /^ExecStart=\/usr\/bin\/adspower_global --headless=true --api-key=\$\{ADSPOWER_API_KEY\} --api-port=50325$/m);
  assert.match(vps.read('usr/local/sbin/adspower-portas'), /INPUT ! -i lo -p tcp -m multiport --dports 20408:20488,20725:20825,50325 -j DROP/);
  assert.match(output, /@agente antigo/);
  // A chave não aparece na tela, nos comandos da instalação nem no arquivo do serviço.
  for (const text of [output, ...calls, unit]) assert.ok(!text.includes(key));
  assert.ok(!installScript(key, accounts).includes(key));
  const program = vps.read('programa.mjs');
  assert.match(program, /await check\(\[\{"code":"FB-007","id":"k1a2b3c"\},.*\], \{ download: true \}\)/);
  writeFileSync(join(tmpdir(), `central-programa-${process.pid}.mjs`), program);
  t.after(() => rmSync(join(tmpdir(), `central-programa-${process.pid}.mjs`), { force: true }));
  execFileSync(process.execPath, ['--check', join(tmpdir(), `central-programa-${process.pid}.mjs`)]);
});

test('instalação repetida não baixa de novo, e uma versão mais nova é mantida', withBash, t => {
  for (const version of [release.version, '9.0.0']) {
    const vps = fakeVps(t, { installed: `installed ${version}`, agent: 'novo' });
    const { status, output } = vps.run(installScript('chave-nova-123', accounts));
    assert.equal(status, 0, output);
    assert.match(output, new RegExp(`O AdsPower ${version} já está instalado`));
    assert.match(output, /@agente novo/);
    // É por este caminho que a instalação reconhece o agente atualizado.
    assert.ok(readFileSync('agent/warm.mjs', 'utf8').includes("'/etc/adspower/chave'"));
    assert.ok(!vps.calls().some(call => /adspower\.net|^apt-get/.test(call)));
    assert.equal(vps.read('etc/adspower/chave'), "ADSPOWER_API_KEY='chave-nova-123'\n");
  }
});

test('instalação para antes de mudar qualquer coisa com arquivo errado, perfil aberto ou porta ocupada', withBash, t => {
  for (const [options, message] of [
    [{ deb: 'outro conteúdo' }, /diferente do que está no site oficial/],
    [{ busy: true }, /Há um perfil aberto no AdsPower/],
    [{ portUsed: true }, /Outro programa da VPS já usa a porta/]
  ]) {
    const vps = fakeVps(t, options);
    const { status, output } = vps.run(installScript('chave-de-teste', accounts, fake('conteúdo do instalador')));
    assert.equal(status, 1);
    assert.match(output, message);
    assert.ok(!vps.calls().some(call => /^apt-get|^useradd|enable|restart/.test(call)), vps.calls().join('\n'));
    assert.ok(!vps.exists('etc/adspower') && !vps.exists('etc/systemd/system/adspower.service'));
  }
});

test('AdsPower que não liga: motivo na tela sem a chave, e o serviço não fica tentando', withBash, t => {
  const vps = fakeVps(t, { api: false });
  const { status, output } = vps.run(installScript('chave&secreta$1', accounts, fake('conteúdo do instalador')));
  assert.equal(status, 1);
  assert.match(output, /falha ao entrar com …/);
  assert.match(output, /PAROU: O AdsPower não ligou/);
  assert.ok(!output.includes('secreta'));
  assert.ok(vps.calls().includes('systemctl disable --now --quiet adspower'));
  assert.ok(!vps.exists('programa.mjs'));
});

test('a conferência não altera nada, e a chave em formato estranho nem chega à VPS', withBash, t => {
  const missing = fakeVps(t);
  assert.match(missing.run(statusScript(accounts)).output, /PAROU: O AdsPower ainda não está instalado/);
  const vps = fakeVps(t, { agent: 'novo' });
  vps.run(installScript('chave-de-teste', accounts, fake('conteúdo do instalador')));
  const before = vps.calls().length;
  const { status, output } = vps.run(statusScript(accounts));
  assert.equal(status, 0, output);
  assert.ok(vps.calls().slice(before).every(call => /^(systemctl is-active|curl -fsS -m 5|node )/.test(call)), vps.calls().slice(before).join('\n'));
  assert.match(vps.read('programa.mjs'), /\{ download: false \}/);
  for (const key of ['', 'curta', "aspas'simples", 'com espaço dentro', 'linha\nnova-chave']) assert.throws(() => installScript(key, accounts), /formato inesperado/);
});

// Um AdsPower de mentira com as respostas do aplicativo 8.11.17.
async function fakeAds(t, { proxies = {}, refuse, kernels = [{ kernel_type: 'Chrome', kernel: '143', is_downloaded: false }], steps = [] } = {}) {
  const requests = [];
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : undefined;
    requests.push([req.method, req.url, body]);
    const reply = data => res.end(JSON.stringify({ code: 0, msg: 'success', data }));
    if (refuse) return res.end(JSON.stringify({ code: -1, msg: refuse }));
    if (req.headers.authorization !== 'Bearer chave-de-teste') return res.end(JSON.stringify({ code: -1, msg: 'Require api-key' }));
    if (req.url.endsWith('/list')) {
      const [id] = body.profile_id;
      return reply({ list: id in proxies ? [{ profile_id: id, fbcc_proxy_acc_id: '', ...proxies[id] }] : [] });
    }
    if (req.url.includes('/kernels')) return reply({ list: kernels });
    if (req.url.endsWith('/ua')) return reply({ list: body.profile_id.map(id => ({ profile_id: id, ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36' })) });
    reply(steps.shift() || { status: 'completed' });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return { base: `http://127.0.0.1:${server.address().port}`, requests };
}
const proxyOf = (host, extra = {}) => ({ user_proxy_config: { proxy_soft: 'other', proxy_type: 'socks5', proxy_host: host, proxy_port: '1080', proxy_user: 'usuario-proxy', proxy_password: 'SENHA"PROXY', ...extra } });
const leaves = exits => async (bin, args, input) => {
  assert.deepEqual([bin, args], ['curl', ['-K', '-']]);
  const host = /proxy = "\w+:\/\/([^:"]+)/.exec(input)[1];
  return exits[host] ? { ok: true, stdout: `fl=1\nip=${exits[host][0]}\nloc=${exits[host][1]}\n` } : { ok: false, stdout: '' };
};
async function inspect(t, options, { exits = {}, ports = [20408, 50325], download = true } = {}) {
  const ads = await fakeAds(t, options);
  const lines = [];
  const ok = await check(accounts, { base: ads.base, key: 'chave-de-teste', exec: leaves(exits), ports: async () => ports, download, say: line => lines.push(line), wait: async () => {} });
  assert.doesNotMatch(lines.join('\n'), /usuario-proxy|SENHA|exemplo\.ca|10\.0\.0|chave-de-teste/);
  return { ok, lines, paths: ads.requests.map(([, url]) => url.replace(/^.*\//, '')) };
}

test('conferência na VPS: contas, país do proxy e download do navegador, sem mostrar o proxy', async t => {
  const good = await inspect(t, { proxies: { k1a2b3c: proxyOf('um.exemplo.ca'), k1a2b3d: proxyOf('dois.exemplo.ca') },
    steps: [{ status: 'pending', progress: 0 }, { status: 'downloading', progress: 12 }, { status: 'downloading', progress: 61.4 }, { status: 'installing' }] },
  { exits: { 'um.exemplo.ca': ['10.0.0.1', 'CA'], 'dois.exemplo.ca': ['10.0.0.2', 'BR'] } });
  assert.deepEqual([good.ok, good.lines], [true, [
    '@portas 20408,50325',
    'FB-007: perfil encontrado, com proxy funcionando. País: Canadá.',
    'FB-008: perfil encontrado, com proxy funcionando. País: Brasil.',
    'Baixando o navegador do AdsPower (Chrome 143): 0%',
    'Baixando o navegador do AdsPower (Chrome 143): 61%',
    'Navegador do AdsPower (Chrome 143) pronto.'
  ]]);
  const problems = await inspect(t, { proxies: { k1a2b3c: { user_proxy_config: { proxy_soft: 'no_proxy' } } }, kernels: [{ kernel_type: 'Chrome', kernel: '143', is_downloaded: true }] });
  assert.equal(problems.ok, true);
  assert.match(problems.lines[1], /^FB-007: .*SEM PROXY/);
  assert.match(problems.lines[2], /^FB-008: o perfil k1a2b3d não aparece/);
  assert.equal(problems.lines[3], 'Navegador do AdsPower (Chrome 143) pronto.');
  assert.ok(!problems.paths.includes('download-kernel'));
  const same = await inspect(t, { proxies: { k1a2b3c: proxyOf('um.exemplo.ca'), k1a2b3d: proxyOf('um.exemplo.ca') } }, { exits: { 'um.exemplo.ca': ['10.0.0.1', 'CA'] } });
  assert.ok(same.lines.includes('Atenção: FB-007 e FB-008 saem pelo mesmo endereço. Use um proxy para cada conta.'));
  const hidden = await inspect(t, { proxies: { k1a2b3c: proxyOf('um.exemplo.ca', { proxy_password: '******' }), k1a2b3d: { user_proxy_config: {}, fbcc_proxy_acc_id: '12' } } });
  assert.equal(hidden.lines.filter(line => /esconde os dados/.test(line)).length, 2);
  const down = await inspect(t, { proxies: { k1a2b3c: proxyOf('fora.exemplo.ca') } });
  assert.match(down.lines[1], /o proxy não respondeu a partir da VPS/);
});

test('conferência na VPS: chave recusada e porta sem bloqueio impedem o uso, e "só conferir" não baixa nada', async t => {
  for (const refuse of ['Require api-key', 'API Key mismatch. Please replace it']) {
    const { ok, lines } = await inspect(t, { refuse });
    assert.deepEqual([ok, /recusou a chave/.test(lines.at(-1))], [false, true]);
  }
  const loose = await inspect(t, {}, { ports: [9222, 50325] });
  assert.deepEqual([loose.ok, loose.paths, /9222/.test(loose.lines.at(-1))], [false, [], true]);
  const only = await inspect(t, { proxies: { k1a2b3c: proxyOf('um.exemplo.ca') } }, { exits: { 'um.exemplo.ca': ['10.0.0.1', 'CA'] }, download: false });
  assert.equal(only.ok, true);
  assert.ok(!only.paths.includes('download-kernel'));
  assert.match(only.lines.at(-1), /ainda não baixado/);
});

test('proxy vai para o curl pela entrada, com aspas protegidas, e as portas públicas saem do ss', async () => {
  let sent;
  await proxyExit(proxyOf('um.exemplo.ca').user_proxy_config, async (...args) => { sent = args; return { ok: false, stdout: '' }; });
  assert.deepEqual(sent.slice(0, 2), ['curl', ['-K', '-']]);
  assert.ok(sent[2].includes('proxy = "socks5h://um.exemplo.ca:1080"\nproxy-user = "usuario-proxy:SENHA\\"PROXY"\n'));
  const table = `LISTEN 0 511 0.0.0.0:50325 0.0.0.0:* users:(("adspower_global",pid=10,fd=45))
LISTEN 0 511 *:20725 *:* users:(("adspower_global",pid=10,fd=46))
LISTEN 0 511 [::]:20408 [::]:* users:(("node",pid=11,fd=20))
LISTEN 0 10 127.0.0.1:9222 0.0.0.0:* users:(("SunBrowser",pid=12,fd=99))
LISTEN 0 10 [::ffff:127.0.0.1]:9333 *:* users:(("SunBrowser",pid=12,fd=98))
LISTEN 0 128 0.0.0.0:22 0.0.0.0:* users:(("sshd",pid=1,fd=3))
`;
  const ports = publicPorts(table, pid => ['10', '11', '12'].includes(pid));
  assert.deepEqual(ports, [20408, 20725, 50325]);
  assert.ok(ports.every(port => blockedPorts.some(([from, to]) => port >= from && port <= to)));
});

test('conexão derrubada pela VPS é refeita, e as portas são conferidas de fora', async t => {
  const said = [];
  const statuses = [255, 255, 0];
  const scripts = [];
  const open = () => {
    const ssh = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough() });
    const status = statuses.shift();
    let input = '';
    ssh.stdin.on('data', chunk => { input += chunk; });
    ssh.stdin.on('end', () => {
      scripts.push(input);
      ssh.stdout.end(status ? '' : 'AdsPower ligado na VPS.\n@agente antigo\n@portas 20408,50325\n');
      ssh.stdout.on('end', () => ssh.emit('close', status));
    });
    return ssh;
  };
  const result = await runRemote('script', { open, say: line => said.push(line), wait: 1 });
  assert.deepEqual(result, { status: 0, facts: { agente: 'antigo', portas: '20408,50325' } });
  assert.deepEqual(scripts, ['script', 'script', 'script']);
  assert.deepEqual(said, ['A conexão com a VPS caiu. Tentando de novo (2 de 4)...', 'A conexão com a VPS caiu. Tentando de novo (3 de 4)...', 'AdsPower ligado na VPS.']);
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const used = server.address().port;
  const spare = createServer();
  spare.listen(0, '127.0.0.1');
  await once(spare, 'listening');
  const closed = spare.address().port;
  spare.close();
  await once(spare, 'close');
  t.after(() => server.close());
  assert.deepEqual(await reachable([closed, used], '127.0.0.1'), [used]);
});
