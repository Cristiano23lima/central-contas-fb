import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { once } from 'node:events';

const navigation = readFileSync(new URL('../agent/navigation.mjs',import.meta.url),'utf8').replaceAll('\r\n','\n');
const browse = readFileSync(new URL('../agent/routines/browse.mjs',import.meta.url),'utf8').replaceAll('\r\n','\n');
const previousNavigation = [
  '103bbe7c4384ba2a5b020e8b117ac483b024a28ccaf6d373b0439b6c77913070',
  'eae637d046cee68dfa7670e616382b0d315dbffe23ccdcf933a553b3df41e1fd',
  '4080fb5185d51b56e3802c0df55f22555d5fd544f097a0fc9f8f999b5415354e',
  'df5301100485f4327fd6c7a4618428e657a8fa8ad1809f44b371b4180b71b234',
  // Antes de aceitar a pergunta “Sair do site?”, instalada na VPS em 21/12/2026.
  '5a3561bcf77faf016e8612a24eceedd56f8e1cda0ec1f393908ac60edda4352c'
];
const previousBrowse = '34fc135182404aff5613ec0af5188d0c0ef23799e60ff48297fb83d76d686358';
const previousBrowsePt = 'ba655360b401ab0957f4a1f6432f1eb3d43ebc5ffb8ef37660d2312dc5ada925';
const pageRoutines = {
  'agent/routines/create-page.mjs': [
    'a5917286a59d2a6a1e444c107581b170933a6213402bec407094157e5734f58d',
    '5f89ea66e7228065f640f2451c2ad357401915cfbd44800f54d9ebf477fb8200',
    'c20e94a3e368163f79e2d40c2d029396d8e5f33ef422c701429605b756a84815',
    'dec8f3c76de38a26b92bbe828f158dcab657ec3ca6adddf1f09e02c11deffa59',
    '7ecd2748b39d870fa5ec57f294e3b6bb85a41d967069c32dea870352ce62f297',
    '5ee01bc9197b6f7024947b44a167efaf07accc13974b6156dde602d34aab1410',
    '0b108662879468a95b66dbfdf38909cc4f9538a9df2cb760c84f8ea96537510e',
    // Antes da recusa de Página pré-existente (commit 5815b34).
    '91b5c6bd9b994edb1fb57755f7bba2b81818e910644ea3dc9185007f1fddbc60',
    // Com a recusa, antes da proteção contra aba sem desenho (commit 64f55b7).
    '53e54d26f043f0a9be3f664fd4c82f4b89eddd346aec512ada7d446c785281c7',
    // Com a proteção, antes da troca de rascunho no editor (commit 2e4a890).
    '809677df457ccc353e14ea2b60bfccae0c36549c5888d31872c9fb296f472381',
    // Com a troca de rascunho por selectAll, antes do Ctrl+A e da categoria pelo idioma da tela (commit fd7a3f0).
    '8e42c02f63236a71cfe252d5c13ae9f0ec6dd5cc2fe9ae2954307a2c9f276066',
    // Com o Ctrl+A e a categoria pelo idioma da tela (commit 2bf2bed), instalada na VPS em 21/12/2026.
    'f7df8ce8d37722a74f85910d53c0c00cc91d7b28938d4ac012c77945c789fd85',
    // Com o marcador da categoria, antes da espera pelo envio (commit 8b6b080), instalada na VPS em 21/12/2026.
    'b3b546d7e6b8adc147ec2f4d78171f90a8c479aae0c7d5c2ae59c3d4ac5fe168'
  ],
  // Versões de 868521f e de 5815b34, e a instalada na VPS em 21/12/2026.
  // A nova não cria nada: o BM fica com o operador.
  'agent/routines/create-bm.mjs': [
    '2e5828559b2e6a1a6cb68dedeb4ca0ab62b443b09fda402b3869003c0bf82ac2',
    '94faf73837af3cbd362e7fcec8ff55d11e1d2c7e7fee26d35b6d3520809f27ef',
    '64fd6c31bd2f0d57c2a4fb0073dd009031d3e115ec22aebf5b2416b868e46269'
  ]
};
const pageFiles = Object.entries(pageRoutines).map(([file,known])=>({
  file, known, text:readFileSync(new URL('../'+file,import.meta.url),'utf8').replaceAll('\r\n','\n')
}));
export const patchFiles = ['agent/warm.mjs','agent/navigation.mjs','agent/routines/browse.mjs',...Object.keys(pageRoutines)];

// A rotina antiga pode conter edições exclusivas da VPS. Nunca a substitua.
// O novo módulo é imutável. Restaurar warm.mjs também restaura o import anterior.
const pageSource = readFileSync(new URL('../agent/routines/warm-page.mjs',import.meta.url),'utf8').replaceAll('\r\n','\n');
const pageDigest = createHash('sha256').update(pageSource).digest('hex');
export const pageRelease = 'agent/routines/warm-page-' + pageDigest + '.mjs';
const targets = [...patchFiles,pageRelease];

