// Registro de uma cláusula (ARA-34): o que a tela pergunta em cada tipo e o que falta antes de gravar. Pura; roda também no navegador.
//
//   * nada do contrato é presumido: a medida conhecida só escreve a fórmula e diz que ela se lê em vezes; limite e sentido são da pessoa;
//   * o fim do período de uma obrigação que se repete não é termo do contrato: o banco exige a véspera do período seguinte;
//   * as recusas são as do banco (fin_open_obligation), ditas antes de enviar.
import { clauseReading } from './covenant-scenario-factors.mjs';
import { brDay } from './format.mjs';

export const LIMIT_WORDS = Object.freeze({ le: 'No máximo (≤)', lt: 'Menor que (<)', ge: 'No mínimo (≥)', gt: 'Maior que (>)', eq: 'Igual a (=)' });
export const UNITS = Object.freeze({ ratio: 'Vezes (x)', percent: 'Percentual (%)', amount: 'Valor em dinheiro', count: 'Quantidade' });
export const FREQUENCIES = Object.freeze({ once: 'Uma vez', monthly: 'Todo mês', quarterly: 'De três em três meses', annually: 'Uma vez por ano' });
const STEP = { monthly: 1, quarterly: 3, annually: 12 };

/** O que cada tipo acompanha, para a escolha não depender do nome técnico. */
export const KIND_NOTES = Object.freeze({
  financial_covenant: 'Um número com limite, medido a cada período.',
  reporting_covenant: 'Relatório ou demonstração que a empresa envia à instituição.',
  information_obligation: 'Algo que a empresa precisa avisar à instituição.',
  contractual_deadline: 'Uma data que o contrato fixa.',
  operational_obligation: 'Algo que a empresa precisa fazer ou manter, como um seguro.',
  document_delivery: 'Um documento que a empresa precisa entregar.'
});

/** Medidas que os cenários sabem ler. As outras são registradas com as palavras do contrato. */
export const OTHER_MEASURE = 'other';
export const MEASURES = Object.freeze({
  net_debt: 'Dívida líquida / EBITDA', gross_debt: 'Dívida bruta / EBITDA', interest: 'EBITDA / Despesas financeiras', [OTHER_MEASURE]: 'Outra medida'
});
const METRIC_KEYS = ['metric', 'operator', 'threshold', 'unit', 'currency'];

/** Em dinheiro ou quantidade, "1.500" são mil e quinhentos; em vezes ou percentual, o ponto é decimal. */
export const GROUPED_UNITS = Object.freeze(['amount', 'count']);

/** Campos que a tela mostra para as escolhas já feitas. */
export function shownFields({ kind, measure, unit, frequency }) {
  const metric = kind === 'financial_covenant', other = metric && measure === OTHER_MEASURE;
  return { measure: metric, metric: other, unit: other, currency: other && unit === 'amount', operator: metric && Boolean(measure), threshold: metric && Boolean(measure), first_period_end: !STEP[frequency] };
}

const validDay = (day) => { const d = /^\d{4}-\d{2}-\d{2}$/.test(day ?? '') ? new Date(`${day}T00:00:00Z`) : null; return Boolean(d) && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day; };
/** Fim do período de uma obrigação que se repete: a véspera do início seguinte, com o mês curto no último dia dele, como no banco. */
export function periodEnd(start, frequency) {
  if (!STEP[frequency] || !validDay(start)) return null;
  const [y, m, d] = start.split('-').map(Number), month = m - 1 + STEP[frequency];
  const last = new Date(Date.UTC(y, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, month, Math.min(d, last) - 1)).toISOString().slice(0, 10);
}

/** O corpo que a API recebe, sem os campos que a tela não mostrou. */
export function obligationInput(values) {
  const { measure, ...input } = values;
  const shown = shownFields(values);
  if (!shown.measure) for (const key of METRIC_KEYS) delete input[key];
  else if (measure && measure !== OTHER_MEASURE) { input.metric = MEASURES[measure]; input.unit = 'ratio'; }
  if (!shown.currency) delete input.currency;
  const end = periodEnd(values.first_period_start, values.frequency);
  if (end) input.first_period_end = end;
  return input;
}

const LENGTHS = [['title', 'título'], ['metric', 'medida'], ['source_clause', 'texto da cláusula'], ['source_reference', 'lugar no contrato']];
/** O que o banco recusaria, dito com o campo a corrigir. Nulo quando pode seguir. @param {string} today */
export function obligationProblem(input, today) {
  for (const [key, name] of LENGTHS) {
    if (input[key] === undefined && key === 'metric') continue;
    const text = String(input[key] ?? '').trim();
    if (text.length < 3) return { key, text: `Escreva ${name === 'medida' ? 'a' : 'o'} ${name} com pelo menos três letras.` };
    if (/[<>]/.test(text)) return { key, text: 'Troque os sinais de maior e menor por palavras, como "no máximo". O texto não aceita < nem >.' };
  }
  if (input.kind === 'financial_covenant') {
    if (!input.operator) return { key: 'operator', text: 'Diga se o contrato pede no máximo ou no mínimo.' };
    if (typeof input.threshold !== 'number' || !Number.isFinite(input.threshold)) return { key: 'threshold', text: 'Informe o limite, como 3,5.' };
    if (!input.unit) return { key: 'unit', text: 'Escolha a unidade da medida.' };
    if (input.unit === 'amount' && !input.currency) return { key: 'currency', text: 'Escolha a moeda do limite.' };
  }
  const { first_period_start: start, first_period_end: end, first_due_on: due } = input;
  if (!validDay(start)) return { key: 'first_period_start', text: 'Informe o início do primeiro período.' };
  const oldest = `${Number(today.slice(0, 4)) - 5}${today.slice(4)}`;
  if (start < oldest) return { key: 'first_period_start', text: 'O primeiro período pode começar há no máximo cinco anos.' };
  if (!validDay(end) || end < start) return { key: 'first_period_end', text: 'O fim do período não pode ser antes do início.' };
  if (!validDay(due) || due < end) return { key: 'first_due_on', text: `O prazo de entrega não pode ser antes do fim do período, em ${brDay(end)}.` };
  return null;
}

/** O que o Arandu faz com esta cláusula depois de registrada. Nulo enquanto falta escolher. */
export function clauseUse(input) {
  if (input.kind !== 'financial_covenant' || !input.metric || !input.operator || !(typeof input.threshold === 'number')) return null;
  if (clauseReading(input, input.title)) return 'Os cenários sabem ler esta cláusula: cada choque mostra quanto falta para o limite.';
  return 'Esta medida é acompanhada com os valores que a empresa informar. Os cenários não a calculam.';
}
