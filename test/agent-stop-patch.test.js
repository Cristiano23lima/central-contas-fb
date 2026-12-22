import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, linkSync, unlinkSync, rmdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { patchStop, priorProfileCheck } from '../scripts/agent-stop-patch.mjs';
import { deployStop, patchProgram, patchFiles, pageRelease } from '../scripts/deploy-stop.mjs';

const hash = text=>createHash('sha256').update(text).digest('hex');
const pageOriginal = 'agent/routines/warm-page.mjs';
const pageText = readFileSync(pageOriginal,'utf8').replaceAll('\r\n','\n');
const pageHash = hash(pageText);
const warm = commit => execFileSync('git',['show',commit+':agent/warm.mjs'],{encoding:'utf8'}).replaceAll('\r\n','\n');
const base = warm('868521f');
const fixed = readFileSync('agent/warm.mjs','utf8').replaceAll('\r\n','\n');
// Agente da última publicação. A versão instalada na VPS deriva dele.
const releasedAgent = readFileSync('scripts/deploy-history.mjs','utf8').match(/const releasedAgent = '([0-9a-f]+)'/)[1];
const released = warm(releasedAgent);
// As versões mais antigas derivam da publicação anterior. Elas passam pela
// última antes de receber a nova, na ordem em que a VPS foi atualizada.
const earlier = warm('5815b34');
const update = installed => patchStop(installed,base,released,earlier).source;
const navigation = readFileSync('agent/navigation.mjs','utf8').replaceAll('\r\n','\n');
const browse = readFileSync('agent/routines/browse.mjs','utf8').replaceAll('\r\n','\n');
const oldBrowse = readFileSync('test/fixtures/browse-before-recovery.mjs.txt','utf8').replaceAll('\r\n','\n');
const beforeContentWait = readFileSync('test/fixtures/navigation-before-content-wait.mjs.txt','utf8').replaceAll('\r\n','\n');
const releasedNav = beforeContentWait
  .replace(/^  const timeout = Math\.min\(page\.getDefaultNavigationTimeout.*\n/m,'')
  .replace("waitUntil: 'domcontentloaded', timeout });","waitUntil: 'domcontentloaded', timeout: 30000 });")
  .replace(/    if \(protocolTimeout\(error\) \|\| [^]*?\n    }/,"    if (protocolTimeout(error)) throw new Error(reason, { cause: error });");
const lastNav = releasedNav.replace(/  let requested;[^]*?(?=  const controller = new AbortController)/,
  "  const requested = await element.evaluate(el => el.closest('a[href]')?.href || '').catch(() => '');\n");
const oldNav = lastNav
  .replace(/^  if \(protocolTimeout\(error\)\) return .*\n/m,'')
  .replace(/function protocolTimeout[^]*?\n}\n\n/,'')
  .replace(/  } catch \(error\) \{\n    if \(protocolTimeout[^]*?    doc = null;/,'  } catch {\n    doc = null;')
  .replace(/  if \(doc\?\.restricted && [^]*?\n  }\n/,'')
  .replace(/  \/\/ O chamador .*\n  return status .*;/,"  return status !== 'error';")
  .replace(/    const reason = navigationError\(error\);[^]*?    return false;/,
    "    report.visit(label, 'error', { requested: publicUrl(url), reason: navigationError(error) });\n    return false;")
  .replace('return record(tab','return await record(tab').replace('return record(page, report, label, requested','return await record(page, report, label, requested');
const individual = base.replace('import browse',"import { createReport } from './history.mjs';\nimport browse")
  .replace('const report = [];','const report = createReport();').replace('activities: report,','activities: report.serialize(),');
const parallel = individual.slice(0,individual.indexOf('async function main()'))
  .replace('const POLL_INTERVAL',earlier.slice(earlier.indexOf('const MAX_CONCURRENT'),earlier.indexOf('const POLL_INTERVAL'))+'const POLL_INTERVAL')
  + earlier.slice(earlier.indexOf('async function main()'),earlier.indexOf('if (process.argv[1]'))
    .replace(/  if \(!CENTRAL_URL.*\n/,'').replace('      await flushPendingReports();','      await heartbeat();')
    .replace('  const stopHeartbeat = startHeartbeat();','  await heartbeat();').replace('  stopHeartbeat();\n','')
    .replace('!running || activeSessions.has(plan.id) || pendingReports.has(plan.id)','activeSessions.has(plan.id)')
    .replace(/  if \(await flushPendingReports\(\)\).*\n/,'')
  + individual.slice(individual.indexOf('main().catch('));

function beforePageCheck(installed) {
  return patchStop(installed,base,earlier).source
    .replace(/^  headers\['X-Page-Check'\].*\n/m,'')
    .replace('    page_proof: plan.page_proof,\n','').replace('error || result.failed ?', 'error ?')
    .replace(/export async function runPageStage[^]*?(?=async function runSession\(plan\))/, '')
    .replace(/    } else if \(plan.phase === 'create_page'\)[^]*?(?=    } else if \(plan.phase === 'create_bm'\))/,
      ()=>base.slice(base.indexOf("    } else if (plan.phase === 'create_page')"),base.indexOf("    } else if (plan.phase === 'create_bm')")));
}

