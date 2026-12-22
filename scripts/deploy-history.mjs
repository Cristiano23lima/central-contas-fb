// Run from the project on the local Windows machine. No credentials in the package.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { blockersQuery, describeBlockers, parseBlockers, waitForIdle, heartbeatQuery, waitForNewHeartbeat } from './agent-idle.mjs';
import { deployStop, patchFiles } from './deploy-stop.mjs';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const mode = process.argv[2] || '--deploy';
if (!['--deploy', '--dry-run', '--worker', '--agent', '--agent-stop', '--agent-status', '--fix-warmup'].includes(mode)) throw Error('Invalid mode');
const patchAgent = mode === '--agent-stop' || mode === '--fix-warmup';
const wrangler = 'node_modules/wrangler/bin/wrangler.js';
const query = sql => execFileSync(process.execPath,
  [wrangler,'d1','execute','DB','--remote','--command',sql,'--json'],{encoding:'utf8',timeout:60000});
const readBlockers = () => parseBlockers(query(blockersQuery));
if (mode === '--agent-status') {
  console.log(describeBlockers(readBlockers()));
  process.exit(0);
}
const run = (bin, args, options = {}) => {
  const result = spawnSync(bin, args, { stdio: 'inherit', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(bin + ' failed: ' + result.status);
};
const base = path => execFileSync('git', ['show', '868521f:' + path]);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
// Commit do warm.mjs publicado por último na VPS. Ao publicar uma nova versão
// do agente, troque pelo commit dela antes da alteração seguinte.
const releasedAgent = '7f16826';
// Also accept the LF-normalized files installed by the first history release.
const previous = {
  'agent/history.mjs': '8828d497550599d1932371caee7f614bc5b865374de7039f2dc2861be9ca78a1',
  'agent/routines/warm-page.mjs': 'b0337b2677ce43971dde3bc12438462b2206f59d804d1a9fd46e6b3868ad21a7',
  'agent/warm.mjs': '47c4973a851d87530099ca0930a1dd464f42a0088ffbac6cec37cc90202a8a01'
};
// O patch preserva as rotinas de conta, configurações e credenciais da VPS.
const beforeStopFix = '5154b47c7bf9ec70cd9feca21bdb068525ba43efb94e127a91602d3d9e552d21';
const sshArgs = ['-o','ConnectTimeout=10','-o','ForwardAgent=no','-o','ClearAllForwardings=yes','root@157.173.204.250'];
const files = patchAgent ? patchFiles : [
  'agent/history.mjs', 'agent/navigation.mjs', 'agent/human.mjs',
  ...['browse','create-bm','create-page','facebook','warm-page'].map(name => 'agent/routines/' + name + '.mjs'),
  'agent/warm.mjs'
];
const checkRemote = `set -euo pipefail
cd /root/central-contas-fb
test "$(systemctl show -p WorkingDirectory --value warmup-agent)" = "$PWD"
systemctl is-active --quiet warmup-agent`;
const stage = `
umask 077
stage=$(mktemp -d "$PWD/.history-XXXXXXXX")
mkdir -p "$stage/new/agent/routines" "$stage/backup/agent/routines"`;
const packageFiles = () => files.map(path => {
  const data = Buffer.from(readFileSync(path,'utf8').replaceAll('\r\n','\n'));
  const hashes = [sha(data)];
  if (path === 'agent/warm.mjs') hashes.push(beforeStopFix);
  if (previous[path]) hashes.push(previous[path]);
  if (!['agent/history.mjs','agent/navigation.mjs'].includes(path)) hashes.push(sha(base(path)));
  return `echo '${data.toString('base64')}' | base64 -d > "$stage/new/${path}"
echo "${sha(data)}  $stage/new/${path}" | sha256sum -c -
node --check "$stage/new/${path}"
if test -f ${path}; then
  sed 's/\\r$//' ${path} | sha256sum | grep -Eq '^(${hashes.join('|')}) ' || { echo 'Remote changes detected: ${path}'; exit 1; }
  cp -p ${path} "$stage/backup/${path}"
fi`;
}).join('\n');
const install = `echo "Backup: $stage/backup"
rollback() {
  trap - ERR
  for f in ${files.join(' ')}; do
    if test -f "$stage/backup/$f"; then cp -p "$stage/backup/$f" "$f"; fi
  done
  systemctl restart warmup-agent
  exit 1
}
trap rollback ERR
for f in ${files.join(' ')}; do mv "$stage/new/$f" "$f"; done
systemctl restart warmup-agent
pid=$(systemctl show -p MainPID --value warmup-agent)
sleep 6
systemctl is-active warmup-agent
test "$pid" != 0 && test "$pid" = "$(systemctl show -p MainPID --value warmup-agent)" || rollback
echo 'Agent updated'
`;

for (const f of new Set([...files, 'agent/routines/warm-page.mjs','public/app.js','public/history.js','public/operations.js','public/coverage.js','src/operations.js'])) run(process.execPath, ['--check',f]);
run(process.execPath, ['--test','--test-reporter=dot','test/*.test.js']);
if (['--deploy','--worker','--dry-run','--fix-warmup'].includes(mode)) {
  // Package the current API and assets together. Apply D1 migrations first.
  const args = [wrangler,'deploy','--config','wrangler.jsonc'];
  run(process.execPath,[...args,'--dry-run']);
  if (mode !== '--dry-run') {
    run(process.execPath,[wrangler,'d1','execute','DB','--remote','--command',
      'SELECT registration_country, platform, tt_version, proxy_enc, proxy_key, tt_ads_login, tt_ads_pass_enc, adspower_profile_id, adspower_synced, adspower_error FROM accounts LIMIT 0']);
    run(process.execPath,args);
  }
}
if (patchAgent) {
  try {
    await deployStop({
      sshArgs, checkRemote, stage, install,
      base: base('agent/warm.mjs').toString('utf8'),
      fixed: readFileSync('agent/warm.mjs','utf8'),
      released: execFileSync('git', ['show', releasedAgent + ':agent/warm.mjs']).toString('utf8'),
      waitUntilFree: signal => waitForIdle(readBlockers,{signal})
    });
    console.log('Aguardando um novo sinal do agente na Central...');
    await waitForNewHeartbeat(() => query(heartbeatQuery));
    console.log('Agente online. Novo sinal confirmado pela Central.');
  } catch (err) {
    console.error('Não foi possível confirmar a atualização do agente.',err.message);
    if (mode === '--fix-warmup') {
      console.error('A Central já foi publicada. Após conferir a VPS, atualize só o agente com o comando abaixo.');
      console.error('node scripts/deploy-history.mjs --agent-stop');
    }
    process.exit(1);
  }
}
if (mode === '--deploy' || mode === '--agent') {
  const remote = [checkRemote, stage, packageFiles(), install].join('\n');
  run('ssh',[...sshArgs,'bash -se'],
    {stdio:['pipe','inherit','inherit'],input:remote});
}
