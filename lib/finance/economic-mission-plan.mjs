// Planejamento puro de missão: não autoriza, persiste, executa ou conclui ações.
import { createHash } from 'node:crypto';
const MONEY = /^-?\d{1,16}\.\d{2}$/;
function cents(value) {
  if (typeof value !== 'string' || !MONEY.test(value)) return null;
  const negative = value.startsWith('-');
  const [whole, fraction] = (negative ? value.slice(1) : value).split('.');
  const result = BigInt(whole) * 100n + BigInt(fraction);
  return negative ? -result : result;
}
function canonical(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && Object.getPrototypeOf(value) === Object.prototype) return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  throw Error('Leitura não serializável');
}
export function planEconomicMission({reading, organizationId, entityId, thresholdAmount, thresholdSource} = {}) {
  if (!organizationId || !entityId || reading?.scope?.organization_id !== organizationId || reading?.scope?.legal_entity_id !== entityId ||
      reading?.methodology !== 'economic-impact-read-v1' || reading?.calculation?.status !== 'calculated') return {ok:false,reason:'reading_unavailable_or_out_of_scope'};
  const threshold=cents(thresholdAmount), impact=cents(reading.totals?.delta_installments);
  if (threshold === null || threshold <= 0n || impact === null || typeof thresholdSource !== 'string' || !thresholdSource.trim()) return {ok:false,reason:'materiality_invalid'};
  if ((impact < 0n ? -impact : impact) < threshold) return {ok:false,reason:'below_materiality'};
  const readingHash=createHash('sha256').update(canonical(reading)).digest('hex');
  const idempotencyKey=createHash('sha256').update(JSON.stringify([organizationId,entityId,readingHash])).digest('hex');
  return {ok:true,reading_version:reading.methodology,reading_hash:readingHash,idempotency_key:idempotencyKey,
    threshold:{amount:thresholdAmount,source:thresholdSource.trim()},estimated_impact:reading.totals.delta_installments,
    verified_impact:null,alternatives:['review_covenant','prepare_refinancing_analysis']};
}
