// Instala o AdsPower na VPS, sem janela, para o agente abrir as contas migradas.
// Rode no terminal, para digitar a chave do AdsPower e a senha da VPS:
//   node scripts/adspower-vps.mjs              instala, ou troca a chave
//   node scripts/adspower-vps.mjs --conferir   só confere, sem alterar nada
//   node scripts/adspower-vps.mjs --agente     só atualiza o agente
// Pode ser repetido: o que já está pronto não é refeito. O Dolphin não é tocado.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { connect as openSocket } from 'node:net';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { blockedPorts } from './adspower-check.mjs';
import { adsClient, askKey } from './migrate-adspower.mjs';

const vps = '157.173.204.250';
const sshArgs = ['-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=30', '-o', 'ForwardAgent=no', '-o', 'ClearAllForwardings=yes', `root@${vps}`];
const root = fileURLToPath(new URL('../', import.meta.url));

// Instalador do site oficial. O MD5 é o que o servidor deles informa.
export const release = {
  version: '8.11.17',
  url: 'https://version-v2.adspower.net/software/linux-x64-global/8.11.17/AdsPower-Global-8.11.17-x64.deb',
  size: 338675470,
  md5: 'a333e894a2157f42e3ac118902694fa7'
};

const checkCode = (accounts, download) => `node --input-type=module - <<'END_CHECK'
${readFileSync(new URL('./adspower-check.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n')}
process.exitCode = await check(${JSON.stringify(accounts)}, { download: ${download} }) ? 0 : 1;
END_CHECK`;

// O script chega pela entrada do SSH. Dentro de uma função, com a entrada
// fechada, nenhum comando consome o resto dele por engano.
const remote = body => `set -euo pipefail
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1 LC_ALL=C.UTF-8
umask 022
fail() { echo "PAROU: $1"; exit 1; }
main() {
${body}
}
main </dev/null
`;

// O agente antigo não lê a chave do arquivo e precisa ser atualizado.
const agentState = `if grep -q '/etc/adspower/chave' /root/central-contas-fb/agent/warm.mjs; then echo '@agente novo'; else echo '@agente antigo'; fi`;

