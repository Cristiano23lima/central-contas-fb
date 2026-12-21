import { setTimeout as sleep } from 'node:timers/promises';

// O agente antigo pode passar toda a sessão sem enviar outro sinal. Um sinal
// antigo nunca é evidência de que já podemos reiniciar o processo.
export const blockersQuery = `SELECT p.id, a.code,
  CASE WHEN p.current_step IS NOT NULL THEN 'activity'
       WHEN p.status = 'pending' THEN 'queued'
       WHEN p.next_session_at > unixepoch()*1000 THEN 'soon'
       ELSE 'due' END AS reason,
  (SELECT CAST(value AS INTEGER) FROM settings WHERE key = 'warmup_agent_heartbeat') AS heartbeat,
  unixepoch()*1000 AS checked_at
  FROM warmup_plans p LEFT JOIN accounts a ON a.id = p.account_id
  WHERE (p.status IN ('running','pending') AND
    (p.current_step IS NOT NULL OR p.next_session_at IS NULL OR p.next_session_at <= (unixepoch()+120)*1000))
    OR (p.status='paused' AND p.current_step IS NOT NULL)
  ORDER BY p.id`;

const reasons = {
  activity: 'atividade registrada',
  queued: 'na fila',
  soon: 'início previsto em até 2 min',
  due: 'sessão pendente de confirmação'
};

export function parseBlockers(raw) {
  const [response] = JSON.parse(raw);
  const rows = response?.results;
  if (response?.success !== true || !Array.isArray(rows) ||
      rows.some(row => !Number.isSafeInteger(row?.id) || !Object.hasOwn(reasons, row.reason))) {
    throw Error('A Central não confirmou o estado das sessões. Atualização cancelada.');
  }
  return rows;
}

export const heartbeatQuery = `SELECT COALESCE((SELECT CAST(value AS INTEGER)
  FROM settings WHERE key = 'warmup_agent_heartbeat'),0) AS heartbeat, unixepoch()*1000 AS checked_at`;

// Exija avanço depois do reinício. Um sinal recente do processo antigo não basta.
export async function waitForNewHeartbeat(read, { wait = sleep, now = Date.now, timeout = 90000 } = {}) {
  const deadline = now() + timeout;
  let initial;
  do {
    const [response] = JSON.parse(read());
    const {heartbeat,checked_at} = response?.results?.[0] || {};
    if (response?.success !== true || !Number.isSafeInteger(heartbeat) || !Number.isSafeInteger(checked_at)) {
      throw Error('A Central não confirmou o horário do sinal do agente.');
    }
    initial ??= heartbeat;
    if (heartbeat > initial && Math.abs(checked_at - heartbeat) < 120000) return;
    const remaining = deadline - now();
    if (remaining <= 0) break;
    await wait(Math.min(10000,remaining));
  } while (now() <= deadline);
  throw Error('A instalação terminou, mas a Central não recebeu um novo sinal. Verifique o serviço na VPS antes de retomar.');
}

export function describeBlockers(rows) {
  if (!rows.length) return 'Nenhuma sessão bloqueia a atualização.';
  const {heartbeat,checked_at} = rows[0];
  const list = rows.map(r => `${r.code || 'Conta'} (plano #${r.id}) — ${reasons[r.reason]}`);
  if (!heartbeat || checked_at - heartbeat >= 120000) {
    const time = heartbeat ? new Date(heartbeat).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : null;
    list.push(time ? `Último sinal do agente às ${time} (Brasília). O perfil pode continuar aberto.` :
      'Sem sinal recente do agente. O perfil pode continuar aberto.');
  }
  return list.join('\n');
}

export async function waitForIdle(read, { wait = sleep, now = Date.now, log = console.log, timeout = 7200000, signal } = {}) {
  const deadline = now() + timeout;
  let previous = '';
  let lastNotice = 0;
  while (now() < deadline) {
    signal?.throwIfAborted();
    const rows = read();
    const message = describeBlockers(rows);
    if (now() >= deadline) break;
    if (!rows.length) {
      log(message);
      return;
    }
    if (message !== previous || now() - lastNotice >= 300000) {
      log(message);
      log('Aguardando a liberação por até 2 horas. Nova consulta em 30 s. Ctrl+C cancela a espera.');
      previous = message;
      lastNotice = now();
    }
    await wait(Math.min(30000, deadline - now()),undefined,{signal});
  }
  throw Error('Tempo de espera esgotado. Confira as sessões na Central. O serviço não foi reiniciado.');
}
