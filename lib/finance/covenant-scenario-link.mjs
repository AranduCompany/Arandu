// Da cláusula registrada ao cenário combinado (ARA-51). O endereço leva só a cláusula e a empresa; o EBITDA e o denominador que a
// pessoa digitou ficam na aba do navegador, nunca no endereço.
import { OPERATORS } from './covenants.mjs';
import { ebitdaRatio } from './covenant-room.mjs';
import { clauseReading } from './covenant-scenario-factors.mjs';

// O painel do Twin devolve o operador como símbolo; o registro, como código.
const CODE = Object.freeze(Object.fromEntries(Object.entries(OPERATORS).map(([code, symbol]) => [symbol, code])));

// Parte da dívida que o cadastro da operação não identifica: dizer que ela entra na conta seria palpite.
const PART = /subordinad|s[eê]nior|mezanino|garantid|quirograf|partes relacionadas|m[uú]tuo|deb[eê]ntur|longo prazo|curto prazo/i;
const factsOf = (clause) => ({ metric: clause.metric, operator: CODE[clause.operator] ?? clause.operator, threshold: clause.threshold, unit: clause.unit });
const read = (clause) => clauseReading(factsOf(clause), clause.title);
/** Só covenant financeiro por EBITDA, com fórmula que o texto diz, tem o que simular. */
export const canSimulateClause = (clause) => Boolean(clause?.obligation_id) && clause.kind === 'financial_covenant' && read(clause) !== null;

/**
 * Que dívida entra na conta da cláusula, em qualquer contrato: a de quem ela vale. Cláusula sem empresa vale para o grupo; a da empresa,
 * para ela e as unidades dela; a da unidade, só para ela. A que mede só a dívida em dólar ou em moeda estrangeira diz isso. Nulo quando
 * o texto não diz que o índice mede dívida ou juros, ou mede só uma parte que o cadastro não separa.
 * @param {Map<string,string[]>} children unidades por empresa
 * @returns {{counts:'debt'|'interest', currency:'USD'|'foreign'|null, entities:string[]|null}|null} `entities` nulo: o grupo inteiro
 */
export function covenantReach(clause, children = new Map()) {
  const reading = read(clause);
  if (!reading) return null;
  // A medida pode dizer só "Dívida / EBITDA" e o título, "Dívida em dólar / EBITDA": vale o mais restrito dos dois.
  const name = [{ metric: clause.metric }, { title: clause.title }].map((text) => ebitdaRatio(text)?.other ?? '').join(' '), home = clause.legal_entity_id ? String(clause.legal_entity_id).toLowerCase() : null;
  if (PART.test(name)) return null;
  return { counts: reading.kind, currency: /d[oó]lar|US\$|\bUSD\b/i.test(name) ? 'USD' : /estrangeira|extern[ao]/i.test(name) ? 'foreign' : null, entities: home ? [home, ...(children.get(home) ?? [])] : null };
}

export const clauseScenarioHref = ({ obligation_id: id, legal_entity_id: entity = null }) =>
  `/finance/economic-impact.html?${new URLSearchParams({ ...(entity ? { entidade: entity } : {}), cenario: 'combined', clausula: id })}`;
