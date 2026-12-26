import test from 'node:test';
import assert from 'node:assert/strict';
import { scenarioNextSteps } from '../../../lib/finance/scenario-next-steps.mjs';

const ENTITY = '00000000-0000-4000-8000-0000000000e1', CLAUSE = '/finance/covenants.html?obligation_id=x';
const ratio = (...states) => states.map((status) => ({ kind: 'ratio', value: '2.0000', status }));
const delta = (...values) => values.map((value, i) => ({ kind: i ? 'delta' : 'base', value }));
const next = (rows, extra = {}) => scenarioNextSteps({ summary: { scenarios: ['Base', 'Alta', 'Crise'], rows }, entity: ENTITY, clauseHref: CLAUSE, ...extra });
const plain = (steps) => steps.map((step) => step.text.replace(/\u00a0/g, ' '));

test('covenant além do limite leva à cláusula; dentro do limite não gera passo', () => {
  const row = (...states) => ({ id: 'covenant', title: 'Dívida / EBITDA', cells: ratio(...states) });
  assert.deepEqual(next([row('within', 'within', 'within')]), []);
  assert.deepEqual(next([row('within', 'beyond', 'beyond')]), [{ id: 'covenant', text: 'Dívida / EBITDA passa do limite em “Alta” e “Crise”.', actions: [{ label: 'Abrir a cláusula', href: CLAUSE }] }]);
  assert.deepEqual(plain(next([row('beyond', 'beyond', 'within')])), ['Dívida / EBITDA já está além do limite com os valores que você declarou.']);
  assert.deepEqual(next([row('within', 'beyond', 'within')], { clauseHref: null })[0].actions, []);
});

test('com todos os fatores vale mais que só o EBITDA, e conta parcial leva ao registro que falta', () => {
  const alone = { id: 'covenant', title: 'Dívida / EBITDA', cells: ratio('within', 'within', 'within') };
  const all = (extra) => ({ id: 'covenant_all', title: 'Dívida / EBITDA', partial: 2, cells: ratio('within', 'partial', 'beyond'), ...extra });
  const one = next([alone, all()]);
  assert.deepEqual(plain(one), ['Dívida / EBITDA passa do limite em “Crise”.', 'A situação de Dívida / EBITDA em “Alta” depende de 2 operações que ficaram fora da conta.']);
  assert.equal(one[1].actions[0].href, `/finance/data-quality.html?entidade=${ENTITY}`);
  assert.equal(next([all({ companies: [], partial: 1 })])[1].actions[0].href, '/finance/data-quality.html?entidade=grupo', 'no covenant do grupo, falta pode ser de qualquer empresa');
  // Parcial só porque as outras empresas não foram lidas: não há registro desta a completar.
  assert.deepEqual(next([all({ partial: 0, group: true, cells: ratio('within', 'partial', 'partial') })]), []);
});

test('alta de parcelas usa o maior cenário e leva o choque ao caixa; queda e ausência não viram passo', () => {
  const steps = next([{ id: 'service_cdi', cells: delta('100.00', '10.00', '62410.49') }, { id: 'fx_principal', cells: delta('1.00', '550000.00', null) }, { id: 'service_ipca', cells: delta('1.00', '-5.00', '0.00') }],
    { alternatives: [{ label: 'Alta', cdi_pct: '15' }, { label: 'Crise', shock_pp: '2' }] });
  assert.deepEqual(plain(steps), ['As parcelas dos contratos em CDI somam R$ 62.410,49 a mais em “Crise”, até o vencimento.', 'O principal em dólar dos próximos 12 meses custa R$ 550.000,00 a mais em “Alta”.']);
  assert.deepEqual(steps[0].actions, [{ label: 'Estudar amortização, prazo ou taxa', tab: 'alternativas', indexer: 'cdi' }, { label: 'Ver mês a mês no caixa', tab: 'liquidez', shock_pp: '2' }]);
  // Nível do CDI não é choque: o caixa abre sem hipótese inventada.
  assert.equal(next([{ id: 'service_cdi', cells: delta('1.00', '10.00', null) }], { alternatives: [{ label: 'Alta', cdi_pct: '15' }] })[0].actions[1].shock_pp, undefined);
  // Contrato em IPCA também leva ao estudo da estrutura, além do calendário.
  assert.deepEqual(next([{ id: 'service_ipca', cells: delta('1.00', '900.00', null) }])[0].actions, [{ label: 'Estudar a estrutura dos contratos em IPCA', tab: 'alternativas', indexer: 'ipca' }, { label: 'Ver quando vence', href: `/finance/calendar.html?entidade=${ENTITY}` }]);
  // Sem taxa oficial só há valor, não variação.
  assert.deepEqual(next([{ id: 'fx_principal', cells: [{ kind: 'unread', value: null }, { kind: 'total', value: '9.00' }] }]), []);
  assert.equal(/recomend|melhor|vantaj/i.test(JSON.stringify(steps)), false);
});
