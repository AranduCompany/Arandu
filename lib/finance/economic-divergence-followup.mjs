// Acompanhamento de uma revisão de divergências (ARA-52). Compara o resultado ORIGINAL da etapa
// get_payment_divergences (guardado na investigação) com uma leitura ATUAL da mesma metodologia. Não cria
// contabilidade paralela e não infere causa: o que aparece é só o que os dois registros mostram. "Deixou de ser
// listada" não prova correção nem resolução; quem confirma é uma pessoa. Benefício financeiro nunca é atribuído.
export const DIVERGENCE_FOLLOWUP_METHODOLOGY = 'payment-divergence-followup-v1';

const MONEY = /^-?\d{1,16}\.\d{2}$/;
const identity = (item) => `${item.operation}|${item.currency}|${item.month}`;
const valid = (result) => result?.methodology === 'payment-divergence-v1' && result.truncated !== true
  && Array.isArray(result.items) && /^\d{4}-\d{2}-\d{2}$/.test(result.as_of ?? '');

export const FOLLOWUP_STATUS = Object.freeze({
  persistent: 'Divergência persistente: segue listada com a mesma diferença.',
  changed: 'Diferença alterada: segue confirmada, com valor diferente do original.',
  reclassified: 'Reclassificada: deixou de ser diferença confirmada, mas ainda aparece na leitura.',
  no_longer_listed: 'Deixou de ser listada: pode ter sido corrigida ou deixado de ser comparável. Requer conferência humana.',
  new_difference: 'Nova diferença confirmada, que não estava na investigação original.'
});

/**
 * @param original resultado da etapa de origem (já atestado e gravado)
 * @param current  leitura atual, mesma metodologia, mesma entidade
 * Recusa comparar quando uma das leituras é truncada, de outra metodologia ou sem data: ausência de dado não vira "resolvida".
 */
export function compareDivergenceFollowUp({ original, current } = {}) {
  if (!valid(original) || !valid(current)) return { ok: false, reason: 'not_comparable' };
  if (current.as_of < original.as_of) return { ok: false, reason: 'current_before_original' };
  const confirmed = (result) => result.items.filter((item) => item.category === 'confirmed_difference');
  if (confirmed(original).some((item) => !MONEY.test(item.difference ?? ''))) return { ok: false, reason: 'not_comparable' };
  const now = new Map(current.items.map((item) => [identity(item), item]));
  const known = new Set(confirmed(original).map(identity));
  const items = confirmed(original).map((item) => {
    const later = now.get(identity(item));
    let status;
    if (!later) status = 'no_longer_listed';
    else if (later.category !== 'confirmed_difference') status = 'reclassified';
    else status = later.difference === item.difference ? 'persistent' : 'changed';
    return { operation: item.operation, currency: item.currency, month: item.month, original_difference: item.difference,
      current_difference: later?.category === 'confirmed_difference' ? later.difference : null, current_category: later?.category ?? null, status };
  });
  for (const item of confirmed(current)) {
    if (known.has(identity(item))) continue;
    items.push({ operation: item.operation, currency: item.currency, month: item.month, original_difference: null,
      current_difference: item.difference, current_category: item.category, status: 'new_difference' });
  }
  const counts = Object.fromEntries(Object.keys(FOLLOWUP_STATUS).map((key) => [key, items.filter((item) => item.status === key).length]));
  return {
    ok: true, methodology: DIVERGENCE_FOLLOWUP_METHODOLOGY, original_as_of: original.as_of, current_as_of: current.as_of, counts, items,
    // Estados que a plataforma NÃO declara sozinha: resolução verificada e benefício. Dependem de pessoa e de evidência.
    not_established: ['resolution_verified', 'financial_benefit'],
    limitations: ['causa_nao_inferida', 'deixar_de_ser_listada_nao_prova_correcao', 'beneficio_financeiro_nao_comprovado', 'sem_conversao_cambial']
  };
}