function beforeFeedRecovery(installed) {
  const patched = beforePageCheck(installed);
  return patched
    .replace(/^    const protocolTimeout = .*\n/m,'')
    .replace('defaultViewport: null, protocolTimeout });','defaultViewport: null, protocolTimeout: 45000 });')
    .replace(/^    if \(plan.phase === 'warm_profile'\) page.setDefaultNavigationTimeout.*\n/m,'')
    .replace('await runProfileStep(page, plan, report);','await facebook(page, plan, report);')
    .replace(/\/\/ Visitas a outros sites[^]*?(?=async function main\(\))/,()=>priorProfileCheck);
}

function previousRelease(installed) {
  const patched = beforeFeedRecovery(installed);
  return (patched.slice(0,patched.indexOf('// O modo individual aguarda'))
    + base.slice(base.indexOf('async function heartbeat()'),base.indexOf('async function main()'))
    + patched.slice(patched.indexOf('async function main()')))
    .replace(/^  if \(path === '.*heartbeat'.*\n/m,'')
    .replace(', protocolTimeout: 45000','').replace('      requireProfileVisit(report);\n','')
    .replace('  const stopHeartbeat = startHeartbeat();','  await heartbeat();')
    .replace('      await flushPendingReports();','      await heartbeat();\n      await flushPendingReports();')
    .replace('  stopHeartbeat();\n','');
}

test('versões publicadas e a correção de fechamento aceitam o sinal periódico sem trocar modo nem histórico',()=>{
  assert.equal(hash(individual),'47c4973a851d87530099ca0930a1dd464f42a0088ffbac6cec37cc90202a8a01');
  assert.equal(hash(parallel),'5154b47c7bf9ec70cd9feca21bdb068525ba43efb94e127a91602d3d9e552d21');
  const previous = [individual,parallel].map(previousRelease);
  assert.deepEqual(previous.map(hash),['76c9a180f868dd219f9b299997fb1d07351ab91d64fb6dc322d2b68df7bfec3a',
    '1e09a5ba811cd4e452f0160d02e361a88eae5a8c51fe39dd7e7c86870989965d']);
  const deployed = [beforeFeedRecovery(individual),beforeFeedRecovery(parallel),beforeFeedRecovery(earlier)];
  assert.equal(hash(deployed[0]),'e95d625a4bc53ab07f284ff565236c9f28ecc839b9e761b2c130802c008f7e01');
  assert.equal(hash(deployed[2]),'974d037b2ba2c124c3feacf778f73fdca70d465af109fc12d9fa1417af9c5293');
  assert.equal(hash(beforeContentWait),'df5301100485f4327fd6c7a4618428e657a8fa8ad1809f44b371b4180b71b234');
  assert.equal(hash(releasedNav),'4080fb5185d51b56e3802c0df55f22555d5fd544f097a0fc9f8f999b5415354e');
  assert.equal(hash(beforePageCheck(earlier)),'8aa314a1647142a3b8e45e408d6a8196497111eb8ea5988296a23338b4c0430e');
  const older = [...previous,...deployed,beforePageCheck(earlier),beforePageCheck(individual),earlier];
  for (const installed of [base,individual,parallel,...older.map(update),released,fixed]) {
    const {source,mode}=patchStop(installed,base,fixed,released);
    assert.equal(mode,installed.includes('await runSession(plan);')?'individual':'paralelo');
    assert.equal(source.includes('MAX_CONCURRENT'),installed.includes('MAX_CONCURRENT'));
    assert.equal(source.includes('report.serialize()'),installed.includes('report.serialize()'));
    assert.match(source,/await finishSession\(/);
    assert.match(source,/page_proof: plan.page_proof/);
    assert.equal(source.match(/await runPageStage\(page, plan, report\);\s+return;/g)?.length,2);
    assert.equal(source.includes("headers['X-Page-Check']"),installed !== base);
    assert.match(source,/pendingReports.has\(plan.id\)/);
    if (installed===base) assert.match(source,/protocolTimeout: 45000/);
    else {
      assert.match(source,/phase === 'warm_profile' \? 10000 : 45000/);
      assert.match(source,/setDefaultNavigationTimeout\(protocolTimeout\)/);
      assert.match(source,/await runProfileStep\(page, plan, report\)/);
      assert.match(source,/export async function runProfileStep/);
    }
    assert.match(source,/const stopHeartbeat = startHeartbeat\(\);/);
    assert.match(source,/heartbeat'.*AbortSignal.timeout\(15000\)/);
    assert.doesNotMatch(source,/await heartbeat\(\)/);
    if (installed !== base) assert.match(source,/requireProfileVisit\(report\);/);
    assert.doesNotMatch(source,/await stopProfile\(/);
    assert.match(source,/const start = await openBrowserProfile\(plan\);/);
    assert.match(source,/if \(start\.note\) report\.push\(start\.note\);/);
    assert.match(source,/await prepareProxy\(profile\.id, plan\.proxy, request\)/);
    assert.match(source,/await closeBrowserProfile\(plan, local, ads\)/);
    // O status vai para o AdsPower uma vez por volta, antes da fila de sessões.
    assert.equal(source.split('  while (running) {\n    try {\n      await syncAdsPowerStatus();\n      await flushPendingReports();\n').length,2);
    assert.match(source,/const profile = browserProfile\(plan\)\.id;/);
    assert.doesNotMatch(source,/start\?automation=1\x60\);\n    const \{ port/);
    assert.equal(patchStop(source,base,fixed,released).source,source);
    execFileSync(process.execPath,['--check','--input-type=module'],{input:source});
  }
});

test('a correção mantém personalizações externas e rejeita conflito no encerramento',()=>{
  const custom=individual.replace('30000;','42000;').replaceAll('\n','\r\n');
  assert.match(patchStop(custom,base,fixed).source,/POLL_INTERVAL = 42000;\r\n/);
  assert.throws(()=>patchStop(individual.replace('await stopProfile(', 'await customStop('),base,fixed),/relatório/);
});

test('o programa da VPS confere os hashes antes de gravar e aborta se houver mudança durante a espera',t=>{
  const cwd=mkdtempSync(join(tmpdir(),'central-stop-'));
  mkdirSync(join(cwd,'agent','routines'),{recursive:true});
  const current=join(cwd,'agent','warm.mjs'), nav=join(cwd,'agent','navigation.mjs');
  const routine=join(cwd,'agent','routines','browse.mjs');
  const stage=join(cwd,'new'),output=join(stage,'agent','warm.mjs'),outputNav=join(stage,'agent','navigation.mjs');
  const outputRoutine=join(stage,'agent','routines','browse.mjs');
  const pages=patchFiles.slice(3);
  const customPage = '// versão local preservada\r\nexport default async function warmPage() {}\r\n';
  assert.ok(!patchFiles.includes(pageOriginal));
  assert.equal(pageRelease,'agent/routines/warm-page-'+pageHash+'.mjs');
  writeFileSync(join(cwd,pageOriginal),customPage);
  const pageHashes=pages.flatMap(path=>[hash(readFileSync(path,'utf8').replaceAll('\r\n','\n'))]);
  for (const path of pages) writeFileSync(join(cwd,path),execFileSync('git',['show','868521f:'+path]));
  mkdirSync(join(stage,'agent','routines'),{recursive:true});
  t.after(()=>{
    for(const path of [...pages,pageRelease,pageOriginal]) for(const root of [cwd,stage]) if(existsSync(join(root,path))) unlinkSync(join(root,path));
    for(const f of [output,current,nav,outputNav,routine,outputRoutine]) if(existsSync(f)) unlinkSync(f);
    rmdirSync(join(stage,'agent','routines'));
    rmdirSync(join(stage,'agent'));
    rmdirSync(stage);
    rmdirSync(join(cwd,'agent','routines'));
    rmdirSync(join(cwd,'agent'));
    rmdirSync(cwd);
  });
  const run=(...args)=>spawnSync(process.execPath,['--input-type=module','-',...args],
    {cwd,input:patchProgram(base,fixed,released),encoding:'utf8'});
  writeFileSync(current,individual);
  writeFileSync(nav,oldNav);
  writeFileSync(routine,oldBrowse);
  const pre=run();
  assert.equal(pre.status,0,pre.stderr);
  const [,mode,before,after,navBefore,navAfter,routineBefore,routineAfter]=pre.stdout.trim().split(' ');
  assert.equal(routineBefore,hash(oldBrowse));
  assert.equal(routineAfter,hash(browse));
  assert.equal(navBefore,hash(oldNav));
  assert.equal(navAfter,hash(navigation));
  assert.equal(mode,'individual');
  assert.equal(before,hash(individual));
  assert.ok(!existsSync(output));
  assert.ok(!existsSync(join(cwd,pageRelease)));
  assert.deepEqual(pre.stdout.trim().split(' ').slice(-2),[hash(''),pageHash]);
  writeFileSync(current,individual+'\n// edição concorrente\n');
  const apply=()=>run(stage,...pre.stdout.trim().split(' ').slice(2));
  const conflict=apply();
  assert.notEqual(conflict.status,0);
  assert.match(conflict.stderr,/mudou durante a espera/);
  assert.ok(!existsSync(output));
  writeFileSync(current,individual);
  writeFileSync(join(cwd,pageRelease),'// arquivo desconhecido');
  assert.match(apply().stderr,/Conteúdo inesperado/);
  assert.equal(readFileSync(join(cwd,pageRelease),'utf8'),'// arquivo desconhecido');
  unlinkSync(join(cwd,pageRelease));
  writeFileSync(current,individual.replace("import warmPage from './routines/warm-page.mjs';","import warmPage from './custom.mjs';"));
  assert.match(run().stderr,/Importação de warmPage desconhecida/);
  writeFileSync(current,individual);
  writeFileSync(nav,oldNav+'\n// Personalizado\n');
  assert.match(apply().stderr,/navegação na VPS foi modificada/);
  assert.ok(!existsSync(output));
  assert.ok(!existsSync(outputNav));
  writeFileSync(nav,oldNav);
  writeFileSync(routine,oldBrowse+'\n// edição local\n');
  assert.match(apply().stderr,/Rotina de navegação desconhecida/);
  assert.ok(!existsSync(outputRoutine));
  writeFileSync(routine,oldBrowse);
  const stored=readFileSync(join(cwd,pages[0]));
  writeFileSync(join(cwd,pages[0]),stored+'\n// edição local');
  assert.match(apply().stderr,/Rotina de Página desconhecida/);
  writeFileSync(join(cwd,pages[0]),stored);
  const ready=apply();
  assert.equal(ready.status,0,ready.stderr);
  assert.equal(hash(readFileSync(output)),after);
  assert.equal(hash(readFileSync(outputNav)),navAfter);
  assert.equal(hash(readFileSync(nav)),navBefore);
  assert.equal(hash(readFileSync(current)),before);
  assert.equal(hash(readFileSync(outputRoutine)),routineAfter);
  assert.equal(hash(readFileSync(routine)),routineBefore);
  assert.equal(readFileSync(join(stage,pageRelease),'utf8'),pageText);
  assert.ok(readFileSync(output,'utf8').includes("import warmPage from './routines/warm-page-"+pageHash+".mjs';"));
  assert.doesNotMatch(readFileSync(output,'utf8'),/from '\.\/routines\/warm-page\.mjs'/);
  assert.equal(readFileSync(join(cwd,pageOriginal),'utf8'),customPage);

  writeFileSync(nav,beforeContentWait);
  const recent=run();
  assert.equal(recent.status,0,recent.stderr);
  assert.deepEqual(recent.stdout.trim().split(' ').slice(4,6),[hash(beforeContentWait),hash(navigation)]);

  // Agente individual da primeira versão, sem importação do catálogo de idiomas.
  const terms=execFileSync('git',['show','868521f:agent/routines/browse.mjs'],{encoding:'utf8'})
    .replaceAll('\r\n','\n').match(/const SEARCH_TERMS = \[[^]*?\];\n/)[0];
  const legacy=oldBrowse.replace("import { getSearchTerms } from '../content.mjs';\n",'\n'+terms)
    .replaceAll("  const lang = plan.language || 'en';\n  const terms = getSearchTerms(lang);\n  const term = pick(terms);","  const term = pick(SEARCH_TERMS);")
    .replaceAll('(page, plan, report) {','(page, report) {')
    .replace('function browse(page, report)','function browse(page, plan, report)')
    .replace('await shuffled[i](page, plan, report);','await shuffled[i](page, report);');
  writeFileSync(current,update(beforeFeedRecovery(individual)));
  writeFileSync(nav,releasedNav);
  writeFileSync(routine,legacy.replaceAll('\n','\r\n'));
  const legacyPre=run();
  assert.equal(legacyPre.status,0,legacyPre.stderr);
  const upgraded=run(stage,...legacyPre.stdout.trim().split(' ').slice(2));
  assert.equal(upgraded.status,0,upgraded.stderr);
  const patched=readFileSync(outputRoutine,'utf8');
  assert.doesNotMatch(patched,/content\.mjs/);
  assert.match(patched,/failed_recovery/);
  assert.ok(patched.includes(terms.replaceAll('\n','\r\n')));
  writeFileSync(current,readFileSync(output));
  writeFileSync(nav,readFileSync(outputNav));
  writeFileSync(routine,patched);
  writeFileSync(join(cwd,pageRelease),readFileSync(join(stage,pageRelease)));
  for (const [i,path] of pages.entries()) {
    const updated=readFileSync(join(stage,path),'utf8');
    assert.equal(hash(updated.replaceAll('\r\n','\n')),pageHashes[i]);
    assert.doesNotMatch(updated,/content\.mjs/);
    writeFileSync(join(cwd,path),updated);
  }
  const repeated=run();
  assert.equal(repeated.status,0,repeated.stderr);
  assert.deepEqual(repeated.stdout.trim().split(' ').slice(2),[after,after,navAfter,navAfter,hash(patched),hash(patched),...pageHashes.flatMap(h=>[h,h]),pageHash,pageHash]);
  assert.equal(readFileSync(join(cwd,pageOriginal),'utf8'),customPage);
});

test('um único SSH para conferir, esperar e enviar, sem reiniciar se já aplicado',async t=>{
  t.mock.method(console,'log',()=>{});
  for(const applied of [false,true]){
    const events=[];
    function connect(){
      events.push('connect');
      const ssh=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough()});
      ssh.stdin.on('data',buf=>{
        if(events.length===1){
          events.push('check');
          assert.ok(!buf.toString().includes('systemctl restart'));
          ssh.stdout.write(['AGENT','individual',hash(individual),hash(individual),hash(navigation),hash(navigation),hash(applied?browse:oldBrowse),hash(browse),...patchFiles.slice(3).flatMap(path=>[hash(path),hash(path)]),applied?pageHash:hash(''),pageHash].join(' ')+'\n');
        }else{
          events.push('deploy');
          assert.match(buf.toString(),/sha256sum -c -/);
          assert.match(buf.toString(),/node --check "\$stage\/new\/agent\/routines\/browse.mjs"/);
          assert.ok(buf.toString().includes('ln -T "$stage/new/'+pageRelease+'" "'+pageRelease+'"'));
          assert.ok(buf.toString().includes('echo "'+pageHash+'  '+pageRelease+'" | sha256sum -c -'));
          ssh.stdout.write('Agent updated\n');
        }
      });
      ssh.stdin.on('end',()=>{ssh.stdout.end();ssh.emit('close',0);});
      return ssh;
    }
    await deployStop({base,fixed,released,sshArgs:[],checkRemote:'check',stage:'stage',install:'install',
      waitUntilFree:async()=>{events.push('wait');}},connect);
    assert.deepEqual(events,applied?['connect','check']:['connect','check','wait','deploy']);
  }
});

test('conexão que cai antes da conferência é refeita, e depois do envio nunca se repete sozinha',async t=>{
  t.mock.method(console,'log',()=>{});
  const pairs=changed=>['AGENT','individual',hash(individual),hash(individual),hash(navigation),hash(navigation),hash(changed?oldBrowse:browse),hash(browse),...patchFiles.slice(3).flatMap(path=>[hash(path),hash(path)]),pageHash,pageHash].join(' ')+'\n';
  const update=async(...ends)=>{
    let connections=0;
    const connect=()=>{
      const {status,line}=ends[connections++];
      const ssh=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough()});
      const close=()=>{ssh.stdout.end();ssh.stdout.on('end',()=>ssh.emit('close',status));};
      if(line){
        ssh.stdin.once('data',()=>ssh.stdout.write(line));
        ssh.stdin.on('end',close).resume();
      }else setImmediate(close);
      return ssh;
    };
    const error=await deployStop({base,fixed,released,sshArgs:[],checkRemote:'check',stage:'stage',install:'install',waitUntilFree:async()=>{}},connect,1).then(()=>null,err=>err.message);
    return [connections,error];
  };
  const dropped={status:255};
  assert.deepEqual(await update(dropped,dropped,{status:0,line:pairs(false)}),[3,null]);
  const [tries,gaveUp]=await update(dropped,dropped,dropped,dropped);
  assert.deepEqual([tries,/Nenhum arquivo do agente foi alterado/.test(gaveUp)],[4,true]);
  const [checked,refused]=await update({status:1});
  assert.deepEqual([checked,/Nenhum arquivo do agente foi alterado/.test(refused)],[1,true]);
  const [sent,unknown]=await update({status:255,line:pairs(true)});
  assert.deepEqual([sent,/Confira o serviço antes de tentar novamente/.test(unknown)],[1,true]);
});

