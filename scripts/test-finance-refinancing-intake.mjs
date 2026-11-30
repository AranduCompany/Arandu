// Refinancing intake: facility canônica → rascunho de RFQ sem inventar condição
// e sem vazar provedor atual/nome interno para provedores convidados.
import assert from 'node:assert/strict';
import { refinancingPrefill } from '../finance/src/views/refinancing-intake.js';

const facility = { id: 'f1', name: 'CCB Banco Incumbente 2024', kind: 'term_loan', currency: 'BRL', maturity_on: '2027-03-31', provider_id: 'p1' };
const brl = refinancingPrefill({ facility, outstanding: '1250000.4', asOf: '2026-11-01' });
assert.equal(brl.product, 'credit');
assert.equal(brl.demand.purpose, 'refinanciamento');
assert.equal(brl.demand.amount, 1250000);
assert.equal(brl.demand.term_months, undefined, 'prazo não é inventado');
assert.match(brl.description, /31\/03\/2027/);
assert.match(brl.description, /01\/11\/2026/);
for (const text of [brl.title, brl.description]) assert.ok(!text.includes('Incumbente') && !text.includes('CCB'), 'nome interno não vai aos provedores');
assert.equal(brl.internal.amount_source, 'outstanding_snapshot');

const usd = refinancingPrefill({ facility: { ...facility, currency: 'USD' }, outstanding: 500000 });
assert.equal(usd.demand.amount, undefined, 'moeda estrangeira não vira reais');
assert.match(usd.description, /USD/);

const unknown = refinancingPrefill({ facility: { ...facility, maturity_on: null, kind: 'weird' }, outstanding: null });
assert.equal(unknown.demand.amount, undefined);
assert.equal(unknown.internal.amount_source, null);
assert.match(unknown.title, /operação de crédito/);
assert.throws(() => refinancingPrefill({ facility: null }));
console.log('refinancing intake: ok');
