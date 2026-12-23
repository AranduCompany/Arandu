import test from 'node:test';
import assert from 'node:assert/strict';
import { trailing12mPct } from '../../../lib/finance/bcb-sgs-ipca.mjs';

const observations = (rates) => Array.from({ length: 12 }, (_, i) => ({
  competence: `2025-${String(i + 1).padStart(2, '0')}`,
  value: rates[i] ?? '0',
  basis: 'observed'
}));

// Referência independente: Python Decimal (120 dígitos), produto dos fatores
// (1 + taxa/100), menos 1, vezes 100, quantize(0.0001, ROUND_HALF_UP).
const benchmarks = [
  ['zero observado', Array(12).fill('0'), '0.0000'],
  ['inflação constante', Array(12).fill('0.50'), '6.1678'],
  ['deflação constante', Array(12).fill('-0.50'), '-5.8377'],
  ['deflação em um mês', ['-0.10'], '-0.1000'],
  ['empate para cima', ['0.05', '0.10'], '0.1501'],
  ['empate negativo afastado de zero', ['0.05', '-0.10'], '-0.0501'],
  ['resíduo negativo vira zero canônico', ['0.05', '-0.05'], '0.0000'],
  ['inflação de 0,0001 em todos os meses', Array(12).fill('0.0001'), '0.0012'],
  ['deflação de 0,0001 em todos os meses', Array(12).fill('-0.0001'), '-0.0012'],
  ['taxas alternadas não se anulam', ['1.00', '-1.00', '1.00', '-1.00', '1.00', '-1.00', '1.00', '-1.00', '1.00', '-1.00', '1.00', '-1.00'], '-0.0600'],
  ['taxas históricas sintéticas variadas', ['0.53', '0.28', '0.11', '-0.04', '0.88', '0.52', '0.47', '0.33', '0.10', '-0.21', '0.68', '1.21'], '4.9606'],
  ['limites da representação de origem', ['99.9999', '-99.9999'], '-99.9998'],
  ['próximo do limite de perda', Array(12).fill('-99.9999'), '-100.0000'],
  ['fator positivo grande', Array(12).fill('99.9999'), '409497.5424'],
];

for (const [name, rates, expected] of benchmarks) {
  test(`acumulado do IPCA: ${name}`, () => {
    const input = observations(rates).reverse();
    assert.deepEqual(trailing12mPct(input), {
      value: expected,
      from: '2025-01',
      through: '2025-12',
      methodology: 'ipca-trailing-12m-exact-v2'
    });
    assert.equal(input[0].competence, '2025-12');
  });
}

test('usa somente a janela observada mais recente, inclusive na virada de ano', () => {
  const base = observations(['80', '2']);
  base.push({ competence: '2026-01', basis: 'observed', value: '-1' });
  base.push({ competence: '2026-02', basis: 'declared', value: '90' });
  assert.equal(trailing12mPct(base).value, '0.9800');
  assert.equal(trailing12mPct(base).from, '2025-02');
  assert.equal(trailing12mPct(base).through, '2026-01');
});

for (const [name, invalid] of [
  ['lacuna', base => base.filter(row => row.competence !== '2025-05')],
  ['duplicata na borda da janela', base => [{ ...base[0], value: '8' }, ...base]],
  ['competência inválida', base => [{ ...base[0], competence: '2025-13' }, ...base.slice(1)]],
  ['valor fora da precisão publicada', base => [{ ...base[0], value: '0.00001' }, ...base.slice(1)]]
]) {
  test(`acumulado indisponível: ${name}`, () => {
    assert.equal(trailing12mPct(invalid(observations(['0.50']))), null);
  });
}
