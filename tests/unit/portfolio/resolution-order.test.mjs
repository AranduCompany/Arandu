import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deadlineOf, orderQueue, QUEUE_ORDERS, SINCE_LABELS } from '../../../lib/finance/resolution-order.mjs';

const item = (key, extra = {}) => ({ key, figures: [], operations: [], when: null, ...extra });
const facilities = new Map(Object.entries({ grande: ['BRL', '3100000.00'], pequena: ['BRL', '300000.10'], dolar: ['USD', '900000.00'], sem: ['BRL', null], zero: ['BRL', '0.00'] }).map(([id, [currency, outstanding]]) => [id, { currency, outstanding }]));
const plan = (blocks) => blocks.map((block) => [block.key, block.rows.map((row) => row.item.key)]);

test('urgência é a ordem da própria fila, sem blocos', () => {
  const items = [item('b'), item('a')];
  assert.deepEqual(plan(orderQueue(items, 'urgency')), [['urgency', ['b', 'a']]]);
  assert.equal(orderQueue(items, 'urgency')[0].label, null);
  assert.deepEqual(orderQueue([], 'amount'), []);
  assert.deepEqual(QUEUE_ORDERS.map((o) => o.key), ['urgency', 'deadline', 'amount']);
});

test('prazo: vencido, próximo e distante; data do que já aconteceu não é prazo', () => {
  const at = (key, on, label) => item(key, { when: { at: on, label } });
  const blocks = orderQueue([at('depois', '2027-06-01', 'Vale até'), at('pedida', '2026-12-01', 'Pedida em'), at('limite', '2027-01-25', 'Avisar até'), at('vencida', '2026-12-10T03:00:00Z', 'Venceu em'), at('hoje', '2026-12-26', 'Prazo'), at('antiga', '2026-11-10', 'Devida desde'), item('nada')], 'deadline', { today: '2026-12-26' });
  assert.deepEqual(plan(blocks), [['late', ['antiga', 'vencida']], ['soon', ['hoje', 'limite']], ['later', ['depois']], ['none', ['pedida', 'nada']]]);
  assert.match(blocks.at(-1).note, /não quer dizer que possa esperar/);
});

test('todo rótulo de data da fila é prazo ou acontecimento conhecido', () => {
  const source = ['resolution-queue', 'resolution-work'].map((name) => readFileSync(new URL(`../../../lib/finance/${name}.mjs`, import.meta.url), 'utf8')).join('\n');
  const labels = new Set([...source.matchAll(/when: .*?label: (?:[^'}]*\? )?'([^']+)'(?: : '([^']+)')?/g)].flatMap((m) => [m[1], m[2]].filter(Boolean)));
  const deadlines = ['Vale até', 'Devida desde', 'Exceção até', 'Próximo prazo', 'Venceu em', 'Primeira parcela', 'Prazo', 'Termina em', 'Avisar até', 'Terminou em', 'Prazo venceu em', 'Respostas até'];
  assert.ok(labels.size >= 10, `poucos rótulos lidos: ${[...labels].join(', ')}`);
  for (const label of labels) assert.ok(SINCE_LABELS.includes(label) || deadlines.includes(label), `decida se "${label}" é prazo ou acontecimento em resolution-order.mjs`);
  assert.equal(deadlineOf(item('x', { when: { at: '2026-12-01', label: 'Aberta desde' } })), null);
});

test('valor: cada bloco tem uma natureza, uma moeda e um horizonte, do maior ao menor', () => {
  const effect = (key, amount, horizon_months, sign = 'up') => item(key, { figures: [{ amount, sign, currency: 'BRL', label: 'nas parcelas', horizon_months }], operations: ['grande'] });
  const blocks = orderQueue([item('covenant'), item('dado-pequeno', { operations: ['pequena'] }), effect('cdi-1', '900.00', 12), item('dado-grande', { operations: ['grande'] }), item('dolar', { operations: ['dolar'] }),
    effect('cdi-2', '45000.50', 12, 'down'), effect('cdi-24', '99999.00', 24), item('pedido', { figures: [{ amount: '12000000.00', currency: 'BRL', label: 'na proposta', plain: true }] }), item('fato', { value: 'R$ 823.576,05', operations: ['grande'] }), item('sem-saldo', { operations: ['sem'] }), item('zerada', { operations: ['zero'] })],
  'amount', { facilities });
  assert.deepEqual(plan(blocks), [['effect:BRL:12', ['cdi-2', 'cdi-1']], ['effect:BRL:24', ['cdi-24']], ['offer:BRL', ['pedido']], ['fact', ['fato']], ['balance:BRL', ['dado-grande', 'dado-pequeno']], ['balance:USD', ['dolar']], ['none', ['covenant', 'sem-saldo', 'zerada']]]);
  assert.deepEqual(blocks.map((b) => b.label), ['Efeito calculado nas parcelas (R$), 12 meses', 'Efeito calculado nas parcelas (R$), 24 meses', 'Valor pedido para aprovação (R$)', 'Fatos da carteira, cada um com a sua medida', 'Saldo das operações envolvidas (R$)', 'Saldo das operações envolvidas (US$)', 'Sem valor para comparar']);
  assert.equal(blocks.at(-1).note, 'Falta de valor não indica valor baixo.');
});

test('saldo do item: soma só a mesma moeda, conta o que falta e nunca mistura', () => {
  const [block] = orderQueue([item('duas', { operations: ['grande', 'pequena', 'sem'] })], 'amount', { facilities });
  assert.deepEqual(block.rows[0].figure, { amount: '3400000.10', currency: 'BRL', plain: true, label: 'saldo de 2 de 3 operações' });
  assert.deepEqual(plan(orderQueue([item('mista', { operations: ['grande', 'dolar'] })], 'amount', { facilities })), [['none', ['mista']]]);
  assert.deepEqual(plan(orderQueue([item('fora', { operations: ['de-outra-empresa'] })], 'amount', { facilities })), [['none', ['fora']]]);
});

test('valor pedido numa solicitação não se mistura com o de uma proposta em aprovação', () => {
  const money = (key, amount, more = {}) => item(key, { figures: [{ amount, currency: 'BRL', label: 'x', plain: true, ...more }] });
  const blocks = orderQueue([money('solicitacao', '5000000', { nature: 'request' }), money('aprovacao', '1000.00')], 'amount', {});
  assert.deepEqual(blocks.map((b) => [b.key, b.label, b.rows.length]), [['offer:BRL', 'Valor pedido para aprovação (R$)', 1], ['request:BRL', 'Valor pedido nas solicitações (R$)', 1]]);
});
