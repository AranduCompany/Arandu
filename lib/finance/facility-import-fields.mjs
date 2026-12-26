// Campos e textos da importação de operações, compartilhados por tela e servidor (sem dependência de Node).
export const fold = (value) => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

// [campo, rótulo, dica, nomes de coluna reconhecidos (exatos, sem acento e caixa)]
export const FACILITY_IMPORT_FIELDS = Object.freeze([
  ['contract_number', 'Número do contrato', 'Com a instituição, evita duplicar ao importar de novo.', ['contrato', 'numero do contrato', 'n contrato', 'nº contrato', 'n do contrato', 'codigo', 'id']],
  ['name', 'Nome da operação', null, ['operacao', 'nome', 'nome da operacao', 'descricao']],
  ['provider', 'Instituição', null, ['instituicao', 'banco', 'credor', 'provedor']],
  ['entity', 'Empresa devedora', 'Razão social, nome curto ou CNPJ, como está no cadastro.', ['empresa', 'entidade', 'devedor', 'devedora', 'empresa devedora', 'razao social', 'cnpj']],
  ['kind', 'Tipo', null, ['tipo', 'modalidade', 'produto']],
  ['currency', 'Moeda', null, ['moeda']],
  ['approved_limit', 'Limite aprovado', 'Informe limite ou principal.', ['limite', 'limite aprovado']],
  ['principal_amount', 'Principal contratado', null, ['principal', 'valor contratado', 'principal contratado', 'valor do contrato']],
  ['indexer', 'Indexador', 'CDI, IPCA, Selic, prefixado, TR, TJLP, SOFR. A taxa anual pode vir junto: CDI + 2,5% a.a.', ['indexador', 'indice']],
  ['spread_pct_year', 'Spread (% a.a.)', null, ['spread', 'spread % a.a.', 'spread (% a.a.)', 'spread aa']],
  ['rate_pct_year', 'Taxa fixa (% a.a.)', null, ['taxa', 'taxa % a.a.', 'taxa (% a.a.)', 'taxa fixa', 'taxa fixa (% a.a.)', 'taxa aa']],
  ['amortization', 'Amortização', 'SAC, Price, bullet ou customizada.', ['amortizacao', 'sistema', 'sistema de amortizacao']],
  ['starts_on', 'Início', null, ['inicio', 'data de inicio', 'contratacao', 'data de contratacao']],
  ['maturity_on', 'Vencimento final', null, ['vencimento', 'vencimento final', 'data de vencimento']],
  ['outstanding_amount', 'Saldo devedor', null, ['saldo', 'saldo devedor']],
  ['used_limit_amount', 'Limite usado', null, ['limite usado', 'uso do limite', 'utilizado']],
  ['balance_as_of', 'Data do saldo', 'Obrigatória quando há saldo ou uso do limite.', ['data do saldo', 'data saldo', 'data base', 'data-base', 'data de referencia']]
]);
export const REQUIRED_FACILITY_FIELDS = Object.freeze(['contract_number', 'name', 'provider']);

/** O que a pessoa pode fazer com a linha que difere do registro. */
export const FACILITY_IMPORT_CHOICES = Object.freeze({ balance: 'Só registrar o saldo novo', update: 'Atualizar o registro com a planilha' });
/** Por que a linha que difere não pode atualizar o registro. */
export const FACILITY_IMPORT_LOCKS = Object.freeze({
  currency: 'A moeda é outra: nada desta linha entra. Confira se é a mesma operação.', entity: 'A empresa é outra: nada desta linha entra. Confira se é a mesma operação.',
  indexer: 'O indexador é outro, mas a planilha não traz o spread nem a taxa. Inclua a coluna para atualizar.',
  contract: 'As condições vêm do contrato vinculado: corrija por lá.', inactive: 'A operação não está ativa: reabra o registro antes de mudar as condições.'
});

