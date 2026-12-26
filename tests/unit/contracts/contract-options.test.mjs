import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contractOptions } from '../../../lib/finance/contract-options.mjs';
import { presentCovenantPage } from '../../../lib/finance/covenant-presenter.mjs';
import { presentFeePage } from '../../../lib/finance/fee-presenter.mjs';
import { presentImplementationPage } from '../../../lib/finance/implementation-presenter.mjs';
import { presentPerformancePage } from '../../../lib/finance/performance-presenter.mjs';
import { presentSpendPage } from '../../../lib/finance/spend-presenter.mjs';
import { presentValuePage } from '../../../lib/finance/value-presenter.mjs';

const A = '00000000-0000-4000-8000-0000000000a1', B = '00000000-0000-4000-8000-0000000000b1', C = '00000000-0000-4000-8000-0000000000c1';
// Como a API entrega: com título, vindo de uma solicitação (sem título próprio) e sem nenhum dos dois.
const contracts = [{ id: A, title: 'Fiança Campinas', provider_name: 'Banco Aurora' }, { id: B, title: null, rfq_title: 'Capital de giro 2026', provider_name: 'Banco Boreal' }, { id: C, title: null, provider_name: null, product: null }];
const EXPECTED = [['', 'Selecione o contrato'], [B, 'Capital de giro 2026 · Banco Boreal'], [C, 'Contrato sem título'], [A, 'Fiança Campinas · Banco Aurora']];

test('a lista de contratos vem em ordem alfabética, com a instituição, e começa sem escolha', () => {
  assert.deepEqual(contractOptions(contracts), EXPECTED);
  assert.deepEqual(contractOptions(null), [['', 'Selecione o contrato']]);
});

test('todo formulário que registra em um contrato mostra os mesmos nomes, nunca o identificador, e exige a escolha', () => {
  const pages = {
    covenants: presentCovenantPage({ rows: [], contracts, members: [], next: null }),
    fees: presentFeePage({ rows: [], summary: [], next: null, schedules: [], contracts }),
    implementations: presentImplementationPage({ rows: [], milestones: [], issues: [], contracts, members: [], next: null, today: '2026-12-26' }),
    performance: presentPerformancePage({ rows: [], contracts, dimensions: [{ id: A, dimension_key: 'sla', title: 'Prazo', metric: 'sla', unit: 'percent', version: 1 }], members: [], next: null, monitor: [] }),
    spend: presentSpendPage({ rows: [], contracts, summary: {}, next: null }),
    value: presentValuePage({ rows: [], totals: [], next: null, contracts })
  };
  for (const [name, page] of Object.entries(pages)) {
    const fields = page.forms.flatMap((form) => form.fields).filter(([key]) => key === 'contract_id');
    assert.ok(fields.length, `${name} tem o campo Contrato`);
    for (const [, , options, attrs] of fields) { assert.deepEqual(options, EXPECTED, name); assert.equal(attrs.required, true, name); }
  }
});
