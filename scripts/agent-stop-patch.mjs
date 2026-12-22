// Altere somente blocos conhecidos. Preservar o loop instalado é importante:
// agentes mais antigos processam um único plano por vez.
export const priorProfileCheck = String.raw`// Visitas a outros sites, sozinhas, não comprovam a etapa de perfil.
export function requireProfileVisit(report) {
  const verified = report.serialize().some(event => {
    if (event.status !== 'loaded' || !event.visit?.final) return false;
    try { return /(^|\.)facebook\.com$/i.test(new URL(event.visit.final).hostname); }
    catch { return false; }
  });
  if (!verified) throw new Error('A sessão de perfil não confirmou a abertura do Facebook. Confira o histórico antes de retomar.');
}

`;

// released é o agente da última publicação. Seus blocos, já instalados na
// VPS, são aceitos como versão anterior dos blocos alterados desde então.
export function patchStop(installed, original, fixed, released = fixed) {
  const lf = text => text.replaceAll('\r\n', '\n');
  const base = lf(original);
  const target = lf(fixed);
  const prior = lf(released);
  let source = lf(installed);
  const single = source.includes('await runSession(plan);');
  const parallel = source.includes('const activeSessions = new Map();');
  if (single === parallel) throw Error('Não reconheci o modo de execução do agente.');
  const legacy = source.includes('const report = [];');
  if (legacy === source.includes('const report = createReport();')) {
    throw Error('Formato de histórico desconhecido.');
  }
  const block = (text, first, next) => {
    const i = text.indexOf(first);
    const j = text.indexOf(next, i + first.length);
    if (i < 0 || j < 0) throw Error('Referência local incompleta para a atualização.');
    return text.slice(i,j);
  };
  function change(name, before, after, previous) {
    const known = [previous].flat().filter(text => text && text !== after && source.includes(text));
    if (known.length) before = known[0];
    if (source.split(after).length === 2 && !source.includes(before)) return;
    if (source.split(before).length !== 2 || source.includes(after)) {
      throw Error(`Bloco incompatível ou duplicado no agente: ${name}.`);
    }
    source = source.replace(before, () => after);
  }

  const central = '  const init = { method, headers };\n';
  const dolphin = "  const init = { method, headers: { 'Content-Type': 'application/json' } };\n";
  for (const init of [central, dolphin]) {
    const end = '  if (body) init.body = JSON.stringify(body);';
    let next = block(target,init,end)+end;
    const old = next.replace(/^  headers\['X-Page-Check'\].*\n/m,'');
    if (legacy) next = old;
    const prior = init === central ? (!legacy && source.includes(old) ? old : old.replace(/^  if \(path === '.*heartbeat'.*\n/m,'')) : null;
    change('timeout', block(base,init,end)+end, next, prior);
  }

  const session = 'async function runSession(plan)';
  const helperBlocks = text => {
    let helpers = block(text, '// O relatório usa o mesmo started_at', session);
    if (legacy) {
      helpers = helpers.replace('activities: report.serialize()', 'activities: report')
        .replace("report.push(error, 'error');","report.push(error);");
    }
    const withoutPage = helpers.slice(0,helpers.indexOf('export async function runPageStage'))
      .replace('    page_proof: plan.page_proof,\n','').replace('error || result.failed ?', 'error ?');
    return [helpers, withoutPage];
  };
  const [helpers, withoutPage] = helperBlocks(target);
  change('fechamento', block(base,'async function startProfile(',session), helpers,
    [withoutPage, ...helperBlocks(prior)]);
  const connect = '    browser = await puppeteer.connect(';
  const limits = '    const protocolTimeout = ';
  const duration = '    const duration = rand(';
  const opening = '  let browser, opened';
  change('abertura', block(base,'  let browser;',connect),block(target,opening,limits),block(prior,opening,limits));
  const originalConnection = block(base,connect,duration);
  const priorConnection = originalConnection.replace('defaultViewport: null','defaultViewport: null, protocolTimeout: 45000');
  change('conexão',originalConnection,legacy ? priorConnection : block(target,limits,duration),legacy ? null : priorConnection);
  if (!legacy) {
    const profile = '        await facebook(page, plan, report);';
    const following = "    } else if (plan.phase === 'create_page')";
    const previous = block(base,profile,following);
    change('confirmação de perfil',previous+following,block(target,'        await runProfileStep(',following)+following,
      previous+'      requireProfileVisit(report);\n'+following);
  }
  const startPage = "    } else if (plan.phase === 'create_page')";
  const startBM = "    } else if (plan.phase === 'create_bm')";
  change('verificação de Página', block(base,startPage,startBM), block(target,startPage,startBM));
  const endSession = 'async function heartbeat()';
  const signal = '// O modo individual aguarda';
  const main = 'async function main()';
  const prev = block(base,'  } finally {',endSession);
  change('relatório',legacy ? prev : prev.replace('activities: report,','activities: report.serialize(),'),
    block(target,'  } finally {',signal));

  const heartbeat = block(target,signal,'// Visitas a outros sites');
  change('sinal periódico',block(base,endSession,main),legacy ? heartbeat : block(target,signal,main),
    legacy ? null : heartbeat+priorProfileCheck);
  const login = '  await loginDolphin();\n';
  change('início',login+'  await heartbeat();',login+'  const stopHeartbeat = startHeartbeat();');
  const loop = '  while (running) {\n    try {\n';
  const old = loop+'      await heartbeat();\n';
  const flush = '      await flushPendingReports();\n';
  const sync = target.match(/^      await syncAdsPowerStatus\(\);\n/m)?.[0] ?? '';
  change('envio pendente',old,loop+sync+flush,[old+flush,loop+flush]);
  if (single) {
    change('fila individual','if (plan) {\n        await runSession(plan);',
      'if (running && plan && !pendingReports.has(plan.id)) {\n        await runSession(plan);');
  } else {
    change('fila paralela','if (activeSessions.has(plan.id)) continue;',
      'if (!running || activeSessions.has(plan.id) || pendingReports.has(plan.id)) continue;');
  }
  const shutdown = "  console.log('Agente parado.');";
  const check = block(target,'  if (await flushPendingReports()) throw',shutdown);
  const stop = '  stopHeartbeat();\n'+check+shutdown;
  if (!source.includes(stop)) change('encerramento',shutdown,stop,check+shutdown);
  return {
    source: installed.includes('\r\n') ? source.replaceAll('\n','\r\n') : source,
    mode: single ? 'individual' : 'paralelo'
  };
}
