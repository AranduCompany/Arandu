import test from 'node:test';
import assert from 'node:assert/strict';
import { presentValueDetail, presentValuePage } from '../../../lib/finance/value-presenter.mjs';
import { VALUE_DIMENSIONS, valueFilters } from '../../../lib/finance/value-realization.mjs';

const ID = '00000000-0000-4000-8000-0000000000b1';
const all = Object.fromEntries(VALUE_DIMENSIONS.map((k) => [k, k === 'term_months' ? '12' : `mesmo ${k === 'service' ? 'serviço' : 'critério'}`]));
const record = (more = {}, baseline = {}) => ({ id: ID, contract_id: ID, contract_version: 1, title: 'MDR negociado', kind: 'NEGOTIATED_SAVINGS', currency: 'BRL', product: 'acquiring', status: 'active', comparability: 'comparable', value_amount: 162233.4, target_amount: 2549766.6,
  period_start: '2026-11-25', period_end: '2027-11-24', owner_id: ID, created_at: '2026-12-23T10:00:00Z', evidence_reference: 'Ata 12', reason: 'Troca de credenciador', target_dimensions: all, target_snapshot: { terms: { contract_number: 'LUM-1' }, effective_from: '2026-11-23' },
  methodology_snapshot: { formula: 'baseline_period_total - target_period_total' }, baseline: { source: 'proposal', reference: 'Concorrência', as_of: '2026-11-13', amount: 2712000, dimensions: all, ...baseline }, ...more });
const RAW = /undefined|null|NaN|\[object|_total|incomplete|comparable|\{\\"|\d{4}-\d{2}-\d{2}/;
const text = (detail) => JSON.stringify([detail.facts, detail.lines, detail.tables, detail.fields]).replaceAll(ID, '');

test('detalhe: a conta aparece aberta, o método em português e nenhum código do registro', () => {
  const detail = presentValueDetail({ record: record(), methodology: { version: 1 }, today: '2026-12-23' });
  assert.deepEqual(detail.facts.map((f) => [f.label, f.value.replace(/\s/g, ' ')]), [['Linha de base', 'R$ 2.712.000,00'], ['Custo no contrato', 'R$ 2.549.766,60'], ['Economia negociada', 'R$ 162.233,40']]);
  const method = detail.fields[0].items.find(([label]) => label === 'Método')[1];
  assert.match(method, /^Custo total na linha de base menos o custo total no contrato.*negociado não é realizado\. Versão 1\.$/);
  assert.equal(detail.fields.at(-1).title, 'Critérios iguais nos dois custos');
  assert.equal(detail.fields.at(-1).items.length, VALUE_DIMENSIONS.length);
  assert.doesNotMatch(text(detail), RAW);
});

test('próximo passo: a realização só é oferecida com o período encerrado e uma vez', () => {
  const at = (today, observations = [], more) => presentValueDetail({ record: record(more), observations, today });
  const offered = (detail) => detail.actions.some((a) => a.post === 'value/observe');
  assert.equal(offered(at('2027-11-24')), false, 'no último dia o período ainda não terminou');
  assert.match(at('2026-12-23').lines[0], /Ainda é uma estimativa.*depois de 24\/11\/2027/);
  assert.equal(offered(at('2027-11-25')), true);
  const seen = [{ source: 'statement', evidence_reference: 'Extrato 11/2027', observed_amount: 2600000, period_start: '2026-11-25', period_end: '2027-11-24', verified_by: ID, verified_at: '2027-12-01T10:00:00Z', verification_reason: 'Conferido' }];
  const done = at('2027-12-02', seen);
  assert.equal(offered(done), false);
  assert.match(done.lines[0], /já foi registrada/);
  assert.match(JSON.stringify(done.fields), /Extrato: Extrato 11\/2027/);
  assert.equal(offered(at('2027-12-02', [], { status: 'invalidated', invalidation_reason: 'Duplicado', invalidated_at: '2027-12-01T00:00:00Z' })), false);
  assert.doesNotMatch(text(done), RAW);
});

test('sem cálculo: diz o que falta ou o que é diferente, e nunca mostra zero', () => {
  const partial = presentValueDetail({ record: record({ kind: 'COST_AVOIDANCE', comparability: 'incomplete', value_amount: null, target_dimensions: { service: 'Antecipação' } }, { dimensions: { service: 'Antecipação' } }) });
  assert.equal(partial.facts[0].label, 'Custo que teria ocorrido');
  assert.equal(partial.facts[2].value, 'Sem cálculo defensável');
  assert.match(partial.lines[0], /falta informar unidade econômica, volume, indexador, prazo.*registre de novo/);
  assert.deepEqual(partial.tables, []);
  const distinct = presentValueDetail({ record: record({ comparability: 'not_comparable', value_amount: null, target_dimensions: { ...all, term_months: '24' } }) });
  assert.match(distinct.lines[0], /não são as mesmas em prazo\./);
  assert.deepEqual(distinct.tables[0].rows, [['Prazo (meses)', '12', '24']]);
  const bare = presentValueDetail({ record: { id: ID, title: 'x', kind: 'NEGOTIATED_SAVINGS', currency: 'BRL', status: 'active', comparability: 'incomplete', value_amount: null, period_start: '2026-01-01', period_end: '2026-12-31', contract_id: ID, evidence_reference: 'a', reason: 'b' } });
  assert.doesNotMatch(text(bare), /undefined|NaN|R\$/);
});

test('lista: tipos e moedas não se somam, a situação é uma palavra e a diferença fica na mesma coluna que a Demo confere', () => {
  const page = presentValuePage({ rows: [record(), record({ kind: 'COST_AVOIDANCE', comparability: 'incomplete', value_amount: null })], contracts: [], next: null,
    totals: [{ kind: 'NEGOTIATED_SAVINGS', currency: 'BRL', records: 1, comparable: 1, value_amount: 162233.4 }, { kind: 'COST_AVOIDANCE', currency: 'BRL', records: 1, comparable: 0, value_amount: null }] });
  assert.deepEqual(page.cards[0].metrics.map((m) => [m.label, m.value.replace(/\s/g, ' '), m.note]), [['Economia negociada · BRL', 'R$ 162.233,40', '1 de 1 registro com cálculo'], ['Custo evitado · BRL', 'Sem cálculo defensável', '0 de 1 registro com cálculo']]);
  assert.match(page.cards[0].note, /não se somam/);
  assert.deepEqual(page.rows.map((row) => [row.cells[3].replace(/\s/g, ' '), row.cells[4], row.note]), [['R$ 162.233,40', 'Declarado', 'Economia negociada'], ['Sem cálculo defensável', 'Faltam critérios', 'Custo evitado']]);
  assert.doesNotMatch(JSON.stringify(page.rows.map((row) => row.cells)), RAW);
  assert.deepEqual(presentValuePage({ rows: [], totals: [], contracts: [], next: null }).cards, []);
});

test('período padrão alcança contrato de 12 meses que atravessa o ano, dentro do limite de cinco anos', () => {
  const year = new Date().getUTCFullYear(), { start, end } = valueFilters(new URLSearchParams());
  assert.deepEqual([start, end], [`${year - 1}-01-01`, `${year + 1}-12-31`]);
});