export const ROW_PROBLEMS = Object.freeze({
  unexpected_columns: 'A linha tem mais colunas que o cabeçalho: confira o separador e use aspas no valor que contém esse caractere', required: 'Valor ausente', invalid_number: 'Número em formato diferente do escolhido', ambiguous_number: 'Número ambíguo: pode ser milhar ou decimal. Formate a célula como número com duas casas',
  negative_number: 'Valor negativo não é aceito', too_many_decimals: 'Mais casas decimais do que o registro guarda', rate_out_of_range: 'Taxa acima de 100% ao ano: confira o formato das taxas',
  invalid_date: 'Data inválida: use DD/MM/AAAA', date_system_1904: 'A planilha usa o calendário de 1904: grave as datas como texto DD/MM/AAAA', invalid_text: 'Texto inválido ou longo demais',
  invalid_contract_number: 'Número de contrato com caracteres não aceitos', unknown_kind: 'Tipo não reconhecido', unknown_indexer: 'Indexador não reconhecido: use o índice, sozinho ou com a taxa anual, como "CDI + 2,5% a.a."',
  indexer_percentage: 'O percentual do índice fica nos termos do contrato: deixe só o índice aqui e registre o percentual no contrato depois', indexer_rate_differs: 'A taxa escrita junto do indexador é diferente da coluna de taxa ou spread',
  formula_cell: 'A célula tem fórmula: cole o valor no lugar dela', dash_value: 'Um traço pode ser zero ou falta de dado: escreva 0 ou deixe a célula vazia',
  unknown_amortization: 'Amortização não reconhecida', invalid_currency: 'Moeda não reconhecida', limit_or_principal: 'Informe o limite aprovado ou o principal contratado',
  balance_date_required: 'Há saldo sem a data a que ele se refere', future_balance: 'A data do saldo está no futuro', maturity_before_start: 'O vencimento é anterior ao início',
  used_above_limit: 'O uso passa do limite aprovado', unknown_entity: 'Empresa não encontrada no seu cadastro', ambiguous_entity: 'Mais de uma empresa com este nome', repeated_contract: 'Contrato repetido na planilha'
});
export const FILE_PROBLEMS = Object.freeze({
  invalid_file_size: 'O arquivo está vazio ou passa de 64 KiB. Divida a planilha.', invalid_utf8: 'Não foi possível ler os caracteres do CSV. Salve a planilha como XLSX ou "CSV UTF-8" e tente de novo.',
  invalid_row_count: 'A planilha precisa ter o cabeçalho e de 1 a 100 operações.', too_many_rows: 'A planilha passa de 100 operações. Divida o arquivo.', too_many_columns: 'A planilha passa de 40 colunas.',
  ambiguous_columns: 'O cabeçalho tem coluna sem nome com dados, nomes repetidos, ou o separador do CSV está errado.', formula_not_supported: 'O cabeçalho tem fórmulas. Cole os valores e tente de novo.',
  incomplete_column_mapping: 'Relacione número do contrato, nome da operação e instituição.', invalid_column_mapping: 'Uma coluna foi usada em mais de um campo ou não existe no arquivo.'
});

/** O que foi tratado na forma do arquivo antes de ler as linhas. Frases para a etapa de colunas; vazio quando nada mudou. */
export function readingNotes(reading, chosen = null) {
  if (!reading) return [];
  const above = reading.skipped;
  return [
    above ? `O cabeçalho está na linha ${reading.header_line}. ${above === 1 ? 'A linha com texto acima dele ficou de fora.' : `As ${above} linhas com texto acima dele ficaram de fora.`}` : null,
    reading.delimiter && chosen && reading.delimiter !== chosen ? `O separador deste arquivo é ${reading.delimiter === ',' ? 'a vírgula' : 'o ponto e vírgula'}.` : null,
    reading.encoding === 'windows-1252' ? 'O arquivo usa a codificação antiga do Excel. Confira os acentos na prévia.' : null,
    reading.sheets > 1 ? `O arquivo tem ${reading.sheets} abas e só uma é lida. Se as colunas não forem as esperadas, salve a aba certa em outro arquivo.` : null
  ].filter(Boolean);
}
