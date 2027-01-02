// Campos e textos da importação de operações, compartilhados por tela e servidor (sem dependência de Node).
export const fold = (value) => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const DATED = /[ -]*(?:em )?(\d{2})\/(\d{2})\/(\d{4})$/;
/** Nome de coluna como ele é comparado: "Saldo devedor (R$):" e "Saldo em 31/12/2026" são "saldo devedor" e "saldo". Milhar e outra moeda não saem. */
export const columnKey = (name) => fold(name).replace(/[:*.]+$/, '').replace(/ ?\(?(?:em )?r\$\)?$/, '').replace(DATED, '').trim();
/** Dia escrito no nome da coluna de saldo; nulo quando não há. */
export const dayInColumn = (name) => { const [, day, month, year] = DATED.exec(fold(name)) ?? []; return day ? `${year}-${month}-${day}` : null; };

// [campo, rótulo, dica, nomes de coluna reconhecidos (exatos, sem acento e caixa)]
export const FACILITY_IMPORT_FIELDS = Object.freeze([
  ['contract_number', 'Número do contrato', 'Com a instituição, evita duplicar ao importar de novo. Sem essa coluna, use a mesma do nome.', ['contrato', 'numero do contrato', 'n contrato', 'nº contrato', 'n do contrato', 'nº do contrato', 'numero da operacao', 'n da operacao', 'nº da operacao', 'cedula', 'ccb', 'codigo', 'id']],
  ['name', 'Nome da operação', null, ['operacao', 'nome', 'nome da operacao', 'descricao', 'linha', 'linha de credito']],
  ['provider', 'Instituição', null, ['instituicao', 'banco', 'credor', 'provedor', 'instituicao financeira', 'agente financeiro', 'banco/credor', 'banco / credor', 'credor/banco', 'contraparte']],
  ['entity', 'Empresa devedora', 'Razão social, nome curto ou CNPJ, como está no cadastro.', ['empresa', 'entidade', 'devedor', 'devedora', 'empresa devedora', 'razao social', 'cnpj']],
  ['kind', 'Tipo', null, ['tipo', 'modalidade', 'produto', 'tipo de operacao', 'modalidade de credito']],
  ['currency', 'Moeda', null, ['moeda']],
  ['approved_limit', 'Limite aprovado', 'Informe limite ou principal.', ['limite', 'limite aprovado']],
  ['principal_amount', 'Principal contratado', null, ['principal', 'valor contratado', 'principal contratado', 'valor do contrato', 'valor da operacao', 'valor original']],
  ['indexer', 'Indexador', 'CDI, IPCA, Selic, prefixado, TR, TJLP, SOFR. A taxa anual pode vir junto: CDI + 2,5% a.a.', ['indexador', 'indice']],
  ['spread_pct_year', 'Spread (% a.a.)', null, ['spread', 'spread % a.a.', 'spread % a.a', 'spread (% a.a.)', 'spread aa', 'spread a.a']],
  ['rate_pct_year', 'Taxa fixa (% a.a.)', null, ['taxa', 'taxa % a.a.', 'taxa % a.a', 'taxa (% a.a.)', 'taxa fixa', 'taxa fixa (% a.a.)', 'taxa aa', 'taxa a.a', 'taxa de juros', 'taxa anual', 'juros (% a.a.)', 'juros a.a']],
  ['amortization', 'Amortização', 'SAC, Price, bullet ou customizada.', ['amortizacao', 'sistema', 'sistema de amortizacao']],
  ['starts_on', 'Início', null, ['inicio', 'data de inicio', 'contratacao', 'data de contratacao', 'data da contratacao', 'emissao', 'data de emissao', 'liberacao', 'data de liberacao']],
  ['maturity_on', 'Vencimento final', null, ['vencimento', 'vencimento final', 'data de vencimento', 'vcto', 'venc', 'vcto final', 'venc final', 'termino']],
  ['next_installment_on', 'Próxima parcela', 'Com a amortização e a periodicidade, monta as parcelas de principal.', ['proxima parcela', 'data da proxima parcela', 'prox parcela', 'proximo vencimento', 'prox vencimento', 'proxima amortizacao', 'proximo pagamento', 'vencimento da proxima parcela']],
  ['installment_every', 'Periodicidade', 'Mensal, trimestral, semestral ou anual.', ['periodicidade', 'frequencia', 'periodicidade das parcelas', 'periodicidade da amortizacao']],
  ['installments_left', 'Parcelas restantes', 'Sem esta coluna, conta até o vencimento final.', ['parcelas restantes', 'parcelas a vencer', 'parcelas a pagar', 'parcelas em aberto', 'parcelas faltantes', 'numero de parcelas restantes', 'n de parcelas restantes', 'qtd de parcelas restantes', 'qtd parcelas restantes', 'quantidade de parcelas restantes']],
  ['outstanding_amount', 'Saldo devedor', null, ['saldo devedor', 'saldo', 'saldo atual', 'saldo em aberto', 'saldo devedor atual']],
  ['used_limit_amount', 'Limite usado', null, ['limite usado', 'uso do limite', 'utilizado']],
  ['balance_as_of', 'Data do saldo', 'Sem esta coluna, declare a data abaixo.', ['data do saldo', 'data saldo', 'data base', 'data-base', 'data de referencia', 'data da posicao', 'posicao em', 'data do extrato']]
]);
/** Operações por planilha, do cabeçalho ao fim. */
export const FACILITY_IMPORT_ROWS = 300;
export const REQUIRED_FACILITY_FIELDS = Object.freeze(['contract_number', 'name', 'provider']);

