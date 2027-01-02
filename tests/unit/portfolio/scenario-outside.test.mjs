// Operação sem dado não pode sumir da conta de um cenário (ARA-51): nome, motivo e passo, sem mudar o resultado calculado.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cdiOutside, eachOutside, fxGaps, fxOutside, ipcaLater, ipcaOutside, withoutGenericGaps } from '../../../lib/finance/scenario-outside.mjs';
import { FX_NO_BASELINE_GAP, FX_OPERATION_GAPS, translateFx } from '../../../lib/finance/fx-translation.mjs';

const incomplete = (reasons, over) => ({ status: 'incomplete', reasons, ...over });
const usd = (id, over = {}) => ({ facility_id: id, name: `Operação ${id}`, institution: null, currency: 'USD', outstanding: '100000.00', status: 'available', reasons: [], cashflows: [], ...over });

test('CDI: cada operação incompleta diz o dado que falta e o passo', () => {
  const rows = cdiOutside({ incomplete: [
    { facility_id: 'a', contract_id: 'k', reason: 'balance_behind_schedule', balance_as_of: '2026-11-30', missing_terms: [], conflicts: [], schedule_gaps: ['balance_older_than_last_due_date'], classification: 'calculable_di_252' },
    { facility_id: 'b', contract_id: null, reason: 'contract_terms_incomplete', classification: 'candidate_incomplete', missing_terms: ['balance_missing'], conflicts: [] }
  ] }, (row) => ({ a: 'Giro', b: 'Linha' })[row.facility_id]);
  assert.match(rows[0].text, /O saldo é de 30\/11\/2026\.$/);
  assert.match(rows[0].gap, /^CDI — Giro: o contrato traz o cronograma/);
  assert.doesNotMatch(rows[0].gap, /\.$/);
  assert.equal(rows[1].operation, 'Linha');
  assert.match(rows[1].text, /^O que falta: /);
  assert.ok(rows.every((row) => row.steps.length > 0 && !row.partial));
  assert.deepEqual(cdiOutside(undefined, () => ''), []);
});

test('CDI: registro que se contradiz também é dito; outro índice e operação fora do período não são lacuna', () => {
  const row = (id, reason, over = {}) => ({ facility_id: id, contract_id: `k-${id}`, reason, conflicts: [], ...over });
  const rows = cdiOutside({ incomplete: [], excluded: [
    row('a', 'evidence_conflict', { conflicts: ['indexer_mismatch', 'spread_mismatch'] }), row('b', 'evidence_conflict', { conflicts: ['balance_conflict_same_instant'] }),
    row('c', 'evidence_conflict', { conflicts: ['facility_history_ambiguous'], contract_id: null }), row('d', 'indexer_not_di'), row('e', 'status_matured'), row('f', 'currency_outside_scope')
  ] }, (item) => item.facility_id);
  assert.deepEqual(rows.map((item) => [item.operation, item.steps]), [['a', ['conflict']], ['b', ['balance']], ['c', []], ['f', []]]);
  assert.equal(rows[0].gap, 'CDI — a: os registros se contradizem: indexador do contrato diferente do da operação; spread do contrato diferente do da operação. Nada é calculado até a conferência');
});

test('carteira grande: nenhuma operação fora da conta some da lista', () => {
  const rows = Array.from({ length: 8 }, (_, i) => ({ operation: `Op ${i + 1}` })), say = (item) => `${item.operation}: sem cronograma`;
  assert.deepEqual(eachOutside(rows.slice(0, 6), say).length, 6);
  const lines = eachOutside(rows, say);
  assert.equal(lines.length, 6);
  assert.equal(lines.at(-1), 'Mais 3 operações fora da conta: Op 6, Op 7, Op 8');
});

