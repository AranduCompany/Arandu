import test from 'node:test';
import assert from 'node:assert/strict';
import { displayMoney, pluralText } from '../../../lib/finance/display-text.mjs';

test('contagem ganha a forma certa, com o verbo junto; o resto do texto não muda', () => {
  assert.equal(pluralText('1 exposição(ões) incompleta(s) fora do cálculo'), '1 exposição incompleta fora do cálculo');
  assert.equal(pluralText('3 exposição(ões) incompleta(s) fora do cálculo'), '3 exposições incompletas fora do cálculo');
  assert.equal(pluralText('1 operação(ões) sem cronograma consistente ficaram fora do total'), '1 operação sem cronograma consistente ficou fora do total');
  assert.equal(pluralText('2 lançamento(s) rejeitado(s) na verificação; 1 lançamento(s) inválido(s)'), '2 lançamentos rejeitados na verificação; 1 lançamento inválido');
  assert.equal(pluralText('1.200 registro(s) elegível(is)'), '1.200 registros elegíveis');
  assert.equal(pluralText('entradas não declaradas em 3 mês(es) do horizonte'), 'entradas não declaradas em 3 meses do horizonte');
  assert.equal(pluralText('entradas não declaradas em 1 mês(es) do horizonte'), 'entradas não declaradas em 1 mês do horizonte');
  assert.equal(pluralText('termina 2 dia(s) útil(eis) antes da data'), 'termina 2 dias úteis antes da data');
  for (const text of ['caixa disponível não registrado', 'Alta de 2 p.p. (hipótese)', null, 7]) assert.equal(pluralText(text), text);
});

test('moeda: só valor exato com código e centavos', () => {
  assert.equal(displayMoney('USD 500000.00'), 'USD 500.000,00');
  assert.equal(displayMoney('EUR -1234567.89'), 'EUR -1.234.567,89');
  for (const value of ['R$ 8.000.000,00', 'USD 1.5', '500000.00', 'USD 500.000,00', null]) assert.equal(displayMoney(value), value);
});