test('agente individual 468ed8536a16 migra sem importar nem sobrescrever a rotina antiga e permite restauração',t=>{
  const cwd=mkdtempSync(join(tmpdir(),'central-page-'));
  const stage=join(cwd,'new');
  const oldest=beforePageCheck(individual);
  assert.equal(hash(oldest),'468ed8536a16982a375512dfcd58943df1b0be3c919e235ddba1b5cd0ba260a6');
  const previous=update(oldest);
  const custom="throw new Error('A rotina antiga não deve ser importada');\n";
  const sources=new Map([
    ['agent/warm.mjs',previous],
    ['agent/navigation.mjs',navigation],
    ['agent/routines/browse.mjs',browse],
    ['agent/routines/create-page.mjs',execFileSync('git',['show','868521f:agent/routines/create-page.mjs'])],
    ['agent/routines/create-bm.mjs',execFileSync('git',['show','868521f:agent/routines/create-bm.mjs'])],
    [pageOriginal,custom],
    ['agent/history.mjs',readFileSync('agent/history.mjs')]
  ]);
  const roots=[stage,cwd];
  t.after(()=>{
    for(const root of roots) {
      for(const path of [...sources.keys(),pageRelease]) if(existsSync(join(root,path))) unlinkSync(join(root,path));
      rmdirSync(join(root,'agent','routines'));
      rmdirSync(join(root,'agent'));
      rmdirSync(root);
    }
  });
  for(const root of roots) mkdirSync(join(root,'agent','routines'),{recursive:true});
  for(const [file,data] of sources) writeFileSync(join(cwd,file),data);
  const check=(...args)=>execFileSync(process.execPath,['--input-type=module','-',...args],
    {cwd,input:patchProgram(base,fixed,released),encoding:'utf8'}).trim().split(' ');
  const [tag,mode,...digests]=check();
  assert.equal(tag,'AGENT');
  assert.equal(mode,'individual');
  check(stage,...digests);
  const snapshot=patchFiles.map(file=>readFileSync(join(cwd,file)));
  linkSync(join(stage,pageRelease),join(cwd,pageRelease));
  assert.throws(()=>linkSync(join(stage,pageRelease),join(cwd,pageRelease)),{code:'EEXIST'});
  for(const [index,file] of patchFiles.entries()){
    assert.equal(hash(snapshot[index]),digests[index*2]);
    const bytes=readFileSync(join(stage,file));
    assert.equal(hash(bytes),digests[index*2+1]);
    writeFileSync(join(cwd,file),bytes);
  }
  const installed=readFileSync(join(cwd,'agent/warm.mjs'),'utf8');
  assert.ok(installed.includes("import warmPage from './"+pageRelease.slice('agent/'.length)+"';"));
  assert.ok(installed.includes("headers['X-Page-Check'] = '1'"));
  execFileSync(process.execPath,['--input-type=module','-'],{cwd,input:
    "import warmPage,{pageControl} from './"+pageRelease+"';\n"+
    "if(typeof warmPage!=='function' || typeof pageControl!=='function') process.exit(1);"});
  const again=check().slice(2);
  assert.ok(again.every((digest,i)=>digest===digests[i|1]));
  for(const [index,file] of patchFiles.entries()) writeFileSync(join(cwd,file),snapshot[index]);
  assert.equal(readFileSync(join(cwd,'agent/warm.mjs'),'utf8'),previous);
  assert.equal(readFileSync(join(cwd,pageOriginal),'utf8'),custom);
});
