import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  decideAlert,
  chatsFromUpdates,
  packMessages,
  normalizeAd,
  describeAd,
  brtDay,
  adLevel,
  reasonLabel,
  GraphError,
  friendlyGraphError
} from '../src/monitor.js';

test('decideAlert: conta nova não gera alerta', () => {
  assert.equal(decideAlert(undefined, { account_status: 2 }), null);
});

test('decideAlert: mudanças de situação', () => {
  assert.equal(decideAlert({ account_status: 1, missing: 0 }, { account_status: 1 }), null);
  assert.equal(decideAlert({ account_status: 1, missing: 0 }, { account_status: 2 }), 'disabled');
  assert.equal(decideAlert({ account_status: 1, missing: 0 }, { account_status: 101 }), 'disabled');
  assert.equal(decideAlert({ account_status: 1, missing: 0 }, { account_status: 3 }), 'warning');
  assert.equal(decideAlert({ account_status: 1, missing: 0 }, { account_status: 7 }), 'warning');
  assert.equal(decideAlert({ account_status: 2, missing: 0 }, { account_status: 1 }), 'recovered');
  assert.equal(decideAlert({ account_status: 1, missing: 1 }, { account_status: 1 }), 'back');
});

test('adLevel e reasonLabel', () => {
  assert.equal(adLevel(1), 'ok');
  assert.equal(adLevel(201), 'ok');
  assert.equal(adLevel(2), 'bad');
  assert.equal(adLevel(9), 'warn');
  assert.equal(adLevel(999), 'warn');
  assert.equal(reasonLabel(0), '');
  assert.equal(reasonLabel(3), 'Risco de pagamento');
  assert.equal(reasonLabel(77), 'Motivo 77');
});

test('normalizeAd converte números e gasto de hoje em centavos', () => {
  const a = normalizeAd(
    { id: 'act_1', name: 'Loja', account_status: 1, disable_reason: 0, currency: 'BRL', amount_spent: '12345', spend_cap: '0', balance: '', insights: { data: [{ spend: '87.5' }] } },
    true
  );
  assert.equal(a.amount_spent, 12345);
  assert.equal(a.spend_cap, 0);
  assert.equal(a.balance, null);
  assert.equal(a.spend_today, 8750);
  assert.equal(normalizeAd({ id: 'act_2' }, true).spend_today, 0);
  assert.equal(normalizeAd({ id: 'act_3' }, false).spend_today, null);
});

test('describeAd marca contas sem acesso', () => {
  assert.equal(describeAd({ account_status: 1, missing: 1 }).status_label, 'Sem acesso');
  assert.equal(describeAd({ account_status: 2, disable_reason: 1, missing: 0 }).status_level, 'bad');
  assert.equal(describeAd({ account_status: 2, disable_reason: 1, missing: 0 }).reason_label, 'Política de integridade de anúncios');
});

test('chatsFromUpdates acha grupos e ignora o bot removido', () => {
  const chats = chatsFromUpdates([
    { update_id: 1, my_chat_member: { chat: { id: -100, title: 'Equipe', type: 'supergroup' }, new_chat_member: { status: 'member' } } },
    { update_id: 2, message: { chat: { id: -100, title: 'Equipe', type: 'supergroup' }, text: '/start' } },
    { update_id: 3, message: { chat: { id: 55, first_name: 'Bruno', type: 'private' }, text: 'oi' } },
    { update_id: 4, my_chat_member: { chat: { id: -200, title: 'Antigo', type: 'group' }, new_chat_member: { status: 'member' } } },
    { update_id: 5, my_chat_member: { chat: { id: -200, title: 'Antigo', type: 'group' }, new_chat_member: { status: 'kicked' } } }
  ]);
  assert.deepEqual(chats, [
    { id: '-100', title: 'Equipe', type: 'Grupo' },
    { id: '55', title: 'Bruno', type: 'Conversa direta' }
  ]);
});

test('packMessages junta alertas e limita a quantidade de mensagens', () => {
  assert.deepEqual(packMessages(['a', 'b']), ['a\n\nb']);
  const big = Array.from({ length: 40 }, () => 'x'.repeat(1000));
  const out = packMessages(big, 8);
  assert.equal(out.length, 8);
  assert.match(out[7], /^… e mais \d+ mensagens de alerta/);
  for (const m of out) assert.ok(m.length <= 4096);
});

test('brtDay usa o horário de Brasília', () => {
  assert.equal(brtDay(Date.UTC(2026, 11, 12, 2, 0)), '2026-12-11');
  assert.equal(brtDay(Date.UTC(2026, 11, 12, 11, 0)), '2026-12-12');
});

test('friendlyGraphError traduz os erros comuns da Meta', () => {
  assert.match(friendlyGraphError(new GraphError({ code: 190, message: 'expired' }, 400)), /Token inválido ou expirado/);
  assert.match(friendlyGraphError(new GraphError({ code: 17, message: 'limit' }, 400)), /Limite de consultas/);
  assert.match(friendlyGraphError(new GraphError({ code: 200, message: 'perm' }, 403)), /ads_read/);
  assert.match(friendlyGraphError(new Error('boom')), /Não consegui falar com a Meta/);
});
