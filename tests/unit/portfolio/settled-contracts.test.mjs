import test from 'node:test';
import assert from 'node:assert/strict';
import { debtClosed, debtClosedText, settledContracts, withDebtClosed } from '../../../lib/finance/settled-contracts.mjs';
import { contractExceptions } from '../../../lib/finance/contract-portfolio.mjs';
import { contractInformationQuality } from '../../../lib/finance/contract-operational.mjs';
import { resolutionWork } from '../../../lib/finance/resolution-work.mjs';
import { buildDataQuality } from '../../../lib/finance/data-quality.mjs';

// Contrato vigente cuja dívida já saiu da carteira (ARA-51, ARA-34): o que falta é encerrar, não renovar nem registrar de novo.
const today = '2026-12-27';
const op = (id, contract_id, status) => ({ id, name: `Operação ${id}`, contract_id, status });
const contract = (more = {}) => ({ id: 'c1', title: 'Ponte IPCA', product: 'credit', status: 'active', provider_name: 'Banco Alfa', starts_on: '2025-01-01', ends_on: '2027-01-10', renewal_notice_days: 30, owner_id: null, ...more });

test('só conta a dívida quando toda operação do contrato foi encerrada; cancelada não é quitada', () => {
  const settled = settledContracts([op('a', 'c1', 'matured'), op('b', 'c1', 'matured'), op('c', 'c2', 'matured'), op('d', 'c2', 'active'), op('e', 'c3', 'matured'), op('f', 'c3', 'prospective'), op('g', 'c4', 'cancelled'), op('h', null, 'matured')]);
  assert.deepEqual([...settled], [['c1', [{ facility_id: 'a', operation: 'Operação a' }, { facility_id: 'b', operation: 'Operação b' }]]]);
});

test('leitura que falhou não vira afirmação; contrato encerrado ou de outro produto não recebe a marca', () => {
  const settled = new Map([['c1', [{ facility_id: 'a', operation: 'Giro' }]]]);
  assert.equal('debt_closed' in withDebtClosed(contract(), null), false);
  assert.equal(withDebtClosed(contract({ id: 'c9' }), settled).debt_closed, null);
  assert.equal(debtClosed(withDebtClosed(contract(), settled)), true);
  for (const other of [contract({ status: 'expired' }), contract({ product: 'acquiring' })]) assert.equal(debtClosed(withDebtClosed(other, settled)), false);
  assert.equal(debtClosed({ ...contract({ status: 'terminated' }), debt_closed: settled.get('c1') }), false);
});

test('o texto diz quais operações e não passa de três nomes', () => {
  const rows = (n) => Array.from({ length: n }, (_, i) => ({ facility_id: String(i), operation: `Op ${i + 1}` }));
  assert.equal(debtClosedText(rows(1)), 'A dívida deste contrato já foi encerrada na carteira (Op 1), e ele continua entre os vigentes.');
  assert.match(debtClosedText(rows(5)), /\(Op 1, Op 2 e Op 3 e mais 2\)/);
});

test('com a dívida encerrada, prazo de aviso e dados incompletos deixam de ser a pendência', () => {
  const closed = { ...contract(), debt_closed: [{ facility_id: 'a', operation: 'Giro' }] };
  assert.ok(contractExceptions(contract(), today).includes('past_notice'));
  assert.deepEqual(contractExceptions(closed, today), ['debt_closed']);
  const codes = (row) => contractInformationQuality(row, { today }).signals.map((item) => item.code);
  assert.deepEqual(codes(contract({ current_version: 0 })), ['contract_owner_missing', 'contract_terms_missing', 'contract_renewal_review']);
  assert.deepEqual(codes({ ...closed, current_version: 0 }), ['contract_debt_closed', 'contract_terms_missing']);
});

test('Central: uma linha que pede encerrar o contrato, mesmo antes do prazo; quem só lê recebe um passo que consegue dar', () => {
  const work = (row, more = {}) => resolutionWork({ approvals: [], clauses: [], rfqs: [], contracts: [row], today, viewer: { id: 'u1', role: 'finance_manager' }, nameOf: (id) => id, productOf: () => 'Crédito', manage: true, ...more }).items.filter((item) => item.kind === 'renewal');
  const settled = { debt_closed: [{ facility_id: 'a', operation: 'Giro' }] };
  assert.deepEqual(work(contract({ ends_on: '2028-01-10' })), [], 'contrato longe do prazo e com dívida não entra');
  const [far] = work(contract({ ends_on: '2028-01-10', ...settled }));
  assert.deepEqual([far.group, far.status.label, far.next, far.when], ['act', 'Dívida encerrada, contrato vigente', 'Encerrar contrato', { at: '2028-01-10', label: 'Termina em' }]);
  assert.match(far.what, /A dívida deste contrato já foi encerrada na carteira \(Giro\)/);
  assert.deepEqual(work(contract({ ends_on: '2026-12-20', ...settled })).map((item) => [item.rank, item.when.label]), [['late', 'Terminou em']]);
  assert.equal(work(contract(settled), { manage: false })[0].next, 'Ver contrato');
});

test('Qualidade dos dados não manda registrar de novo uma dívida quitada', () => {
  const group = (facilities) => buildDataQuality({ today, structure: { operations: [], ladder_status: 'available' }, facilities, history: null, payments: [], covenants: [], contracts: [contract()], guarantees: [], facts: [], sources: [] })
    .outside.find((row) => row.key === 'contracts').items;
  const [never] = group([]);
  assert.deepEqual([never.register, never.close], [true, undefined]);
  const [closed] = group([op('a', 'c1', 'matured')]);
  assert.deepEqual([closed.register, closed.close, closed.action], [undefined, true, 'Encerrar contrato']);
  assert.match(closed.text, /Operação a.*Encerre o contrato ou, se ainda houver dívida nele, registre a operação que falta/);
  assert.deepEqual(group([op('a', 'c1', 'matured'), op('b', 'c1', 'active')]), []);
});
