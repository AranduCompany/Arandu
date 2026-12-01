import test from 'node:test';
import assert from 'node:assert/strict';
import { splitAward, toCents, MAX_AWARD_LINES } from '../../../lib/finance/split-award.mjs';
import { estimateCreditTotalCost } from '../../../lib/finance/products.mjs';

const pre = (rate, fees = 0) => ({ interest_rate_month: rate, index: 'pre', amortization: 'price', grace_months: 0, fees_amount: fees });
const prop = (id, offered, extra = {}, status = 'submitted') => ({
  id, provider_name: `Inst ${id}`, status, currency: 'BRL',
  terms: { ...pre(2), offered_amount: offered, term_months: 24, ...extra }
});
const codes = (r) => r.issues.map((i) => i.code);

test('toCents: centavos exatos, formato brasileiro, recusa de frações e limites', () => {
  assert.equal(toCents('1.234,56'), 1234.56);
  assert.equal(toCents('1234.56'), 1234.56);
  assert.equal(toCents(0.01), 0.01);
  assert.equal(toCents('0,01'), 0.01);
  assert.equal(toCents(0.001), null, '0,001 não pode virar zero');
  assert.equal(toCents('0,001'), null);
  assert.equal(toCents(10.001), null, 'mais de 2 casas é recusado, não arredondado');
  assert.equal(toCents(1e12), 1e12);
  assert.equal(toCents(1e12 + 1), null);
  assert.equal(toCents(Number.NaN), null);
  assert.equal(toCents('abc'), null);
  assert.equal(toCents(0), null);
});

test('alocação completa entre duas instituições fecha a demanda e a soma é exata em centavos', () => {
  const r = splitAward({ amount: 300000 }, [{ proposal_id: 'a', amount: 200000 }, { proposal_id: 'b', amount: 100000 }],
    [prop('a', 250000), prop('b', 150000)]);
  assert.equal(r.complete, true);
  assert.equal(r.allocated_amount, 300000);
  assert.equal(r.unallocated_amount, 0);
  assert.equal(r.split, true);
  assert.deepEqual(codes(r), []);
});

test('saldo não alocado é exibido e a alocação parcial não se declara completa', () => {
  const r = splitAward({ amount: 300000 }, [{ proposal_id: 'a', amount: 200000 }], [prop('a', 250000)]);
  assert.equal(r.unallocated_amount, 100000);
  assert.equal(r.complete, false);
  assert.equal(r.split, false);
  assert.deepEqual(codes(r), [], 'saldo não é erro, é estado');
});

test('soma de frações não produz erro de ponto flutuante', () => {
  const r = splitAward({ amount: 0.3 }, [{ proposal_id: 'a', amount: 0.1 }, { proposal_id: 'b', amount: 0.2 }],
    [prop('a', 1), prop('b', 1)]);
  assert.equal(r.allocated_amount, 0.3);
  assert.equal(r.unallocated_amount, 0);
  assert.equal(r.complete, true);
});

test('impede alocação superior à demanda', () => {
  const r = splitAward({ amount: 100000 }, [{ proposal_id: 'a', amount: 80000 }, { proposal_id: 'b', amount: 40000 }],
    [prop('a', 90000), prop('b', 90000)]);
  assert.ok(codes(r).includes('exceeds_demand'));
  assert.equal(r.complete, false);
  assert.equal(r.unallocated_amount, -20000);
});

test('impede alocação acima da disponibilidade declarada da instituição', () => {
  const r = splitAward({ amount: 300000 }, [{ proposal_id: 'a', amount: 260000 }], [prop('a', 250000)]);
  assert.ok(codes(r).includes('exceeds_availability'));
  assert.equal(r.complete, false);
});

test('disponibilidade não declarada bloqueia a linha', () => {
  const p = prop('a', undefined);
  delete p.terms.offered_amount;
  const r = splitAward({ amount: 100000 }, [{ proposal_id: 'a', amount: 50000 }], [p]);
  assert.ok(codes(r).includes('availability_unknown'));
  assert.equal(r.complete, false);
});

test('mínimo informado pela empresa e mínimo declarado na proposta são respeitados', () => {
  const byLine = splitAward({ amount: 100000 }, [{ proposal_id: 'a', amount: 1000, min_amount: 5000 }], [prop('a', 100000)]);
  assert.ok(codes(byLine).includes('below_minimum'));
  const byProposal = splitAward({ amount: 100000 }, [{ proposal_id: 'a', amount: 1000 }], [prop('a', 100000, { min_award_amount: 5000 })]);
  assert.ok(codes(byProposal).includes('below_minimum'));
  const ok = splitAward({ amount: 100000 }, [{ proposal_id: 'a', amount: 5000 }], [prop('a', 100000, { min_award_amount: 5000 })]);
  assert.deepEqual(codes(ok), []);
});

test('máximo declarado pela instituição é respeitado', () => {
  const r = splitAward({ amount: 100000 }, [{ proposal_id: 'a', amount: 60000 }], [prop('a', 100000, { max_award_amount: 50000 })]);
  assert.ok(codes(r).includes('above_maximum'));
});

test('propostas fora de envio/revisão não são alocáveis', () => {
  for (const status of ['draft', 'withdrawn']) {
    const r = splitAward({ amount: 100000 }, [{ proposal_id: 'a', amount: 50000 }], [prop('a', 100000, {}, status)]);
    assert.ok(codes(r).includes('proposal_not_eligible'), status);
  }
});

