// Preenche o banco LOCAL com 124 contas fictícias para testar a interface.
// Uso: npm run seed:local            (só roda se o banco local estiver vazio)
//      npm run seed:local -- --reset (apaga os dados locais e recria)
// Nunca toca no banco de produção: o comando usa sempre --local.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { encryptSecret } from '../src/crypto.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const wrangler = join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const reset = process.argv.includes('--reset');
// Outras opções (ex.: --persist-to <pasta>) vão direto para o wrangler. --remote é recusado.
const extra = process.argv.slice(2).filter((a) => a !== '--reset');
if (extra.some((a) => a.startsWith('--remote'))) {
  console.error('Este script só preenche o banco local.');
  process.exit(1);
}

function readDevVars() {
  let text;
  try {
    text = readFileSync(join(root, '.dev.vars'), 'utf8');
  } catch {
    throw new Error('Crie o arquivo .dev.vars (copie de .dev.vars.example) com uma ENCRYPTION_KEY antes de rodar o seed.');
  }
  const vars = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) vars[m[1]] = m[2].replace(/^"(.*)"$/, '$1');
  }
  return vars;
}

function d1(args) {
  return execFileSync(process.execPath, [wrangler, 'd1', 'execute', 'DB', '--local', ...extra, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' }
  });
}

function countAccounts() {
  const out = d1(['--json', '--command', 'SELECT COUNT(*) AS n FROM accounts']);
  const data = JSON.parse(out.slice(out.indexOf('[')));
  return data[0].results[0].n;
}

const q = (v) => (v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);

