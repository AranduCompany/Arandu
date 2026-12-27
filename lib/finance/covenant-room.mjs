// Quanto falta para o limite de um covenant de EBITDA (ARA-51), com valores DECLARADOS pela pessoa.
//
// O índice, a situação e o EBITDA de equilíbrio são os do motor de sensibilidade (covenant-ebitda-sensitivity-v1). Aqui só se
// acrescenta o outro lado da conta: até onde vai a dívida, ou a despesa, que mantém o índice no limite com o mesmo EBITDA.
//   * centavos em BigInt; o valor do outro lado é arredondado para baixo, para nunca passar do limite;
//   * a fórmula vem do texto da cláusula ("Dívida líquida / EBITDA"); texto que não é uma razão simples de EBITDA é recusado;
//   * nada é gravado e nada aqui conclui conformidade.
import { covenantEbitdaSensitivity, thresholdUnits } from './covenant-ebitda-sensitivity.mjs';

export const COVENANT_ROOM_METHODOLOGY = 'covenant-room-v1';
const SOURCE = 'Valor informado pela pessoa nesta simulação';
const cents = (t) => { const neg = t.startsWith('-'); const [w, f] = (neg ? t.slice(1) : t).split('.'); const v = BigInt(w) * 100n + BigInt(f); return neg ? -v : v; };
const money = (v) => { const a = v < 0n ? -v : v; return `${v < 0n ? '-' : ''}${a / 100n}.${String(a % 100n).padStart(2, '0')}`; };

/** A razão escrita na cláusula: que lado é o EBITDA e o nome do outro. Soma ou subtração dentro da fórmula não é lida. */
export function ebitdaRatio({ metric, title } = {}) {
  for (const text of [metric, title]) {
    const m = /([^()/÷]+)[/÷]([^()/÷]+)/.exec(String(text ?? ''));
    if (!m) continue;
    const [top, bottom] = [m[1].trim(), m[2].trim()];
    if ([top, bottom].some((side) => !side || /[+−]|\s-\s/.test(side))) continue;
    const isEbitda = (side) => /^ebitda\b/i.test(side);
    if (isEbitda(bottom) && !isEbitda(top)) return { form: 'denominator_over_ebitda', other: top };
    if (isEbitda(top) && !isEbitda(bottom)) return { form: 'ebitda_over_denominator', other: bottom };
  }
  return null;
}
export const hasRoom = (facts, title) => facts?.unit === 'ratio' && ['le', 'lt', 'ge', 'gt'].includes(facts.operator) && Boolean(ebitdaRatio({ metric: facts.metric, title }));

const tenths = (num, den, up) => { const n = num * 1000n; return Number(up ? (n + den - 1n) / den : n / den) / 10; };
/**
 * Só com o índice medido: quanto cada lado, sozinho, teria de mudar para o índice chegar ao limite, em %. Razão não tem escala, então
 * os valores não entram. Arredonda para o lado seguro: mais do que o necessário quando falta, menos do que o disponível quando sobra.
 * @returns {{within:boolean, other:string, ebitda_pct:number, other_pct:number}|null} `within` diz o sentido: fora do limite, o EBITDA
 *   sobe ou o outro lado cai; dentro, o contrário
 */
export function indexMargin(facts, title = null) {
  if (!hasRoom(facts, title)) return null;
  const value = thresholdUnits(facts.measured_value), limit = thresholdUnits(facts.threshold);
  if (!value || !limit || value <= 0n || limit <= 0n || value === limit) return null;
  const { form, other } = ebitdaRatio({ metric: facts.metric, title });
  const within = (value < limit) === ['le', 'lt'].includes(facts.operator);
  // Dívida ÷ EBITDA cresce com a dívida; EBITDA ÷ despesa cresce com o EBITDA. O EBITDA que põe o índice no limite é uma ou outra razão.
  const [need, have] = form === 'denominator_over_ebitda' ? [value, limit] : [limit, value];
  const gap = need > have ? need - have : have - need;
  return { within, other: other.charAt(0).toLocaleLowerCase('pt-BR') + other.slice(1), ebitda_pct: tenths(gap, have, !within), other_pct: tenths(gap, need, !within) };
}

/** @param {{facts:object, title?:string, ebitda:string, other:string}} input valores em reais, texto com duas casas. */
export function covenantRoom({ facts = {}, title = null, ebitda, other } = {}) {
  if (!hasRoom(facts, title)) return { ok: false, reason: 'covenant_not_supported' };
  const ratio = ebitdaRatio({ metric: facts.metric, title });
  const result = covenantEbitdaSensitivity({ covenant: { operator: facts.operator, threshold: facts.threshold, unit: facts.unit, title }, form: ratio.form,
    ebitda_amount: ebitda, ebitda_source: SOURCE, denominator_amount: other, denominator_source: SOURCE, shocks_pct: ['0'] });
  if (!result.ok) return { ok: false, reason: result.reason };
  if (!result.base.ratio) return { ok: false, reason: result.base.status };
  const limit = thresholdUnits(facts.threshold);
  if (limit <= 0n || !result.break_even) return { ok: false, reason: 'threshold_not_supported' };
  const [E, D] = [cents(ebitda), cents(other)];
  const leverage = ratio.form === 'denominator_over_ebitda';
  // Dívida ≤ limite × EBITDA; despesa ≤ EBITDA ÷ limite.
  const top = leverage ? (limit * E) / 10000n : (E * 10000n) / limit;
  // Comparação exata, sem o arredondamento do índice em quatro casas.
  const [left, right] = leverage ? [D * 10000n, limit * E] : [E * 10000n, limit * D];
  const within = { le: left <= right, lt: left < right, ge: left >= right, gt: left > right }[facts.operator];
  return {
    ok: true, methodology: COVENANT_ROOM_METHODOLOGY, engine: result.methodology, nature: 'simulated',
    formula: ratio, operator: facts.operator, threshold: String(facts.threshold), ratio: result.base.ratio, within,
    // O índice arredondado diz o mesmo que a conta exata? Só então ele serve de medição.
    ratio_conclusive: (result.base.status === 'within_threshold') === within,
    ebitda: { declared: money(E), at_limit: result.break_even.ebitda_at_threshold, change: money(cents(result.break_even.ebitda_at_threshold) - E), change_pct: result.break_even.change_from_declared_pct },
    other: { declared: money(D), at_limit: money(top), change: money(top - D) }
  };
}