// Executado em memória na VPS. Devolve somente o modo e os hashes, sem
// importar o agente, iniciar perfis ou trazer o código instalado para o PC.
export function patchProgram(base, fixed, released = fixed) {
  const code = readFileSync(new URL('./agent-stop-patch.mjs',import.meta.url),'utf8');
  return `${code}
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
const sha = s => createHash('sha256').update(s).digest('hex');
const file = 'agent/warm.mjs';
const raw = readFileSync(file);
const source = raw.toString('utf8');
if (sha(raw) !== sha(source)) throw Error('Codificação do agente incompatível.');
try {
  const next = patchStop(source,${JSON.stringify(base)},${JSON.stringify(fixed)},${JSON.stringify(released)});
  const release = ${JSON.stringify(pageRelease)};
  const moduleText = ${JSON.stringify(pageSource)};
  const moduleFile = lstatSync(release,{throwIfNoEntry:false});
  if (moduleFile && (!moduleFile.isFile() || sha(readFileSync(release)) !== '${pageDigest}')) {
    throw Error('Conteúdo inesperado na rotina versionada de Página. Nenhum arquivo alterado.');
  }
  const imports = [...next.source.matchAll(/^import warmPage from '\\.\\/routines\\/warm-page(?:-([a-f0-9]{64}))?\\.mjs';\\r?$/gm)];
  if (imports.length !== 1) throw Error('Importação de warmPage desconhecida ou duplicada. Nenhum arquivo alterado.');
  const [statement, previous] = imports[0];
  if (previous && previous !== '${pageDigest}') {
    const old = 'agent/routines/warm-page-' + previous + '.mjs';
    if (!lstatSync(old).isFile() || sha(readFileSync(old)) !== previous) throw Error('A rotina versionada anterior foi modificada.');
  }
  next.source = next.source.replace(statement,statement.replace(/warm-page(?:-[a-f0-9]{64})?\\.mjs/,'warm-page-${pageDigest}.mjs'));
  const nav = readFileSync('agent/navigation.mjs','utf8');
  const normalized = nav.replaceAll('\\r\\n','\\n');
  const target = ${JSON.stringify(navigation)};
  if (!${JSON.stringify(previousNavigation)}.includes(sha(normalized)) && normalized !== target) {
    throw Error('A navegação na VPS foi modificada (versão '+sha(normalized).slice(0,12)+'). Nenhum arquivo alterado.');
  }
  const nextNav = nav.includes('\\r\\n') ? target.replaceAll('\\n','\\r\\n') : target;
  const current = readFileSync('agent/routines/browse.mjs','utf8');
  const lf = current.replaceAll('\\r\\n','\\n');
  let routine = ${JSON.stringify(browse)};
  // A versão anterior à localização não depende de content.mjs. Mantenha
  // a lista que já existe na VPS, inclusive em uma segunda execução.
  const terms = lf.match(/const SEARCH_TERMS = \\[[^]*?\\];/);
  if (terms) {
    routine = routine.replace("import { getSearchTerms } from '../content.mjs';",
      ()=>'\\n'+terms[0]+'\\nconst getSearchTerms = () => SEARCH_TERMS;');
  }
  if (lf !== routine && !['${previousBrowse}','${previousBrowsePt}'].includes(sha(lf))) {
    throw Error('Rotina de navegação desconhecida (versão '+sha(lf).slice(0,12)+'). Nenhum arquivo alterado.');
  }
  const nextBrowse = current.includes('\\r\\n') ? routine.replaceAll('\\n','\\r\\n') : routine;
  const files = ${JSON.stringify(targets)};
  const inputs = [source,nav,current], outputs = [next.source,nextNav,nextBrowse];
  for (const {file:path,known,text} of ${JSON.stringify(pageFiles)}) {
    const input = readFileSync(path,'utf8');
    const normalized = input.replaceAll('\\r\\n','\\n');
    if (normalized !== text && !known.includes(sha(normalized))) {
      throw Error('Rotina de Página desconhecida em '+path+' (versão '+sha(normalized).slice(0,12)+'). Nenhum arquivo alterado.');
    }
    inputs.push(input);
    outputs.push(input.includes('\\r\\n') ? text.replaceAll('\\n','\\r\\n') : text);
  }
  inputs.push(moduleFile ? moduleText : '');
  outputs.push(moduleText);
  const hashes = inputs.flatMap((input,i)=>[sha(input),sha(outputs[i])]);
  for (const input of outputs) {
    const check = spawnSync(process.execPath,['--check','--input-type=module'],{input});
    if (check.status !== 0) throw Error('A validação de sintaxe na VPS falhou.');
  }
  const [output, ...expected] = process.argv.slice(2);
  if (output) {
    if (expected.length !== hashes.length || hashes.some((hash,i)=>hash !== expected[i])) {
      throw Error('O agente mudou durante a espera.');
    }
    files.forEach((path,i)=>writeFileSync(join(output,path),outputs[i]));
  } else {
    console.log('AGENT',next.mode,...hashes);
  }
} catch (error) {
  console.error('Versão',sha(raw).slice(0,12),error.message);
  process.exitCode = 1;
}`;
}

