// Campos e textos da importação de pagamentos, compartilhados por tela e servidor (sem dependência de Node).
import { FILE_PROBLEMS, ROW_PROBLEMS } from './facility-import-fields.mjs';

export const PAYMENT_IMPORT_ROWS = 300;
// [campo, rótulo, dica, nomes de coluna reconhecidos (exatos, sem acento e caixa)]
export const PAYMENT_IMPORT_FIELDS = Object.freeze([
  ['contract_number', 'Número do contrato', 'Ou o nome da operação, como está no cadastro.', ['contrato', 'numero do contrato', 'n contrato', 'nº contrato', 'n do contrato', 'operacao', 'nome da operacao', 'codigo']],
  ['provider', 'Instituição', 'Só é necessária se o mesmo contrato existir em mais de uma.', ['instituicao', 'banco', 'credor']],
  ['paid_on', 'Data do pagamento', null, ['data do pagamento', 'data de pagamento', 'pagamento', 'pago em', 'data do debito', 'data']],
  ['competence', 'Competência', 'Mês e ano (11/2026) ou uma data do mês.', ['competencia', 'mes de competencia', 'mes de referencia', 'mes']],
  ['principal_amount', 'Principal pago', null, ['principal', 'principal pago', 'amortizacao', 'amortizacao paga']],
  ['interest_amount', 'Juros pagos', null, ['juros', 'juros pagos']],
  ['monetary_correction_amount', 'Correção monetária paga', null, ['correcao monetaria', 'correcao monetaria paga', 'correcao', 'atualizacao monetaria']],
  ['fees_amount', 'Tarifas pagas', null, ['tarifa', 'tarifas', 'tarifas pagas']],
  ['charges_amount', 'Encargos pagos', 'Multa e mora, por exemplo.', ['encargos', 'encargos pagos', 'multa e mora', 'multa']],
  ['total_amount', 'Total pago', 'Só confere a soma da linha. Não é gravado.', ['total', 'total pago', 'valor total', 'valor pago']],
  ['currency', 'Moeda', 'Só confere com a moeda da operação.', ['moeda']],
  ['schedule_due_on', 'Vencimento da parcela', null, ['vencimento', 'vencimento da parcela', 'data de vencimento']],
  ['evidence_reference', 'Comprovante', 'Número ou nome do comprovante.', ['comprovante', 'numero do comprovante', 'documento', 'numero do documento', 'autenticacao']]
]);
export const REQUIRED_PAYMENT_FIELDS = Object.freeze(['paid_on']);
export const PAYMENT_COMPONENT_FIELDS = Object.freeze(['principal_amount', 'interest_amount', 'monetary_correction_amount', 'fees_amount', 'charges_amount']);
/** De onde veio a planilha: a pessoa declara. Nenhuma destas opções é uma conexão automática. */
export const PAYMENT_IMPORT_SOURCES = Object.freeze({ other_import: 'Controle próprio em planilha', bank_statement: 'Extrato bancário', erp: 'Exportação do ERP', bank_file: 'Arquivo do banco' });
/** De que mês é a linha que não informa a competência. */
export const COMPETENCE_RULES = Object.freeze({ paid_on: 'Mês do pagamento', due_on: 'Mês do vencimento da parcela', none: 'Informar por linha' });

export const PAYMENT_ROW_PROBLEMS = Object.freeze({
  unexpected_columns: ROW_PROBLEMS.unexpected_columns, required: ROW_PROBLEMS.required, invalid_number: ROW_PROBLEMS.invalid_number, ambiguous_number: ROW_PROBLEMS.ambiguous_number,
  negative_number: 'Valor negativo não é aceito: estorno é lançado na operação, sobre o pagamento original', too_many_decimals: ROW_PROBLEMS.too_many_decimals,
  invalid_date: ROW_PROBLEMS.invalid_date, date_system_1904: ROW_PROBLEMS.date_system_1904, invalid_text: ROW_PROBLEMS.invalid_text, dash_value: ROW_PROBLEMS.dash_value, formula_cell: ROW_PROBLEMS.formula_cell, invalid_currency: ROW_PROBLEMS.invalid_currency,
  invalid_month: 'Competência inválida: use MM/AAAA ou uma data', contract_required: 'Falta o contrato: relacione a coluna ou escolha uma operação para a planilha toda',
  competence_required: 'Falta a competência da linha', future_payment: 'A data do pagamento está no futuro', future_competence: 'A competência está no futuro ou muito depois do pagamento',
  components_required: 'Informe ao menos um valor pago: principal, juros, correção, tarifas ou encargos', only_total: 'A linha traz só o total: separe o que é principal e o que é juros',
  total_mismatch: 'A soma dos valores da linha é diferente do total', currency_differs: 'A moeda da linha não é a da operação'
});
export const PAYMENT_FILE_PROBLEMS = Object.freeze({
  ...FILE_PROBLEMS, invalid_row_count: `A planilha precisa ter o cabeçalho e de 1 a ${PAYMENT_IMPORT_ROWS} pagamentos.`, too_many_rows: `A planilha passa de ${PAYMENT_IMPORT_ROWS} pagamentos. Divida o arquivo.`,
  incomplete_column_mapping: 'Relacione a data do pagamento.'
});
/** Por que a linha pede conferência antes de entrar. */
export const PAYMENT_REVIEW = Object.freeze({
  repeated_in_file: 'Igual a outra linha desta planilha. Marque só se foram dois pagamentos.',
  same_day: 'Já há um pagamento desta operação no mesmo dia, com valores diferentes. Marque só se este é outro.',
  same_values: 'Já há um pagamento com os mesmos valores em outro dia ou competência. Marque só se este é outro.',
  rejected: 'Igual a um lançamento recusado na conferência. Marque só se a recusa foi resolvida.',
  reversed: 'Igual a um lançamento estornado. Marque só se o pagamento vale de novo.'
});