export function installScript(key, accounts, file = release) {
  if (!/^[\x21-\x26\x28-\x7e]{8,}$/.test(key)) throw new Error('Chave do AdsPower em formato inesperado.');
  return remote(`. /etc/os-release
[ "$ID $VERSION_ID $(uname -m)" = 'ubuntu 24.04 x86_64' ] || fail 'Esta instalação foi feita para o Ubuntu 24.04 de 64 bits.'
[ "$(df -m --output=avail / | tail -1)" -gt 5000 ] || fail 'A VPS tem menos de 5 GB livres.'
systemctl is-active --quiet xvfb || fail 'A tela virtual da VPS (xvfb) está parada.'
if pgrep -u adspower -f 'chrome_[0-9]+/' >/dev/null 2>&1; then
  fail 'Há um perfil aberto no AdsPower da VPS. Rode de novo quando a sessão terminar.'
fi
if ss -ltnH 'sport = :50325' | grep -q . && ! systemctl is-active --quiet adspower; then
  fail 'Outro programa da VPS já usa a porta 50325.'
fi

installed=$(dpkg-query -W -f='\${db:Status-Status} \${Version}' adspower-global 2>/dev/null || true)
if [ "\${installed%% *}" = installed ] && dpkg --compare-versions "\${installed#* }" ge '${file.version}'; then
  echo "O AdsPower \${installed#* } já está instalado."
else
  echo 'Baixando o AdsPower ${file.version} do site oficial (${Math.round(file.size / 1e6)} MB)...'
  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT
  chmod 755 "$work"
  curl -fsSL --retry 3 --connect-timeout 20 --max-time 1200 -o "$work/adspower.deb" '${file.url}' || fail 'O download não terminou. Rode de novo.'
  if [ "$(stat -c %s "$work/adspower.deb")" != ${file.size} ] || ! echo "${file.md5}  $work/adspower.deb" | md5sum --status -c -; then
    fail 'O arquivo baixado é diferente do que está no site oficial. Nada foi instalado.'
  fi
  echo 'Arquivo conferido. Instalando...'
  apt-get -o DPkg::Lock::Timeout=300 update > "$work/apt.log" 2>&1 || true
  if ! apt-get -o DPkg::Lock::Timeout=300 install -y --no-install-recommends "$work/adspower.deb" curl iptables libgbm1 libasound2t64 >> "$work/apt.log" 2>&1; then
    tail -15 "$work/apt.log"
    fail 'O Ubuntu não concluiu a instalação.'
  fi
fi

id -u adspower >/dev/null 2>&1 || useradd --create-home --shell /usr/sbin/nologin adspower
key=$(printf %s '${Buffer.from(key).toString('base64')}' | base64 -d)
install -d -m 700 /etc/adspower
(umask 077; printf "ADSPOWER_API_KEY='%s'\\n" "$key" > /etc/adspower/chave.nova)
mv /etc/adspower/chave.nova /etc/adspower/chave

cat > /usr/local/sbin/adspower-portas <<'END_PORTS'
#!/bin/sh
# O AdsPower atende em todas as redes. Só a própria VPS pode usar as portas dele.
for table in iptables ip6tables; do
  [ "$table" = iptables ] || [ -e /proc/net/if_inet6 ] || continue
  set -- INPUT ! -i lo -p tcp -m multiport --dports ${blockedPorts.map(([from, to]) => from === to ? from : `${from}:${to}`).join(',')} -j DROP
  "$table" -w 10 -C "$@" 2>/dev/null || "$table" -w 10 -I "$@" || exit 1
done
END_PORTS
chmod 755 /usr/local/sbin/adspower-portas

cat > /etc/systemd/system/adspower.service <<'END_UNIT'
[Unit]
Description=AdsPower sem janela, para o agente de aquecimento
Wants=network-online.target xvfb.service
After=network-online.target xvfb.service

[Service]
User=adspower
WorkingDirectory=~
Environment=DISPLAY=:99
EnvironmentFile=/etc/adspower/chave
ExecStartPre=+/usr/local/sbin/adspower-portas
ExecStart=/usr/bin/adspower_global --headless=true --api-key=\${ADSPOWER_API_KEY} --api-port=50325
Restart=always
RestartSec=15

[Install]
WantedBy=multi-user.target
END_UNIT
systemctl daemon-reload
systemctl enable --quiet adspower
echo 'Ligando o AdsPower. A primeira vez pode levar 2 minutos...'
since=$(date '+%F %T')
systemctl restart adspower || true
ready=
for _ in $(seq 60); do
  if curl -fsS -m 3 http://127.0.0.1:50325/status 2>/dev/null | grep -q '"code":0'; then ready=1; break; fi
  [ "$(systemctl show -p NRestarts --value adspower)" -lt 3 ] || break
  sleep 2
done
if [ -z "$ready" ]; then
  log=$(journalctl -u adspower --since "$since" -n 40 --no-pager -o cat 2>/dev/null || true)
  systemctl disable --now --quiet adspower || true
  printf '%s\\n' "\${log//"$key"/…}"
  fail 'O AdsPower não ligou na VPS, e ficou desligado. O texto acima mostra o motivo.'
fi
echo 'AdsPower ligado na VPS.'
${agentState}
${checkCode(accounts, true)}`);
}

export function statusScript(accounts) {
  return remote(`[ -f /etc/adspower/chave ] || fail 'O AdsPower ainda não está instalado na VPS.'
echo "AdsPower na VPS: $(systemctl is-active adspower || true)"
curl -fsS -m 5 http://127.0.0.1:50325/status 2>/dev/null | grep -q '"code":0' || fail 'O AdsPower da VPS não respondeu.'
${agentState}
${checkCode(accounts, false)}`);
}

// Com muitas tentativas de entrada de robôs, o SSH da VPS derruba conexões
// novas antes de pedir a senha. O código 255 é da conexão, não do script.
export async function runRemote(script, { open = spawn, say = console.log, wait = 3000 } = {}) {
  const facts = {};
  for (let attempt = 1; ; attempt++) {
    const ssh = open('ssh', [...sshArgs, 'bash -se'], { stdio: ['pipe', 'pipe', 'inherit'] });
    const closed = once(ssh, 'close');
    ssh.stdin.on('error', () => {});
    ssh.stdin.end(script);
    for await (const line of createInterface({ input: ssh.stdout })) {
      const fact = /^@(\w+) ?(.*)$/.exec(line);
      if (fact) facts[fact[1]] = fact[2]; else say(line);
    }
    const [status] = await closed;
    if (status !== 255 || attempt === 4) return { status, facts };
    say(`A conexão com a VPS caiu. Tentando de novo (${attempt + 1} de 4)...`);
    await new Promise(resolve => setTimeout(resolve, wait));
  }
}

