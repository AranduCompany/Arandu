import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FROM_DEBT, fromDebt } from '../../../lib/finance/passport-from-debt.mjs';
import { catalogField } from '../../../lib/finance/passport.mjs';

const row = (operation, institution, maturity_on) => ({ operation, institution, maturity_on });
const structure = { as_of: '2027-04-07', operations: [row('Giro', 'Banco Beta', '2028-06-10'), row('CCB', 'Banco Alfa', '2027-11-30'), row('Finame', 'Banco Beta', null), row('Mútuo', 'Instituição não informada', '2029-01-15'), row('Antiga', 'Banco Gama', '2027-01-10')] };

test('bancos: cada instituição uma vez; sem instituição ou já vencida é dita fora do texto', () => {
  assert.deepEqual(fromDebt('bancos_relacionamento', structure), { text: 'Banco Alfa e Banco Beta', operations: 4, left: ['Fora do texto: Antiga, com o vencimento já passado.', 'Fora do texto: Mútuo, sem instituição informada.'] });
});

test('linhas e vencimentos: por data, sem saldo no texto; o que não tem vencimento só entra nas linhas', () => {
  assert.equal(fromDebt('linhas_credito_contratadas', structure).text, 'CCB, Banco Alfa, até 30/11/2027; Giro, Banco Beta, até 10/06/2028; Mútuo, até 15/01/2029; Finame, Banco Beta');
  const dates = fromDebt('calendario_vencimentos', structure);
  assert.equal(dates.text, '30/11/2027: CCB; 10/06/2028: Giro; 15/01/2029: Mútuo');
  assert.deepEqual(dates.left, ['Fora do texto: Antiga, com o vencimento já passado.', 'Fora do texto: Finame, sem vencimento informado.']);
});

test('carteira grande cabe no campo e diz quantas ficaram de fora; sem dado não há texto; leitura que falhou é nula', () => {
  const many = { as_of: '2027-04-07', operations: Array.from({ length: 60 }, (_, i) => row(`Operação número ${i}`, 'Banco Alfa', '2028-06-10')) };
  const { text } = fromDebt('linhas_credito_contratadas', many);
  assert.ok(text.length <= 500);
  assert.equal(Number(text.match(/; e mais (\d+)$/)[1]), 60 - text.split('; ').length + 1);
  assert.equal(fromDebt('calendario_vencimentos', { as_of: '2027-04-07', operations: [] }).text, null);
  assert.equal(fromDebt('bancos_relacionamento', null), null);
  assert.equal(fromDebt('receita_anual', structure), null);
});

test('o formulário oferece a carteira exatamente nos campos que ela responde', () => {
  const listed = readFileSync(new URL('../../../finance/src/views/passport.js', import.meta.url), 'utf8').match(/const DEBT_FIELDS = \[([^\]]+)\]/)[1].match(/[a-z_]+/g);
  assert.deepEqual([...listed].sort(), ['endividamento_bancario', ...FROM_DEBT].sort());
  for (const key of FROM_DEBT) assert.equal(catalogField(key).type, 'text');
});
