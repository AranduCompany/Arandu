import test from 'node:test';
import assert from 'node:assert/strict';
import { cashPlanText, covenantStudyText, debtEffectText } from '../../../lib/finance/dossier-effects.mjs';
import { covenantWithProposals, ratioText } from '../../../lib/finance/covenant-proposals.mjs';
import { brl } from '../../../lib/finance/economic-impact-copy.mjs';

const outcome = (lowest, month, closing) => ({ lowest: { month, balance: lowest }, closing });
const plan = (more = {}) => ({ title: 'Plano A', entity_name: 'Matriz', as_of: '2026-12-20', horizon_months: 12, received_on: '2027-01-15', settles: null, minimum_cash: '100000.00', base: outcome('-50.00', '2027-02', '10.00'),
  proposals: [{ proposal_id: 'p1', label: 'Atlas', version: 2, outcome: outcome('900.00', '2027-03', '800.00') }], ...more });

test('plano guardado: premissas, uma frase por alternativa, na ordem gravada, e saldo negativo continua negativo', () => {
  const text = cashPlanText(plan(), new Map([['p1', 2]]));
  assert.equal(text.premises, `Matriz · corte em 20/12/2026 · 12 meses · crédito em 15/01/2027 · caixa mínimo de ${brl('100000.00')}`);
  assert.deepEqual(text.lines, [`Sem proposta: menor saldo ${brl('-50.00')} em fev/2027, saldo no fim ${brl('10.00')}.`, `Com Atlas: menor saldo ${brl('900.00')} em mar/2027, saldo no fim ${brl('800.00')}.`]);
});

test('plano guardado: estresse, perda, tarifa ausente, versão nova e registro alterado são ditos', () => {
  const lines = cashPlanText(plan({ stressed: { label: 'entradas −20%', ...outcome('-90.00', '2027-02', '-5.00') }, changes: { operations: [{}], covenants: [], unread: ['covenants'] },
    loss: { institution: 'Cedro', called: '300.00', on: '2027-03-31', outcome: null, proposals: [] },
    proposals: [{ proposal_id: 'p1', label: 'Atlas', version: 2, outcome: outcome('900.00', '2027-03', '800.00'), fees_known: false, checks: [{ text: 'A proposta vence antes do crédito.' }] }, { proposal_id: 'p9', label: 'Boreal', version: 1, outcome: null }] }), new Map([['p1', 3]])).lines;
  assert.match(lines[0], /com entradas −20%, menor saldo .* e saldo no fim/);
  assert.match(lines[1], /\(sem as tarifas\)/);
  assert.equal(lines[2], 'Com Boreal: não calculado.');
  assert.match(lines[3], /^Sem Cedro, que cobra .* em 31\/03\/2027: não calculado\.$/);
  assert.deepEqual(lines.slice(4), ['Atlas foi calculada com a versão 2; a atual é a 3.', 'Atlas: A proposta vence antes do crédito.', 'Boreal não está mais entre as propostas desta comparação.', '1 registro da carteira mudou depois deste cálculo.', 'Parte dos registros não pôde ser conferida contra este plano.']);
  assert.deepEqual(cashPlanText(plan({ base: null, proposals: [] })).lines, ['Guardado sem caixa e entradas declarados: não há saldo a mostrar.']);
  // Saldo só com a proposta: a quitação paga uma dívida cujos juros ninguém calculou, e o dossiê diz isso.
  const quits = cashPlanText(plan({ base: null, settles: { operation: 'Ponte', amount: '500.00', interest_note: 'Os juros de Ponte não foram calculados.' } }), new Map([['p1', 2]]));
  assert.deepEqual(quits.lines, ['Sem proposta: não calculado.', `Com Atlas: menor saldo ${brl('900.00')} em mar/2027, saldo no fim ${brl('800.00')}.`, 'Os juros de Ponte não foram calculados.']);
});

test('plano guardado: conferência dos registros que falhou é dita, e a feita sem mudança não acrescenta linha', () => {
  const last = (changes) => cashPlanText(plan({ changes }), new Map([['p1', 2]])).lines.at(-1);
  assert.equal(last(null), 'Não foi possível conferir se os registros mudaram depois deste cálculo.');
  assert.match(last({ operations: [], covenants: [], unread: [] }), /^Com Atlas/);
});

test('dívida por instituição: antes e depois, e o que não tem conta diz por quê', () => {
  const row = (more) => ({ name: 'Atlas', before: '300.00', before_bps: 3000, after: '1300.00', after_bps: 6500, without_balance: false, ...more });
  assert.deepEqual(debtEffectText({ rows: [row({}), row({ name: 'Cedro', before: null, before_bps: null }), row({ name: 'Boreal', before: null, without_balance: true }), row({ name: 'Dólar', after: null, reason: 'other_currency' }), row({ name: 'Vazio', after: null })] }), [
    `Atlas: de ${brl('300.00')} (30% da dívida) para ${brl('1300.00')} (65%).`, `Cedro: de nenhuma dívida registrada para ${brl('1300.00')} (65%).`, `Boreal: de operação sem saldo registrado para ${brl('1300.00')} (65%).`,
    'Dólar: proposta em outra moeda, fora desta conta.', 'Vazio: sem o valor da proposta não há conta.']);
});

test('covenant: cita os valores informados, a queda e a hipótese da dívida líquida', () => {
  const facts = { metric: 'Dívida líquida / EBITDA', operator: 'le', threshold: 2.5, unit: 'ratio' };
  const study = covenantWithProposals({ facts, ebitda: '20000000.00', debt: '45000000.00', ebitdaDropPct: 10, proposals: [{ id: 'a', provider_name: 'Atlas', amount: 5000000, currency: 'BRL' }] });
  const text = covenantStudyText({ study, title: 'Dívida líquida / EBITDA', limit: '≤ 2,5x', settled: 'Giro' });
  assert.equal(text.premises, `Valores informados nesta sessão: EBITDA de ${brl('20000000.00')}, dívida líquida de ${brl('45000000.00')}, quitação de Giro.`);
  assert.deepEqual(text.lines, [`Hoje: 2,25x, dentro do limite, com folga de ${brl('5000000.00')}; com EBITDA 10% menor, 2,5x, dentro do limite, com folga de ${brl('0.00')}.`,
    `Com Atlas: 2,5x, dentro do limite, com folga de ${brl('0.00')}; com EBITDA 10% menor, 2,78x, acima do limite em ${brl('5000000.00')}.`]);
  assert.match(text.note, /mantido em caixa/);
  assert.deepEqual([ratioText('2.5004', 2.5), ratioText('2.5061', 2.5), ratioText('2.5000', 2.5)], ['2,5004x', '2,51x', '2,5x']);
});