async function main() {
  const env = readDevVars();
  if (!env.ENCRYPTION_KEY) throw new Error('Defina ENCRYPTION_KEY no .dev.vars (gere com: npm run gen:key).');

  const existing = countAccounts();
  if (existing > 0 && !reset) {
    console.log(`O banco local já tem ${existing} contas. Para apagar e recriar: npm run seed:local -- --reset`);
    return;
  }

  // Gerador determinístico: os mesmos dados toda vez.
  let s = 20261212;
  const rnd = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  const wpick = (w) => {
    let r = rnd() * w.reduce((x, y) => x + y, 0);
    for (let i = 0; i < w.length; i++) if ((r -= w[i]) < 0) return i;
    return w.length - 1;
  };
  const CH = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const SY = '!@#$%&*?';
  const pw = () => {
    let p = '';
    for (let k = 0; k < 9; k++) p += CH[Math.floor(rnd() * CH.length)];
    const at = int(2, 7);
    return p.slice(0, at) + SY[Math.floor(rnd() * SY.length)] + p.slice(at) + int(10, 99);
  };

  const DAY = 86400000;
  const HOUR = 3600000;
  const FIRST = ['Ana', 'Bruna', 'Camila', 'Daniela', 'Eduarda', 'Fernanda', 'Gabriela', 'Helena', 'Isabela', 'Juliana', 'Larissa', 'Mariana', 'Natália', 'Patrícia', 'Renata', 'Sabrina', 'Tatiane', 'Vanessa', 'André', 'Caio', 'Carlos', 'Fábio', 'Felipe', 'Gustavo', 'Henrique', 'Igor', 'João', 'Lucas', 'Marcelo', 'Rafael', 'Rodrigo', 'Thiago'];
  const LAST = ['Almeida', 'Barbosa', 'Cardoso', 'Costa', 'Dias', 'Ferreira', 'Gomes', 'Lima', 'Martins', 'Melo', 'Moreira', 'Nunes', 'Oliveira', 'Pereira', 'Ribeiro', 'Rocha', 'Santos', 'Silva', 'Souza', 'Teixeira'];
  const BMS = ['BM Principal', 'BM Loja 02', 'BM Lançamentos', 'BM Reserva'];
  const OWNERS = ['Bruno', 'Carla', 'Diego', 'Paula'];
  const UF = ['SP', 'RJ', 'MG', 'PR', 'RS', 'BA', 'SC', 'GO'];
  const PAGES = ['Loja Oficial', 'Ofertas do Dia', 'Promo Express', 'Clube de Vantagens'];
  const PROV = ['Gmail', 'Gmail', 'Gmail', 'Outlook', 'Hotmail', 'Yahoo'];
  // Domínios .example: endereços claramente fictícios.
  const DOMAIN = { Gmail: 'gmail.example', Outlook: 'outlook.example', Hotmail: 'hotmail.example', Yahoo: 'yahoo.example' };
  const SUP = ['alfa-perfis.example', 'contasbr.example', 'loja-ativos.example', 'perfilpro.example', 'vendaz.example'];
  const SW = { config: [2, 2, 2, 3, 2], aquecendo: [2, 2, 2, 3, 2], pronta: [3, 2, 3, 3, 2], anunciando: [3, 1, 3, 5, 2], bloqueada: [2, 6, 2, 1, 3], inativa: [2, 3, 2, 1, 4] };
  const PRICE = [[40, 55], [35, 45], [55, 70], [60, 75], [30, 40]];
  const BLOCK = ['Checkpoint de identidade', 'Conta de anúncio restrita', 'Atividade suspeita detectada'];
  const OFF = ['Sem uso há 30 dias', 'Substituída por outra conta', 'Perdeu acesso ao e-mail'];
  const WHY = { config: 'Cadastro inicial', aquecendo: 'Início do aquecimento', pronta: 'Aquecimento de 14 dias concluído', anunciando: 'Primeira campanha publicada' };
  const PATH = {
    config: ['config'],
    aquecendo: ['config', 'aquecendo'],
    pronta: ['config', 'aquecendo', 'pronta'],
    anunciando: ['config', 'aquecendo', 'pronta', 'anunciando'],
    bloqueada: ['config', 'aquecendo', 'pronta', 'anunciando', 'bloqueada'],
    inativa: ['config', 'aquecendo', 'pronta', 'inativa']
  };
  const mail = (owner) => `${owner.toLowerCase()}@suaempresa.com.br`;

  const bag = [];
  for (const [st, n] of [['config', 18], ['aquecendo', 20], ['pronta', 22], ['anunciando', 38], ['bloqueada', 14], ['inativa', 12]]) {
    for (let i = 0; i < n; i++) bag.push(st);
  }
  for (let i = bag.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [bag[i], bag[j]] = [bag[j], bag[i]];
  }

  const now = Date.now();
  const sql = [];
  if (reset) {
    sql.push('DELETE FROM access_log;', 'DELETE FROM status_history;', 'DELETE FROM accounts;');
    sql.push("DELETE FROM sqlite_sequence WHERE name IN ('accounts', 'status_history', 'access_log');");
  }

  const advertising = [];
  for (let i = 0; i < bag.length; i++) {
    const st = bag[i];
    const id = i + 1;
    const num = String(id).padStart(3, '0');
    const fn = pick(FIRST);
    const ln = pick(LAST);
    const slug = `${fn}.${ln}`.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const owner = pick(OWNERS);
    const prov = pick(PROV);
    const mailAddress = `${slug}${num}@${DOMAIN[prov]}`;
    const si = wpick(SW[st]);
    const early = st === 'config' || st === 'aquecendo';
    const ageDays =
      st === 'config' ? int(0, 4) : st === 'aquecendo' ? int(3, 16) : st === 'bloqueada' ? (si === 1 ? int(14, 40) : int(45, 200)) : int(20, 220);
    const created = now - ageDays * DAY - int(3, 20) * HOUR;
    const checkDays = st === 'inativa' ? int(8, 40) : rnd() < 0.85 ? int(0, 2) : int(4, 9);
    const lastCheck = Math.min(now, Math.max(created + 2 * HOUR, now - checkDays * DAY - int(1, 8) * HOUR));
    const path = PATH[st];
    const span = lastCheck - created;
    const steps = path.map((to, k) => ({
      at: created + Math.round((span * k) / path.length),
      actor: mail(k === 0 ? owner : pick(OWNERS)),
      from: k === 0 ? null : path[k - 1],
      to,
      reason: to === 'bloqueada' ? pick(BLOCK) : to === 'inativa' ? pick(OFF) : WHY[to]
    }));
    const warm = steps.find((h) => h.to === 'aquecendo');
    const fbEmail = rnd() < 0.85 ? mailAddress : `${slug}.ads${num}@outlook.example`;
    const fbPass = await encryptSecret(env, pw(), 'fb_pass');
    const mailPass = await encryptSecret(env, pw(), 'mail_pass');
    const supplierUrl = `https://${SUP[si]}/pedido/${int(1000, 9999)}`;
    const priceCents = (int(PRICE[si][0], PRICE[si][1]) * 100) + pick([0, 90]);
    const phone = `+55 ${pick(['11', '21', '31', '41', '51', '71'])} 9••••-${int(1000, 9999)}`;
    const twofa = (st === 'config' ? rnd() < 0.4 : rnd() < 0.93) ? 1 : 0;
    const bm = st === 'config' ? null : pick(BMS);
    const proxy = `Proxy ${num} · ${pick(['Residencial', 'Móvel 4G'])} ${pick(UF)}`;
    const page = early ? null : pick(PAGES);
    const adAccounts = early ? (st === 'aquecendo' && rnd() < 0.5 ? 1 : 0) : int(1, 3);
    const limit = st === 'anunciando' ? pick(['R$ 250/dia', 'R$ 1.000/dia', 'Sem limite']) : st === 'pronta' ? pick(['R$ 50/dia', 'R$ 250/dia']) : null;
    const notes = st === 'bloqueada' ? 'Recurso enviado; aguardando resposta do suporte.' : null;

    sql.push(
      `INSERT INTO accounts (id, code, name, status, fb_email, fb_pass_enc, mail_provider, mail_address, mail_pass_enc, phone, twofa, supplier_url, supplier, price_cents, bm, proxy, browser_profile, owner, page, ad_accounts, spend_limit, notes, warm_start, last_check, created_at, updated_at) VALUES (${[
        id, `FB-${num}`, `${fn} ${ln}`, st, fbEmail, fbPass, prov, mailAddress, mailPass, phone, twofa, supplierUrl, SUP[si], priceCents,
        bm, proxy, `Perfil isolado #${num}`, owner, page, adAccounts, limit, notes, warm ? warm.at : null, lastCheck, created, lastCheck
      ].map(q).join(', ')});`
    );
    for (const h of steps) {
      sql.push(
        `INSERT INTO status_history (account_id, from_status, to_status, reason, actor, at) VALUES (${[id, h.from, h.to, h.reason, h.actor, h.at].map(q).join(', ')});`
      );
    }
    if (st === 'anunciando' && advertising.length < 6) advertising.push(id);
  }

  // Alguns usos de senha para a auditoria não começar vazia.
  for (const id of advertising) {
    for (let k = 0; k < 3; k++) {
      const at = now - int(1, 72) * HOUR - int(0, 59) * 60000;
      sql.push(
        `INSERT INTO access_log (account_id, action, field, actor, at) VALUES (${[id, pick(['copy', 'copy', 'reveal']), pick(['fb_pass', 'mail_pass']), mail(pick(OWNERS)), at].map(q).join(', ')});`
      );
    }
  }

  mkdirSync(join(root, '.wrangler'), { recursive: true });
  const file = join(root, '.wrangler', 'seed.sql');
  writeFileSync(file, sql.join('\n') + '\n', 'utf8');
  d1(['--file', file]);
  console.log(`Pronto: ${bag.length} contas fictícias no banco local.`);
}

main().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});