// A VPS derruba a conexão quando a senha demora ou quando há muitos robôs
// tentando entrar. Antes da conferência nada foi alterado, então vale repetir.
export async function deployStop(options, connect = spawn, wait = 3000) {
  for (let attempt = 1; ; attempt++) {
    try { return await deployOnce(options, connect); } catch (err) {
      if (!err.dropped || attempt === 4) throw err;
      console.log(`A conexão com a VPS caiu. Digite a senha de novo quando ela for pedida (tentativa ${attempt + 1} de 4).`);
      await new Promise(resolve => setTimeout(resolve, wait));
    }
  }
}

async function deployOnce({sshArgs, checkRemote, stage, install, base, fixed, released = fixed, waitUntilFree}, connect) {
  const program = patchProgram(base,fixed,released);
  const paths = patchFiles.join(' ');
  const validate = checkRemote + `\nfor f in ${paths}; do test -f "$f" && test ! -L "$f" || exit 1; done
grep -q 'export async function recordPublication' agent/history.mjs || { echo 'Histórico da VPS incompatível com a rotina de Página.'; exit 1; }`;
  const patch = args => `node --input-type=module - ${args} <<'END_STOP_PATCH'
${program}
END_STOP_PATCH
`;
  const ssh = connect('ssh',['-o','ServerAliveInterval=30',...sshArgs,'bash -se'],{
    stdio:['pipe','pipe','inherit']
  });
  const controller = new AbortController();
  const closed = once(ssh,'close').catch(()=>[1]);
  ssh.once('close',()=>controller.abort());
  ssh.stdin.on('error',()=>controller.abort());
  const lines = createInterface({input:ssh.stdout});
  const messages = lines[Symbol.asyncIterator]();
  let verified = false, sent = false, updated = false;
  try {
    ssh.stdin.write(validate+'\n'+patch(''));
    for await (const line of messages) {
      const match = /^AGENT (individual|paralelo) ((?:[0-9a-f]{64} )*[0-9a-f]{64})$/.exec(line);
      if (!match) {
        if (line === 'Agent updated') updated = true;
        console.log(line);
        continue;
      }
      if (verified) throw Error('Confirmação duplicada da VPS.');
      verified = true;
      const [,mode,digests] = match;
      const hashes = digests.split(' ');
      if (hashes.length !== targets.length*2 || hashes.at(-1) !== pageDigest) throw Error('Lista de arquivos da VPS incompleta ou incompatível.');
      console.log(`Agente ${mode} · versão ${hashes[0].slice(0,12)}`);
      if (targets.every((_,i)=>hashes[2*i] === hashes[2*i+1])) {
        ssh.stdin.end();
        continue;
      }
      console.log('A rotina warm-page.mjs original será preservada. Nova versão verificada: '+pageDigest.slice(0,12));
      await waitUntilFree(controller.signal);
      controller.signal.throwIfAborted();
      // O arquivo pode mudar durante a espera. Compare novamente antes da
      // troca e garanta que o backup contém exatamente a versão conferida.
      sent = true;
      ssh.stdin.end(`${validate}
${stage}
for f in ${paths}; do
  cp -p "$f" "$stage/backup/$f"
  cp -p "$f" "$stage/new/$f"
done
${patch(`"$stage/new" ${digests}`)}
${patchFiles.map((path,i)=>`node --check "$stage/new/${path}"
echo "${hashes[i*2+1]}  $stage/new/${path}" | sha256sum -c -
echo "${hashes[i*2]}  $stage/backup/${path}" | sha256sum -c -
echo "${hashes[i*2]}  ${path}" | sha256sum -c -`).join('\n')}
node --check "$stage/new/${pageRelease}"
echo "${pageDigest}  $stage/new/${pageRelease}" | sha256sum -c -
if ! test -e "${pageRelease}"; then
  ln -T "$stage/new/${pageRelease}" "${pageRelease}"
fi
test -f "${pageRelease}" && test ! -L "${pageRelease}" || exit 1
echo "${pageDigest}  ${pageRelease}" | sha256sum -c -
${install}
`);
    }
    const [status] = await closed;
    if (status !== 0 || !verified || (sent && !updated)) {
      const err = Error(sent ? 'A VPS não confirmou a instalação. Confira o serviço antes de tentar novamente.' :
        'A verificação na VPS não foi concluída. Nenhum arquivo do agente foi alterado.');
      err.dropped = status === 255 && !verified;
      throw err;
    }
    if (!sent) console.log('Agente já atualizado. Nenhum reinício necessário.');
  } finally {
    if (!ssh.stdin.writableEnded) ssh.stdin.end();
    lines.close();
  }
}
