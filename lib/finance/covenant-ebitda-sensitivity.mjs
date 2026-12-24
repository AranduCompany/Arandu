// Sensibilidade de covenant de índice a um choque DECLARADO no EBITDA (ARA-51).
//
// Pura e determinística (centavos em BigInt, razão com 4 casas, meia para cima). Não decide
// conformidade nem projeta o EBITDA:
//   * covenant (operador, limite) vem do registro canônico; EBITDA e denominador (serviço da dívida,
//     juros ou dívida líquida) são valores DECLARADOS com fonte, nunca estimados;
//   * o choque percentual é premissa escrita pela pessoa: nenhum caminho causal de receita para EBITDA;
//   * só o numerador/denominador do índice declarado entram; o resto da empresa não é modelado;
//   * resultado é estimativa dependente das premissas; a conformidade segue sendo revisão humana do período.
// Duas formas de índice (lista fechada):
//   ebitda_over_denominator  — cobertura:  EBITDA / denominador   (ex.: cobertura de juros)
//   denominator_over_ebitda  — alavancagem: denominador / EBITDA  (ex.: dívida líquida / EBITDA)
import { covenantComparison } from './covenants.mjs';

export const COVENANT_EBITDA_SENSITIVITY_METHODOLOGY = 'covenant-ebitda-sensitivity-v1';
export const COVENANT_EBITDA_FORMS = Object.freeze({
  ebitda_over_denominator: { label: 'EBITDA ÷ denominador declarado' },
  denominator_over_ebitda: { label: 'Denominador declarado ÷ EBITDA' }
});
const SCALE = 4n, BASE = 10n ** SCALE;
const MONEY = /^\d{1,15}\.\d{2}$/;
const SHOCK = /^-?\d{1,3}(?:\.\d{1,2})?$/;
const cents = (t) => { const [w, f] = t.split('.'); return BigInt(w) * 100n + BigInt(f); };
const money = (v) => `${v < 0n ? '-' : ''}${(v < 0n ? -v : v) / 100n}.${String((v < 0n ? -v : v) % 100n).padStart(2, '0')}`;
const fixed = (v, s = SCALE) => { const b = 10n ** s; const a = v < 0n ? -v : v; return `${v < 0n ? '-' : ''}${a / b}.${String(a % b).padStart(Number(s), '0')}`; };
const ratio = (n, d) => (n * BASE * 2n + d) / (d * 2n);
export const thresholdUnits = (t) => {
  const m = /^(-?)(\d{1,19})(?:\.(\d{1,30}))?$/.exec(String(t ?? ''));
  if (!m) return null;
  const frac = (m[3] ?? '').replace(/0+$/, '');
  if (frac.length > Number(SCALE)) return null;
  const v = BigInt(m[2] + frac.padEnd(Number(SCALE), '0'));
  return m[1] === '-' ? -v : v;
};
const text = (v) => typeof v === 'string' && v.trim().length >= 10 && v.length <= 500 && !/[<>]/.test(v);

function side(ebitda, denominator, form, covenant, thresholdScaled) {
  if (ebitda <= 0n) return { ratio: null, status: 'ebitda_not_positive', ebitda: money(ebitda) };
  if (denominator <= 0n) return { ratio: null, status: 'denominator_not_positive', ebitda: money(ebitda) };
  const units = form === 'ebitda_over_denominator' ? ratio(ebitda, denominator) : ratio(denominator, ebitda);
  const r = fixed(units);
  const within = covenantComparison(r, covenant.operator, covenant.threshold);
  return { ratio: r, ebitda: money(ebitda), status: within === null ? 'not_comparable' : within ? 'within_threshold' : 'beyond_threshold', headroom: fixed(units - thresholdScaled) };
}

/**
 * @param {{covenant:{operator:string,threshold:string,unit:string,title?:string}, form:string,
 *   ebitda_amount:string, ebitda_source:string, denominator_amount:string, denominator_source:string,
 *   shocks_pct:string[]}} input   shocks_pct: variações percentuais do EBITDA (ex.: "-20" = queda de 20%), escritas pela pessoa.
 */
