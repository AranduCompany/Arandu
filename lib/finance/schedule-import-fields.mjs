// Campos e textos da importação de cronogramas, compartilhados por tela e servidor (sem dependência de Node).
import { FILE_PROBLEMS, ROW_PROBLEMS } from './facility-import-fields.mjs';

export const SCHEDULE_IMPORT_ROWS = 600;
// [campo, rótulo, dica, nomes de coluna reconhecidos (exatos, sem acento e caixa)]
// "Valor da parcela" não é sugerido como principal: costuma trazer juros, e o cronograma guarda só a amortização.
export const SCHEDULE_IMPORT_FIELDS = Object.freeze([
  ['contract_number', 'Número do contrato', 'Ou o nome da operação, como está no cadastro.', ['contrato', 'numero do contrato', 'n contrato', 'nº contrato', 'n do contrato', 'operacao', 'nome da operacao', 'codigo']],
  ['provider', 'Instituição', 'Só é necessária se o mesmo contrato existir em mais de uma.', ['instituicao', 'banco', 'credor']],
  ['due_on', 'Vencimento da parcela', null, ['vencimento', 'vencimento da parcela', 'data', 'data de vencimento', 'data da parcela']],
  ['principal_amount', 'Principal da parcela', 'Só a amortização, sem juros nem correção.', ['principal', 'principal da parcela', 'amortizacao', 'amortizacao do principal', 'valor do principal']]
]);
export const REQUIRED_SCHEDULE_FIELDS = Object.freeze(['due_on', 'principal_amount']);

export const SCHEDULE_ROW_PROBLEMS = Object.freeze({
  unexpected_columns: ROW_PROBLEMS.unexpected_columns, required: ROW_PROBLEMS.required, invalid_number: ROW_PROBLEMS.invalid_number, ambiguous_number: ROW_PROBLEMS.ambiguous_number,
  negative_number: ROW_PROBLEMS.negative_number, too_many_decimals: ROW_PROBLEMS.too_many_decimals, invalid_date: ROW_PROBLEMS.invalid_date, date_system_1904: ROW_PROBLEMS.date_system_1904,
  invalid_text: ROW_PROBLEMS.invalid_text, dash_value: ROW_PROBLEMS.dash_value, formula_cell: ROW_PROBLEMS.formula_cell, contract_required: 'Falta o contrato: relacione a coluna ou escolha uma operação para a planilha toda',
  repeated_due_date: 'Data repetida na mesma operação: some as parcelas do dia antes de importar', facility_inactive: 'A operação não está ativa no cadastro'
});
export const SCHEDULE_FILE_PROBLEMS = Object.freeze({
  ...FILE_PROBLEMS, invalid_row_count: `A planilha precisa ter o cabeçalho e de 1 a ${SCHEDULE_IMPORT_ROWS} parcelas.`, too_many_rows: `A planilha passa de ${SCHEDULE_IMPORT_ROWS} parcelas. Divida o arquivo por operação.`,
  incomplete_column_mapping: 'Relacione o vencimento e o principal da parcela.'
});
/** Por que o cronograma, mesmo gravado, ainda não entra no calendário (razões de declaredDebtSchedule). */
export const SCHEDULE_COVERAGE = Object.freeze({
  balance_missing_or_invalid: 'Sem saldo registrado: o calendário só usa o cronograma quando houver saldo.',
  balance_date_missing: 'O saldo registrado não tem data.', balance_date_in_future: 'O saldo registrado tem data futura.',
  payment_on_balance_date_unknown: 'Há parcela na mesma data do saldo: registre um saldo de outro dia para saber se ela já foi paga.',
  payments_since_balance_unknown: 'Há parcelas vencidas depois do último saldo: registre um saldo mais recente.',
  future_schedule_missing: 'Nenhuma parcela futura.', principal_missing_or_invalid: 'Há parcela sem principal válido.',
  principal_exceeds_balance: 'As parcelas futuras somam mais que o saldo registrado: o calendário não usa o cronograma até um dos dois ser corrigido.'
});