test('moeda ausente em proposta externa e moeda diferente da demanda são recusadas sem conversão', () => {
  const unknown = { ...prop('a', 100000), currency: null, origin: 'buyer_recorded_external' };
  assert.ok(codes(splitAward({ amount: 100000 }, [{ proposal_id: 'a', amount: 50000 }], [unknown])).includes('currency_unknown'));
  const usd = { ...prop('b', 100000), currency: 'USD' };
  const r = splitAward({ amount: 100000 }, [{ proposal_id: 'b', amount: 50000 }], [usd]);
  assert.ok(codes(r).includes('currency_mismatch'));
  assert.equal(r.consolidated.estimable, false);
});

test('linha duplicada, proposta inexistente, lista vazia e excesso de linhas', () => {
  const p = [prop('a', 100000)];
  assert.ok(codes(splitAward({ amount: 100000 }, [{ proposal_id: 'a', amount: 1000 }, { proposal_id: 'a', amount: 1000 }], p)).includes('duplicate_proposal'));
  assert.ok(codes(splitAward({ amount: 100000 }, [{ proposal_id: 'zzz', amount: 1000 }], p)).includes('proposal_not_found'));
  assert.ok(codes(splitAward({ amount: 100000 }, [], p)).includes('no_lines'));
  const many = Array.from({ length: MAX_AWARD_LINES + 1 }, (_, i) => ({ proposal_id: `p${i}`, amount: 1 }));
  assert.ok(codes(splitAward({ amount: 100000 }, many, [])).includes('too_many_lines'));
});

test('valor de linha de 0,001 ou com mais de duas casas é recusado', () => {
  const r = splitAward({ amount: 100000 }, [{ proposal_id: 'a', amount: 0.001 }], [prop('a', 100000)]);
  assert.ok(codes(r).includes('amount_invalid'));
  assert.equal(r.allocated_amount, 0);
});

test('demanda inválida é recusada', () => {
  assert.ok(codes(splitAward({ amount: 0.001 }, [{ proposal_id: 'a', amount: 1 }], [prop('a', 100000)])).includes('demand_invalid'));
  assert.ok(codes(splitAward({ amount: 1e12 + 1 }, [], [])).includes('demand_invalid'));
});

test('concentração por instituição soma o alocado e informa a fração da demanda', () => {
  const r = splitAward({ amount: 300000 }, [{ proposal_id: 'a', amount: 200000 }, { proposal_id: 'b', amount: 100000 }],
    [prop('a', 250000), prop('b', 150000)]);
  assert.equal(r.concentration.reduce((sum, c) => sum + c.amount, 0), r.allocated_amount);
  assert.equal(r.concentration[0].share_of_demand, 0.6667);
  assert.equal(r.concentration[0].share_of_allocated, 0.6667);
});

test('contratação tradicional (uma instituição) continua funcionando', () => {
  const r = splitAward({ amount: 200000 }, [{ proposal_id: 'a', amount: 200000 }], [prop('a', 200000)]);
  assert.equal(r.split, false);
  assert.equal(r.complete, true);
  assert.equal(r.consolidated.estimable, true);
});

test('custo total consolidado é a soma das linhas, sem taxa média nem CET', () => {
  const a = prop('a', 250000, {}, 'submitted');
  const b = prop('b', 150000, { interest_rate_month: 3, term_months: 36 }, 'submitted');
  b.terms = { ...b.terms, interest_rate_month: 3, term_months: 36 };
  const r = splitAward({ amount: 300000 }, [{ proposal_id: 'a', amount: 200000 }, { proposal_id: 'b', amount: 100000 }], [a, b]);
  const expected = Math.round((estimateCreditTotalCost({ ...a.terms, offered_amount: 200000 }).total_cost + estimateCreditTotalCost({ ...b.terms, offered_amount: 100000, term_months: 36 }).total_cost) * 100) / 100;
  assert.equal(r.consolidated.estimable, true);
  assert.equal(r.consolidated.total_cost, expected);
  assert.equal(r.consolidated.weighted_rate, null);
  assert.match(r.consolidated.weighted_rate_reason, /não é apresentada/);
});

test('custo consolidado não é apresentado parcialmente quando uma linha não é calculável', () => {
  const indexed = { ...prop('b', 100000), terms: { ...pre(2), index: 'cdi', offered_amount: 100000, term_months: 24 } };
  const r = splitAward({ amount: 300000 }, [{ proposal_id: 'a', amount: 200000 }, { proposal_id: 'b', amount: 100000 }], [prop('a', 250000), indexed]);
  assert.equal(r.consolidated.estimable, false);
  assert.equal(r.consolidated.total_cost, null);
});

test('custo consolidado não é apresentado enquanto houver problema na alocação', () => {
  const r = splitAward({ amount: 100000 }, [{ proposal_id: 'a', amount: 200000 }], [prop('a', 250000)]);
  assert.equal(r.consolidated.estimable, false);
  assert.equal(r.consolidated.total_cost, null);
});

test('o módulo nunca recomenda: recomendação é null e nenhum termo de ranking aparece', () => {
  const r = splitAward({ amount: 300000 }, [{ proposal_id: 'a', amount: 200000 }, { proposal_id: 'b', amount: 100000 }], [prop('a', 250000), prop('b', 150000)]);
  assert.equal(r.recommendation, null);
  const text = JSON.stringify(r).toLowerCase();
  for (const word of ['winner', 'vencedor', 'melhor', 'best', 'rank']) assert.equal(text.includes(word), false, word);
});
