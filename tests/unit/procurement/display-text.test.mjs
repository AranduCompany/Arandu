import test from 'node:test';
import assert from 'node:assert/strict';
import { displayMoney, pluralText, wholeMoney } from '../../../lib/finance/display-text.mjs';
import { readableText } from '../../../lib/finance/tool-labels.mjs';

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

test('termo do modelo de dados e área do plano saem em português só na apresentação', () => {
  assert.equal(readableText('Nenhuma facility ativa registrada para esta entidade.'), 'Nenhuma operação ativa registrada para esta entidade.');
  assert.equal(readableText('Sem facilities ativas cadastradas.'), 'Sem operações ativas cadastradas.');
  assert.equal(readableText('Scenario & Stress Testing'), 'Cenários e estresse');
  assert.equal(readableText('Use get_debt_service_profile.'), 'Use "Principal declarado a vencer".');
  for (const text of ['Capital de giro', 'Análise financeira', null, 7]) assert.equal(readableText(text), text);
});

test('data ISO dentro de frase vira data de leitura; identificador e mês passam intactos', async () => {
  const { readableDates } = await import('../../../lib/finance/display-text.mjs');
  assert.equal(readableDates('SGS 12, janela 2026-11-24 a 2026-12-22; fim'), 'SGS 12, janela 24/11/2026 a 22/12/2026; fim');
  assert.equal(readableDates('fx-2026-12-22 e 2026-12'), 'fx-2026-12-22 e 2026-12');
  assert.equal(readableDates(null), null);
});

test('símbolo da moeda fica junto do número na quebra de linha; o resto do texto não muda', () => {
  assert.equal(wholeMoney('Espera aprovação (R$ 12.000.000,00) e US$ 800,00'), 'Espera aprovação (R$\u00a012.000.000,00) e US$\u00a0800,00');
  assert.equal(wholeMoney('EUR -5,00, € 3,00'), 'EUR\u00a0-5,00, €\u00a03,00');
  for (const same of ['Saldo em BRL por indexador', 'CDI de 13,65%', 'Não informado']) assert.equal(wholeMoney(same), same);
});

test('pendências gravadas como código saem com o nome do dado; texto comum e código desconhecido não mudam', () => {
  assert.equal(readableText('balance_known_at_cutoff'), 'nenhum saldo registrado até a data de corte');
  assert.equal(readableText('di_percentage, di_calendar'), 'percentual do CDI ausente; calendário de feriados ausente');
  for (const text of ['di_percentage, campo_novo', 'saldo, prazo', 'price', '—', 'Falta o contrato']) assert.equal(readableText(text), text);
});
