// Composição dos canais CDI e IPCA de uma comparação de cenários (ARA-27, ARA-51). Pura: recebe o serviço por vencimento
// que cada motor já calculou, em centavos BigInt, e só subtrai a base e soma. Não calcula juros nem correção.
//
//   * o primeiro cenário é a base; toda diferença é contra ele;
//   * a soma dos canais usa só os meses presentes nos dois canais em todos os cenários (v2);
//   * cada vencimento distinto de um mês entra na soma do mês;
//   * o efeito por horizonte acumula as MESMAS diferenças mensais. Horizonte que passa do último vencimento
//     conhecido não aparece: repetiria o total como se fosse um prazo maior.
export const MULTIFACTOR_METHODOLOGY = 'multifactor-service-common-months-v2';
export const EFFECT_HORIZONS = Object.freeze([3, 6, 12, 24, 36]);

/** [{month:'AAAA-MM' ou data, cents:bigint}] → Map mês → total. */
export function serviceByMonth(entries) {
  const months = new Map();
  for (const { month, cents } of entries) {
    const key = month.slice(0, 7);
    months.set(key, (months.get(key) ?? 0n) + cents);
  }
  return months;
}

const sorted = (months) => [...months].sort();
/** Diferença mensal de cada cenário contra o primeiro, nos meses presentes em todos. */
function monthlyDeltas(scenarios) {
  const [base] = scenarios;
  const months = sorted([...base.keys()].filter((month) => scenarios.every((scenario) => scenario.has(month))));
  return { months, byScenario: scenarios.map((scenario) => new Map(months.map((month) => [month, scenario.get(month) - base.get(month)]))) };
}
const total = (deltas) => [...deltas.values()].reduce((sum, value) => sum + value, 0n);

/**
 * Soma dos dois canais na janela comum. `cdi` e `ipca`: um Map mês → centavos por cenário, na mesma ordem.
 * Devolve null quando não há mês em comum.
 */
export function commonWindow({ cdi, ipca }) {
  const [base] = cdi;
  const months = sorted([...base.keys()].filter((month) => cdi.every((s) => s.has(month)) && ipca.every((s) => s.has(month))));
  if (!months.length) return null;
  const inWindow = (scenario) => new Map(months.map((month) => [month, scenario.get(month)]));
  const cdiDeltas = monthlyDeltas(cdi.map(inWindow)).byScenario, ipcaDeltas = monthlyDeltas(ipca.map(inWindow)).byScenario;
  return {
    months,
    byScenario: cdiDeltas.map((deltas, index) => ({
      cdi: total(deltas), ipca: total(ipcaDeltas[index]),
      monthly: new Map(months.map((month) => [month, deltas.get(month) + ipcaDeltas[index].get(month)]))
    }))
  };
}

const monthNumber = (month) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
const monthText = (n) => `${String(Math.floor(n / 12)).padStart(4, '0')}-${String((n % 12) + 1).padStart(2, '0')}`;

/**
 * Efeito acumulado por horizonte. `scenarios`: um Map mês → diferença (centavos) por cenário, já contra a base.
 * @returns {{horizon_months:number|null, through:string, deltas:bigint[]}[]} a última linha (null) é o período inteiro conhecido.
 */
export function effectByHorizon({ asOf, scenarios, horizons = EFFECT_HORIZONS }) {
  const months = sorted(scenarios[0]?.keys() ?? []);
  if (!months.length) return [];
  const last = months.at(-1), start = monthNumber(asOf);
  const upTo = (through) => scenarios.map((scenario) => months.filter((month) => month <= through).reduce((sum, month) => sum + scenario.get(month), 0n));
  return [
    ...horizons.map((h) => ({ horizon_months: h, through: monthText(start + h) }))
      .filter((row) => row.through >= months[0] && row.through < last).map((row) => ({ ...row, deltas: upTo(row.through) })),
    { horizon_months: null, through: last, deltas: upTo(last) }
  ];
}

/** Efeito por horizonte de um canal sozinho: `scenarios` traz o serviço por mês; a diferença é contra o primeiro. */
export const channelByHorizon = ({ asOf, scenarios, horizons }) => effectByHorizon({ asOf, scenarios: monthlyDeltas(scenarios).byScenario, horizons });
