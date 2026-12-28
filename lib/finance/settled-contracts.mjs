// Contrato de crédito vigente cuja dívida já saiu da carteira (ARA-51, ARA-34).
//
// Quitar a operação não encerra o contrato: ele seguia pedindo renovação, nova concorrência ou "registre a operação", e cada um desses
// passos levaria a pessoa ao lugar errado. A regra é só de registro: há operação encerrada e nenhuma outra ativa ou prevista no mesmo
// contrato. Operação cancelada não conta como dívida quitada. Quem encerra o contrato é a pessoa.
const LIVE = new Set(['active', 'renewing']), OPEN = new Set(['active', 'prospective']);
const NAMES = new Intl.ListFormat('pt-BR', { type: 'conjunction' });

/** @returns {Map<string, {facility_id:string, operation:string}[]>} contrato → as operações encerradas dele */
export function settledContracts(facilities) {
  const open = new Set(facilities.filter((row) => row.contract_id && OPEN.has(row.status)).map((row) => row.contract_id)), out = new Map();
  for (const row of facilities) if (row.contract_id && row.status === 'matured' && !open.has(row.contract_id)) out.set(row.contract_id, [...(out.get(row.contract_id) ?? []), { facility_id: row.id, operation: row.name }]);
  return out;
}

/** O contrato com `debt_closed` preenchido pelo servidor. Leitura que falhou vem sem o campo, e nada é afirmado. */
export const withDebtClosed = (contract, settled) => (settled && mayBeSettled(contract) ? { ...contract, debt_closed: settled.get(contract.id) ?? null } : contract);
export const mayBeSettled = (contract) => contract.product === 'credit' && LIVE.has(contract.status);
/** Os contratos vigentes que nasceram da solicitação criada a partir deste, preenchidos pelo servidor; a regra está em `contract-successor.mjs`. */
export const withReplacedBy = (contract, successors) => (successors && LIVE.has(contract.status) ? { ...contract, replaced_by: successors.get(contract.id) ?? null } : contract);
/** Alguma dessas leituras falhou (`endings_unread`, do servidor): sem este aviso, um contrato já resolvido voltaria a pedir renovação calado. */
export const endingsUnread = (contracts) => (contracts ?? []).some((row) => row?.endings_unread && LIVE.has(row.status))
  ? 'Não foi possível conferir agora quais contratos já foram quitados ou têm um novo já assinado: algum pode aparecer pedindo renovação sem precisar.' : null;
/** O mesmo, dito de um contrato só. */
export const ENDING_UNREAD = 'Não foi possível conferir agora se este contrato já foi quitado ou tem um novo já assinado.';
/** Com a dívida já encerrada, a pergunta é outra: falta encerrar o contrato. */
export const replacedBy = (contract) => (LIVE.has(contract?.status) && !debtClosed(contract) && contract.replaced_by?.length ? contract.replaced_by : null);
export const debtClosed = (contract) => LIVE.has(contract?.status) && Boolean(contract.debt_closed?.length);
/** Por que a renovação deste contrato já não é a pergunta, em poucas palavras; `null` quando ainda é. */
export const renewalOver = (contract) => (debtClosed(contract) ? 'Dívida já encerrada na carteira' : replacedBy(contract) ? `Novo contrato já assinado com ${contract.replaced_by[0].provider_name || 'outra instituição'}` : null);

export const CLOSE_CONTRACT = 'Encerrar contrato';
export const debtClosedText = (operations) => `A dívida deste contrato já foi encerrada na carteira (${NAMES.format(operations.slice(0, 3).map((row) => row.operation))}${operations.length > 3 ? ` e mais ${operations.length - 3}` : ''}), e ele continua entre os vigentes.`;
