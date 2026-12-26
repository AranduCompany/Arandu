// Para onde ir a partir de um cenário combinado (ARA-51). Função pura, sem recálculo: lê o quadro que os motores já devolveram.
//
//   * cada item repete um fato do quadro e oferece telas que já existem para tratá-lo;
//   * não há ordem de preferência, operação indicada, instituição ou decisão sugerida;
//   * conta parcial não vira conclusão: o caminho é completar o registro que falta.
import { brl } from './economic-impact-copy.mjs';

const list = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} e ${names.at(-1)}` : names[0]);
const quoted = (labels) => list(labels.map((label) => `“${label}”`));

/** Maior alta de uma linha do quadro, e em qual cenário. Queda e ausência de valor não contam. */
function highest(row, scenarios) {
  let top = null;
  (row?.cells ?? []).forEach((cell, index) => {
    if (cell.kind !== 'delta' || cell.value === null || !(Number(cell.value) > 0)) return;
    if (!top || Number(cell.value) > Number(top.value)) top = { value: cell.value, label: scenarios[index] };
  });
  return top;
}

/**
 * @param {{summary:{scenarios:string[], rows:object[]}, alternatives?:object[], entity:string, clauseHref?:string|null}} input
 *   `alternatives`: hipóteses do pedido, por nome; `clauseHref`: página da cláusula escolhida.
 * @returns {{id:string, text:string, actions:({label:string, href:string}|{label:string, tab:string, shock_pp?:string, indexer?:string})[]}[]}
 */
export function scenarioNextSteps({ summary, alternatives = [], entity, clauseHref = null }) {
  const { scenarios, rows } = summary;
  const at = (id) => rows.find((row) => row.id === id);
  const page = (path) => `/finance/${path}?entidade=${encodeURIComponent(entity)}`;
  // Cada passo abre a aba em uma operação do índice de que ele fala.
  const structure = (label, indexer) => ({ label, tab: 'alternativas', indexer });
  const steps = [];

  const covenant = at('covenant_all') ?? at('covenant');
  if (covenant) {
    const inside = (status) => covenant.cells.flatMap((cell, index) => (index && cell.status === status ? [scenarios[index]] : []));
    const beyond = inside('beyond'), partial = inside('partial');
    const clause = clauseHref ? [{ label: 'Abrir a cláusula', href: clauseHref }] : [];
    if (covenant.cells[0].status === 'beyond') steps.push({ id: 'covenant', text: `${covenant.title} já está além do limite com os valores que você declarou.`, actions: clause });
    else if (beyond.length) steps.push({ id: 'covenant', text: `${covenant.title} passa do limite em ${quoted(beyond)}.`, actions: clause });
    if (partial.length && covenant.partial) {
      steps.push({ id: 'coverage', text: `A situação de ${covenant.title} em ${quoted(partial)} depende de ${covenant.partial === 1 ? 'uma operação que ficou' : `${covenant.partial} operações que ficaram`} fora da conta.`,
        actions: [{ label: 'Ver o que falta registrar', href: covenant.companies ? '/finance/data-quality.html?entidade=grupo' : page('data-quality.html') }] });
    }
  }
  const cdi = highest(at('service_cdi'), scenarios);
  if (cdi) {
    const shock = alternatives.find((row) => row.label === cdi.label)?.shock_pp ?? null;
    steps.push({ id: 'cdi', text: `As parcelas dos contratos em CDI somam ${brl(cdi.value)} a mais em ${quoted([cdi.label])}, até o vencimento.`,
      actions: [structure('Estudar amortização, prazo ou taxa', 'cdi'), { label: 'Ver mês a mês no caixa', tab: 'liquidez', ...(shock ? { shock_pp: shock } : {}) }] });
  }
  const dollar = highest(at('fx_principal'), scenarios);
  if (dollar) {
    steps.push({ id: 'fx', text: `O principal em dólar dos próximos 12 meses custa ${brl(dollar.value)} a mais em ${quoted([dollar.label])}.`,
      actions: [{ label: 'Ver quando vence', href: page('calendar.html') }] });
  }
  const ipca = highest(at('service_ipca'), scenarios);
  if (ipca) {
    steps.push({ id: 'ipca', text: `As parcelas dos contratos em IPCA somam ${brl(ipca.value)} a mais em ${quoted([ipca.label])}, até o vencimento.`,
      actions: [structure('Estudar a estrutura dos contratos em IPCA', 'ipca'), { label: 'Ver quando vence', href: page('calendar.html') }] });
  }
  return steps;
}