export function covenantEbitdaSensitivity(input = {}) {
  const { covenant, form, ebitda_amount: e, ebitda_source: es, denominator_amount: d, denominator_source: ds, shocks_pct: shocks } = input;
  if (!COVENANT_EBITDA_FORMS[form]) return { ok: false, reason: 'form_unsupported' };
  if (!covenant || covenant.unit !== 'ratio' || !['lt', 'le', 'eq', 'ge', 'gt'].includes(covenant.operator)) return { ok: false, reason: 'covenant_not_supported' };
  const thresholdScaled = thresholdUnits(covenant.threshold);
  if (thresholdScaled === null) return { ok: false, reason: 'threshold_not_supported' };
  if (typeof e !== 'string' || !MONEY.test(e)) return { ok: false, reason: 'ebitda_not_declared' };
  if (!text(es)) return { ok: false, reason: 'ebitda_source_missing' };
  if (typeof d !== 'string' || !MONEY.test(d)) return { ok: false, reason: 'denominator_not_declared' };
  if (!text(ds)) return { ok: false, reason: 'denominator_source_missing' };
  if (!Array.isArray(shocks) || shocks.length < 1 || shocks.length > 12 || !shocks.every((s) => typeof s === 'string' && SHOCK.test(s))) return { ok: false, reason: 'shocks_not_declared' };
  const bpsOf = (s) => { const neg = s.startsWith('-'); const [w, f = ''] = (neg ? s.slice(1) : s).split('.'); const v = BigInt(w) * 100n + BigInt(f.padEnd(2, '0')); return neg ? -v : v; };
  const E = cents(e), D = cents(d);
  const base = side(E, D, form, covenant, thresholdScaled);
  const scenarios = [...new Set(shocks)].map((s) => {
    const bps = bpsOf(s);
    if (bps < -10000n) return { shock_pct: s, status: 'shock_out_of_range' };
    const shocked = (E * (10000n + bps) * 2n + 10000n) / 20000n; // meia para cima (E ≥ 0)
    const r = side(shocked, D, form, covenant, thresholdScaled);
    return { shock_pct: s, ...r, crosses_threshold: base.status === 'within_threshold' && r.status === 'beyond_threshold' };
  });
  // EBITDA de equilíbrio: valor em que o índice iguala o limite, só para limites positivos e operadores de desigualdade.
  let breakEven = null;
  if (thresholdScaled > 0n && ['ge', 'gt', 'le', 'lt'].includes(covenant.operator) && base.status !== 'ebitda_not_positive' && base.status !== 'denominator_not_positive') {
    const star = form === 'ebitda_over_denominator' ? (thresholdScaled * D * 2n + BASE) / (BASE * 2n) : (D * BASE * 2n + thresholdScaled) / (thresholdScaled * 2n);
    breakEven = { ebitda_at_threshold: money(star), change_from_declared_pct: fixed(((star - E) * 10000n * 2n + (star >= E ? E : -E)) / (E * 2n), 2n), note: 'EBITDA em que o índice iguala o limite, mantido o denominador declarado; não é previsão.' };
  }
  return {
    ok: true, methodology: COVENANT_EBITDA_SENSITIVITY_METHODOLOGY, nature: 'simulated',
    covenant: { title: covenant.title ?? null, operator: covenant.operator, threshold: covenant.threshold },
    form: { name: form, label: COVENANT_EBITDA_FORMS[form].label },
    premises: { ebitda: money(E), ebitda_source: es.trim(), denominator: money(D), denominator_source: ds.trim() },
    base, scenarios, break_even: breakEven,
    limitations: ['premissas_declaradas_pela_pessoa', 'sem_hipotese_causal_receita_ebitda', 'nao_confirma_conformidade', 'denominador_constante_no_choque']
  };
}