test('dólar: a operação entra pela metade, com o motivo e o vencimento que caiu fora da conta', () => {
  const read = translateFx({ asOf: '2027-04-07', baseline: null, allowMissingBaseline: true, scenarios: [{ label: 'Alta', rate: '6.20' }], exposures: [
    usd('nenhum', incomplete(['future_schedule_missing'])), usd('soma', incomplete(['principal_exceeds_balance'])), usd('antigo', incomplete(['payments_since_balance_unknown'])),
    usd('vencida', incomplete(['future_schedule_missing'])), usd('sem-saldo', incomplete(['balance_missing_or_invalid'], { outstanding: null })),
    usd('euro', { currency: 'EUR' })] });
  const rows = fxOutside(read, [{ id: 'nenhum', maturity_on: '2027-10-15' }, { id: 'soma', maturity_on: '2030-01-01' }, { id: 'vencida', maturity_on: '2027-02-15' }]);
  const of = (id) => rows.find((row) => row.operation === `Operação ${id}`);
  assert.equal(of('nenhum').partial, true);
  assert.match(of('nenhum').text, /O vencimento final, em 15\/10\/2027, cai dentro do período\.$/);
  assert.doesNotMatch(of('soma').text, /vencimento final/, 'vencimento depois do período não é principal omitido');
  assert.deepEqual(of('soma').steps, ['schedule']);
  assert.deepEqual(of('nenhum').steps, ['schedule_missing']);
  assert.deepEqual(of('antigo').steps, ['balance']);
  assert.match(of('vencida').text, /foi em 15\/02\/2027: confirme se a operação foi quitada ou prorrogada\.$/);
  assert.deepEqual(of('vencida').steps, ['dates']);
  assert.deepEqual(of('sem-saldo').steps, ['balance']);
  assert.equal(of('sem-saldo').partial, undefined);
  assert.match(of('euro').text, /^Moeda EUR: /);
  const gaps = fxGaps(read.gaps, rows);
  assert.ok(gaps.includes(FX_NO_BASELINE_GAP), 'a lacuna que não é de uma operação continua');
  assert.ok(!gaps.some((gap) => Object.values(FX_OPERATION_GAPS).includes(gap)));
  assert.equal(gaps.filter((gap) => gap.startsWith('Câmbio — ')).length, 6);
});

test('IPCA: mantém a lacuna escrita pelo motor e só oferece passo quando a empresa pode resolver', () => {
  const rows = ipcaOutside([
    { facility_id: 'a', name: 'Debênture', status: 'refused', reason: 'observation_missing' }, { facility_id: 'b', name: 'Ponte', status: 'calculated' },
    { facility_id: 'c', name: 'Longa', status: 'refused', reason: 'other' }], [{ facility_id: 'c', contract_id: 'k' }], (row) => `gap ${row.name}`);
  assert.deepEqual(rows.map((row) => [row.operation, row.steps, row.gap, row.contract_id]), [['Debênture', [], 'gap Debênture', null], ['Longa', ['terms'], 'gap Longa', 'k']]);
});

test('o aviso do quadro perde a frase genérica e guarda o resto', () => {
  const { schedule, balance } = FX_OPERATION_GAPS;
  assert.equal(withoutGenericGaps(`Limite. ${balance}; ${schedule}. Saldo em reais.`), 'Limite. Saldo em reais.');
  assert.equal(withoutGenericGaps(`Limite. ${schedule}. Saldo em reais.`), 'Limite. Saldo em reais.');
  assert.equal(withoutGenericGaps('Sem lacuna.'), 'Sem lacuna.');
});

test('contratada que ainda não começou é dita com a data e sem passo, nos três fatores', () => {
  const text = 'Começa em 15/04/2027 e ainda não tem saldo: nem o crédito nem as parcelas entram na conta.';
  const [cdi] = cdiOutside({ incomplete: [], excluded: [{ facility_id: 'a', contract_id: 'k', reason: 'starts_after_cutoff', begins_on: '2027-04-15', classification: 'out_of_scope' }] }, () => 'Capital de giro');
  assert.deepEqual([cdi.text, cdi.steps], [text, []]);
  const ipca = ipcaLater([{ facility_id: 'b', name: 'Ponte', indexer: 'ipca', begins_on: '2027-04-15' }, { facility_id: 'c', name: 'Prefixada', indexer: 'pre', begins_on: '2027-04-15' }, { facility_id: 'd', name: 'Em curso', indexer: 'ipca' }]);
  assert.deepEqual(ipca.map((row) => [row.operation, row.text, row.steps]), [['Ponte', text, []]]);
  const read = translateFx({ asOf: '2027-04-07', baseline: null, allowMissingBaseline: true, scenarios: [{ label: 'Alta', rate: '6.20' }], exposures: [usd('nova', incomplete(['balance_missing_or_invalid'], { outstanding: null }))] });
  const [fx] = fxOutside(read, [{ id: 'nova', starts_on: '2027-04-15', maturity_on: '2029-04-15' }]);
  assert.deepEqual([fx.text, fx.steps], [text, []]);
});
