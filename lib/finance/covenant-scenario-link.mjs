// Da cláusula registrada ao cenário combinado (ARA-51). O endereço leva só a cláusula e a empresa; o EBITDA e o denominador que a
// pessoa digitou ficam na aba do navegador, nunca no endereço.
import { OPERATORS } from './covenants.mjs';
import { clauseReading } from './covenant-scenario-factors.mjs';

// O painel do Twin devolve o operador como símbolo; o registro, como código.
const CODE = Object.freeze(Object.fromEntries(Object.entries(OPERATORS).map(([code, symbol]) => [symbol, code])));

/** Só covenant financeiro por EBITDA, com fórmula que o texto diz, tem o que simular. */
export const canSimulateClause = (clause) => Boolean(clause?.obligation_id) && clause.kind === 'financial_covenant'
  && clauseReading({ metric: clause.metric, operator: CODE[clause.operator] ?? clause.operator, threshold: clause.threshold, unit: clause.unit }, clause.title) !== null;

export const clauseScenarioHref = ({ obligation_id: id, legal_entity_id: entity = null }) =>
  `/finance/economic-impact.html?${new URLSearchParams({ ...(entity ? { entidade: entity } : {}), cenario: 'combined', clausula: id })}`;