const OPTIONAL_FIELDS = ['indexer', 'spread_pct_year', 'rate_pct_year', 'amortization', 'starts_on', 'maturity_on', 'next_installment_on', 'installment_every', 'installments_left', 'approved_limit', 'principal_amount', 'outstanding_amount', 'used_limit_amount', 'balance_as_of'];
const UNREADABLE = ['dash_value', 'formula_cell', 'invalid_number', 'ambiguous_number', 'too_many_decimals', 'rate_out_of_range', 'monthly_rate', 'invalid_date', 'date_system_1904', 'unknown_indexer', 'indexer_percentage', 'unknown_amortization', 'unknown_period', 'invalid_count'];
/** Célula opcional que não deu para ler: a pessoa pode registrar a operação sem esse dado, que fica como falta. Contradição entre dados não entra aqui. */
export const canLeaveBlank = (error) => OPTIONAL_FIELDS.includes(error.field) && UNREADABLE.includes(error.code);

/** O que a pessoa pode fazer com a linha que difere do registro. */
export const FACILITY_IMPORT_CHOICES = Object.freeze({ balance: 'Só registrar o saldo novo', schedule: 'Manter o registro e incluir as parcelas', update: 'Atualizar o registro com a planilha' });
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
  monthly_rate: 'A taxa está ao mês, e o registro guarda a taxa ao ano: escreva a taxa anual que está no contrato',
  indexer_percentage: 'O percentual do índice fica nos termos do contrato: deixe só o índice aqui e registre o percentual no contrato depois', indexer_rate_differs: 'A taxa escrita junto do indexador é diferente da coluna de taxa ou spread',
  formula_cell: 'A célula tem fórmula: cole o valor no lugar dela', dash_value: 'Um traço pode ser zero ou falta de dado: escreva 0 ou deixe a célula vazia',
  unknown_amortization: 'Amortização não reconhecida', unknown_period: 'Periodicidade não reconhecida: use mensal, trimestral, semestral ou anual', invalid_count: 'Informe quantas parcelas faltam, de 1 a 600', invalid_currency: 'Moeda não reconhecida', limit_or_principal: 'Informe o limite aprovado ou o principal contratado',
  balance_date_required: 'Há saldo sem a data a que ele se refere', future_balance: 'A data do saldo está no futuro', maturity_before_start: 'O vencimento é anterior ao início',
  used_above_limit: 'O uso passa do limite aprovado', unknown_entity: 'Empresa não encontrada no seu cadastro', ambiguous_entity: 'Mais de uma empresa com este nome', repeated_contract: 'Contrato repetido na planilha'
});
export const FILE_PROBLEMS = Object.freeze({
  invalid_file_size: 'O arquivo está vazio ou passa de 64 KiB. Divida a planilha.', invalid_utf8: 'Não foi possível ler os caracteres do CSV. Salve a planilha como XLSX ou "CSV UTF-8" e tente de novo.',
  invalid_row_count: `A planilha precisa ter o cabeçalho e de 1 a ${FACILITY_IMPORT_ROWS} operações.`, too_many_rows: `A planilha passa de ${FACILITY_IMPORT_ROWS} operações. Divida o arquivo.`, too_many_columns: 'A planilha passa de 40 colunas.',
  ambiguous_columns: 'Não deu para achar a linha do cabeçalho. Ela precisa ter um nome em cada coluna que tem dados, sem repetir. Se o arquivo é CSV, confira também o separador.',
  scaled_amounts: 'Uma coluna de valor está em milhares ou milhões. O registro guarda o valor inteiro: ajuste os valores e o nome da coluna antes de importar.', formula_not_supported: 'O cabeçalho tem fórmulas. Cole os valores e tente de novo.',
  incomplete_column_mapping: 'Relacione número do contrato, nome da operação e instituição.', invalid_column_mapping: 'Uma coluna foi usada em mais de um campo ou não existe no arquivo.'
});

/** O que foi tratado na forma do arquivo antes de ler as linhas. Frases para a etapa de colunas; vazio quando nada mudou. */
export function readingNotes(reading, chosen = null) {
  if (!reading) return [];
  const above = reading.skipped;
  return [
    above ? `O cabeçalho está na linha ${reading.header_line}. ${above === 1 ? 'A linha com texto acima dele ficou de fora.' : `As ${above} linhas com texto acima dele ficaram de fora.`}` : null,
    reading.totals ? `${reading.totals === 1 ? 'A linha de total ficou' : `As ${reading.totals} linhas de total ficaram`} de fora.` : null,
    reading.identity === 'name' ? 'A planilha não tem coluna com o número do contrato. O nome da operação faz esse papel: é ele que evita duplicar na próxima importação.' : null,
    reading.identity === 'contract_number' ? 'A planilha não tem coluna com o nome da operação: o número do contrato será o nome.' : null,
    reading.delimiter && chosen && reading.delimiter !== chosen ? `O separador deste arquivo é ${reading.delimiter === ',' ? 'a vírgula' : 'o ponto e vírgula'}.` : null,
    reading.encoding === 'windows-1252' ? 'O arquivo usa a codificação antiga do Excel. Confira os acentos na prévia.' : null,
    reading.sheets > 1 ? `O arquivo tem ${reading.sheets} abas e só uma é lida. Se as colunas não forem as esperadas, salve a aba certa em outro arquivo.` : null
  ].filter(Boolean);
}
