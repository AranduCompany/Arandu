import { createHash } from 'node:crypto';
import { canonical } from './economic-mission-plan.mjs';
import { PAYMENT_DIVERGENCE_VERSIONS } from './payment-divergence.mjs';

export const DIVERGENCE_MISSION_KIND = 'payment_divergence_review';
export const DIVERGENCE_MISSION_METHODOLOGY = 'payment-divergence-mission-v1';

const MONEY = /^-?\d{1,16}\.\d{2}$/;
const cents = (value) => {
  if (typeof value !== 'string' || !MONEY.test(value)) return null;
  const negative = value.startsWith('-');
  const [whole, fraction] = (negative ? value.slice(1) : value).split('.');
  const amount = BigInt(whole) * 100n + BigInt(fraction);
  return negative ? -amount : amount;
};

/** Plano fechado para revisão humana de diferenças aritméticas comprovadas. */
export function planDivergenceMission({ result, coverage, organizationId, entityId, asOf, thresholdAmount, thresholdSource }) {
  const threshold = cents(thresholdAmount);
  if (threshold === null || threshold <= 0n || typeof thresholdSource !== 'string'
    || thresholdSource.trim().length < 3 || thresholdSource.length > 300) {
    return { ok: false, reason: 'materiality_invalid' };
  }
  if (!organizationId || !entityId || !/^\d{4}-\d{2}-\d{2}$/.test(asOf ?? '')
    || coverage !== 'recorded_payments_vs_declared_schedule'
    || !PAYMENT_DIVERGENCE_VERSIONS.includes(result?.methodology) || result?.truncated !== false
    || result.as_of !== asOf || !/^[a-f0-9]{64}$/.test(result.evidence_hash ?? '') || !Array.isArray(result.items)
    || !['confirmed_difference', 'explainable_difference', 'insufficient_data'].every((category) =>
      Number.isSafeInteger(result.counts?.[category]) && result.counts[category] === result.items.filter((item) => item.category === category).length)
    || result.items.some((item) => !['confirmed_difference', 'explainable_difference', 'insufficient_data'].includes(item.category))) {
    return { ok: false, reason: 'insufficient_data' };
  }
  const confirmed = result.items.filter((item) => item.category === 'confirmed_difference');
  if (!confirmed.length || confirmed.some((item) => !/^[A-Z]{3}$/.test(item.currency ?? '') || cents(item.difference) === null)) {
    return { ok: false, reason: 'insufficient_data' };
  }
  // Um limiar monetário só tem sentido em uma moeda de referência explícita.
  const currencies = new Set(confirmed.map((item) => item.currency));
  if (currencies.size !== 1) return { ok: false, reason: 'mixed_currency_materiality' };
  // O limiar é por diferença, sem compensar sinais opostos.
  const material = confirmed.filter((item) => {
    const difference = cents(item.difference);
    return (difference < 0n ? -difference : difference) >= threshold;
  });
  if (!material.length) return { ok: false, reason: 'below_materiality' };
  const fingerprint = createHash('sha256').update(canonical({ organizationId, entityId, asOf, result, coverage })).digest('hex');
  return {
    ok: true, fingerprint,
    plan: {
      methodology: DIVERGENCE_MISSION_METHODOLOGY, kind: DIVERGENCE_MISSION_KIND,
      objective: 'Revisar internamente divergências de principal entre pagamentos e cronograma declarado.',
      facts: { as_of: asOf, methodology: result.methodology, confirmed_count: confirmed.length, material_count: material.length },
      materiality: { material: true, threshold_amount: thresholdAmount, threshold_source: thresholdSource.trim(), currency: confirmed[0].currency },
      limitations: ['A diferença não comprova cobrança indevida, fraude ou inadimplência.', 'A causa depende de revisão humana.'],
      proposal: { alternative: 'internal_review_task', decision: 'pending_human_approval' },
      action: { type: 'create_internal_review_task', task_title: 'Revisar divergências de principal em pagamentos e cronograma',
        limits: { max_effects: 1, external_effects: false, financial_movement: false } }
    }
  };
}
