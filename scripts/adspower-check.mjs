// Roda dentro da VPS, enviado por adspower-vps.mjs. Confere se o AdsPower de lá
// consegue abrir as contas do aquecimento. Não abre perfil nem altera conta, e
// nada do proxy ou da chave aparece na tela.
import { execFile } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';

// O AdsPower escolhe a primeira porta livre de cada faixa e atende em todas as
// redes. A instalação bloqueia estas para quem vem de fora da VPS.
export const blockedPorts = [[20408, 20488], [20725, 20825], [50325, 50325]];

const run = (bin, args, input = '') => new Promise(resolve => {
  const child = execFile(bin, args, { timeout: 30000 }, (error, stdout) => resolve({ ok: !error, stdout }));
  child.stdin.on('error', () => {});
  child.stdin.end(input);
});
const savedKey = () => /^ADSPOWER_API_KEY='([^']+)'$/m.exec(readFileSync('/etc/adspower/chave', 'utf8'))?.[1];

// Por onde a conta sai para a internet. As credenciais vão pela entrada do
// curl, para não aparecerem na lista de processos da VPS.
export async function proxyExit(proxy, exec = run) {
  const quote = value => `"${String(value).replace(/[\\"]/g, '\\$&')}"`;
  const type = proxy.proxy_type === 'socks5' ? 'socks5h' : proxy.proxy_type || 'http';
  const lines = [`proxy = ${quote(`${type}://${proxy.proxy_host}:${proxy.proxy_port}`)}`];
  if (proxy.proxy_user) lines.push(`proxy-user = ${quote(`${proxy.proxy_user}:${proxy.proxy_password || ''}`)}`);
  lines.push('url = "https://www.cloudflare.com/cdn-cgi/trace"', 'max-time = 15', 'silent');
  const { ok, stdout } = await exec('curl', ['-K', '-'], lines.join('\n') + '\n');
  const field = name => ok ? new RegExp(`^${name}=(.+)$`, 'm').exec(stdout)?.[1] : undefined;
  return { ip: field('ip'), country: field('loc') };
}

// Portas do AdsPower que atendem fora da própria VPS, pela saída de "ss -ltnpH".
export function publicPorts(table, owned) {
  const ports = new Set();
  for (const line of table.split('\n')) {
    const address = line.trim().split(/\s+/)[3] || '';
    const cut = address.lastIndexOf(':');
    if (cut < 0 || /^(127\.|\[::1\]|\[::ffff:127\.)/.test(address.slice(0, cut))) continue;
    if ([...line.matchAll(/pid=(\d+)/g)].some(([, pid]) => owned(pid))) ports.add(Number(address.slice(cut + 1)));
  }
  return [...ports].sort((a, b) => a - b);
}

async function ownPorts() {
  const uid = Number((await run('id', ['-u', 'adspower'])).stdout);
  return publicPorts((await run('ss', ['-ltnpH'])).stdout, pid => {
    try { return statSync(`/proc/${pid}`).uid === uid; } catch { return false; }
  });
}

async function describe({ code, id, row }, exec) {
  if (!row) return { text: `${code}: o perfil ${id} não aparece nessa conta do AdsPower. Confira o código na Central.` };
  const proxy = row.user_proxy_config || {};
  const listed = !['', '0'].includes(String(row.fbcc_proxy_acc_id ?? ''));
  if (!proxy.proxy_host && !listed && ['', 'no_proxy', 'other'].includes(proxy.proxy_soft || '')) {
    return { text: `${code}: perfil encontrado, mas SEM PROXY. Coloque o proxy antes de retomar.` };
  }
  if (!proxy.proxy_host || /^\*+$/.test(proxy.proxy_password || '')) {
    return { text: `${code}: perfil encontrado, com proxy. O AdsPower esconde os dados dele, então o país não foi conferido.` };
  }
  const { ip, country } = await proxyExit(proxy, exec);
  if (!ip) return { text: `${code}: perfil encontrado, mas o proxy não respondeu a partir da VPS. Confira o proxy antes de retomar.` };
  const place = /^[A-Z]{2}$/.test(country) ? new Intl.DisplayNames(['pt-BR'], { type: 'region' }).of(country) : 'não informado';
  return { ip, text: `${code}: perfil encontrado, com proxy funcionando. País: ${place}.` };
}

// Devolve se o agente já pode usar o AdsPower. Proxy ausente ou fora do ar é só
// avisado: o agente recusa a abertura de um perfil sem proxy.
export async function check(accounts, {
  base = 'http://127.0.0.1:50325', key = savedKey(), exec = run, ports = ownPorts, download = false,
  say = console.log, wait = ms => new Promise(resolve => setTimeout(resolve, ms))
} = {}) {
  // Uma chamada por segundo é o limite do AdsPower nestas rotas.
  async function ask(path, body) {
    await wait(1200);
    const headers = { Authorization: `Bearer ${key}` };
    if (body) headers['Content-Type'] = 'application/json';
    const res = await fetch(base + path, { method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(60000) });
    const data = await res.json();
    if (data?.code !== 0) throw new Error(String(data?.msg || res.status).replaceAll(key, '…').slice(0, 160));
    return data.data || {};
  }

  const open = await ports();
  say(`@portas ${open.join(',')}`);
  const loose = open.filter(port => !blockedPorts.some(([from, to]) => port >= from && port <= to));
  if (loose.length) {
    say(`O AdsPower abriu portas que a instalação não bloqueia: ${loose.join(', ')}.`);
    return false;
  }

  const found = [];
  let kernels;
  try {
    for (const { code, id } of accounts) {
      const { list = [] } = await ask('/api/v2/browser-profile/list', { profile_id: [id] });
      found.push({ code, id, row: list.find(row => row.profile_id === id) });
    }
    kernels = (await ask('/api/v2/browser-profile/kernels?kernel_type=Chrome')).list || [];
  } catch (e) {
    say(/api.?key/i.test(e.message) ? 'O AdsPower recusou a chave. Rode de novo e digite a chave atual.' : `O AdsPower não respondeu à consulta: ${e.message}`);
    return false;
  }
  const results = await Promise.all(found.map(account => describe(account, exec)));
  for (const { text } of results) say(text);
  const exits = new Map();
  results.forEach(({ ip }, i) => { if (ip) exits.set(ip, [...exits.get(ip) || [], found[i].code]); });
  for (const codes of exits.values()) {
    if (codes.length > 1) say(`Atenção: ${codes.join(' e ')} saem pelo mesmo endereço. Use um proxy para cada conta.`);
  }

  // Cada perfil abre na versão do Chrome que ele declara. Baixar antes evita
  // que a primeira sessão espere o download.
  try {
    const versions = new Set();
    const ids = found.filter(({ row }) => row).map(({ id }) => id);
    for (let i = 0; i < ids.length; i += 10) {
      const agents = JSON.stringify(await ask('/api/v2/browser-profile/ua', { profile_id: ids.slice(i, i + 10) }));
      for (const [, version] of agents.matchAll(/Chrome\/(\d+)/g)) versions.add(version);
    }
    for (const version of versions) {
      const kernel = kernels.find(item => String(item.kernel) === version);
      let ready = kernel?.is_downloaded === true;
      if (!kernel) {
        say(`O AdsPower não oferece o Chrome ${version} que o perfil declara. Confira a versão do navegador no perfil.`);
        continue;
      }
      for (let attempt = 0, shown = -25; download && !ready && attempt < 120; attempt++) {
        const { status, progress } = await ask('/api/v2/browser-profile/download-kernel', { kernel_type: 'Chrome', kernel_version: version });
        ready = status === 'completed';
        const percent = Math.floor(Number(progress) || 0);
        if (!ready && percent >= shown + 25) say(`Baixando o navegador do AdsPower (Chrome ${version}): ${shown = percent}%`);
        if (!ready) await wait(2000);
      }
      say(ready ? `Navegador do AdsPower (Chrome ${version}) pronto.`
        : `Navegador do AdsPower (Chrome ${version}) ainda não baixado. O agente baixa na primeira abertura.`);
    }
  } catch (e) {
    say(`Navegador do AdsPower não conferido (${e.message}). Se faltar, o agente baixa na primeira abertura.`);
  }
  return true;
}