// Confere de fora, deste computador, se as portas ficaram mesmo fechadas.
export async function reachable(ports, host = vps) {
  const open = await Promise.all(ports.map(port => new Promise(resolve => {
    const socket = openSocket({ host, port, timeout: 5000 });
    const end = result => { socket.destroy(); resolve(result); };
    socket.once('connect', () => end(true)).once('timeout', () => end(false)).once('error', () => end(false));
  })));
  return ports.filter((_, i) => open[i]);
}

function migratedAccounts() {
  const sql = "SELECT code, adspower_profile_id AS id FROM accounts WHERE adspower_profile_id IS NOT NULL AND platform = 'facebook' ORDER BY code";
  try {
    const raw = execFileSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'd1', 'execute', 'DB', '--remote', '--json', '--command', sql],
      { cwd: root, encoding: 'utf8', timeout: 60000, stdio: ['ignore', 'pipe', 'ignore'] });
    return JSON.parse(raw)[0].results.map(({ code, id }) => ({ code, id }));
  } catch {
    throw new Error('Não consegui ler as contas na Central. Rode "npx wrangler login" e tente de novo. Nada foi alterado.');
  }
}

// O AdsPower aberto neste computador confere a chave antes de ir para a VPS.
async function readKey(accounts) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const key = await askKey('Chave da API do AdsPower (não aparece na tela), depois Enter: ');
    if (!/^[\x21-\x26\x28-\x7e]{8,}$/.test(key)) {
      console.log('  Chave vazia ou incompleta. Copie e cole de novo.');
      continue;
    }
    try {
      await adsClient(key).find(accounts[0]?.id || 'k0');
      console.log(`  Chave aceita (${key.length} caracteres).`);
      return key;
    } catch (e) {
      if (/recusou/.test(e.message)) { console.log(`  Não entrou: ${e.message}.`); continue; }
      console.log('  O AdsPower deste computador está fechado. A chave será conferida na VPS.');
      return key;
    }
  }
  throw new Error('Chave não aceita. Nada foi alterado na VPS.');
}

// A VPS espera a senha por 2 minutos. Só abra a conexão com alguém na tela.
async function updateAgent(step = '') {
  await askKey(`${step}Agora o agente. Aperte Enter e digite a senha da VPS quando ela for pedida.`);
  process.exitCode = spawnSync(process.execPath, ['scripts/deploy-history.mjs', '--agent-stop'], { cwd: root, stdio: 'inherit' }).status ?? 1;
}

async function main() {
  if (process.argv.includes('--agente')) return updateAgent();
  const onlyCheck = process.argv.includes('--conferir');
  const accounts = migratedAccounts();
  console.log(`Contas ligadas ao AdsPower na Central: ${accounts.map(a => a.code).join(', ') || 'nenhuma'}\n`);
  let script;
  if (onlyCheck) script = statusScript(accounts);
  else {
    console.log('1. Chave do AdsPower. No AdsPower, abra Automação → API para copiar.');
    script = installScript(await readKey(accounts), accounts);
    console.log('');
  }
  console.log(`${onlyCheck ? '' : '2. '}Senha da VPS. Ela não aparece enquanto você digita.`);
  const { status, facts } = await runRemote(script);
  if (status !== 0) {
    console.log('\nNão terminou. O agente e o Dolphin continuam como estavam.');
    process.exitCode = 1;
    return;
  }
  // As de costume entram sempre, mesmo se a VPS não listar nenhuma.
  const ports = new Set([20408, 20725, 50325, ...(facts.portas || '').split(',').filter(Boolean).map(Number)]);
  const exposed = await reachable([...ports]);
  if (exposed.length) {
    console.log(`\nATENÇÃO: estas portas do AdsPower estão abertas para a internet: ${exposed.join(', ')}. Não retome as contas.`);
    process.exitCode = 1;
    return;
  }
  console.log('Portas do AdsPower fechadas para a internet.');
  if (onlyCheck || facts.agente === 'novo') return console.log('\nPronto.');
  console.log('');
  await updateAgent('3. ');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(e => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
