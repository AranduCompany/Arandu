// Quadro comparativo de cenários compostos (CDI, IPCA, câmbio, EBITDA/covenant): resultados lado a lado,
// agrupados por NATUREZA, sem total agregado. Cada resultado vem de um motor próprio; este módulo só valida
// a forma, organiza e declara o que não é comparável. Pura e determinística.
//
// Regras:
//   * não existe total entre canais: `aggregation` é sempre `not_valid_across_channels`;
//   * item sem natureza, canal, unidade, horizonte, data de corte, fonte ou cobertura é recusado (não entra);
//   * itens da mesma natureza só ficam "comparáveis entre canais" com mesma moeda, unidade e horizonte;
//     senão cada grupo informa `horizons_differ`/`units_differ`, e nenhuma soma é sugerida;
//   * fatores não modelados são declarados pela chamada e repetidos no quadro (sem precisão artificial).
export const SCENARIO_BOARD_METHODOLOGY = 'scenario-board-v1';
export const SCENARIO_NATURES = Object.freeze({
  debt_service: 'Serviço da dívida',
  financial_cost: 'Custos financeiros',
  translated_balance: 'Saldo traduzido',
  future_principal: 'Principal futuro',
  covenant: 'Covenants',
  liquidity: 'Liquidez'
});
export const SCENARIO_CHANNELS = Object.freeze(['cdi', 'ipca', 'fx', 'ebitda']);
const iso = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? ''));

export function buildScenarioBoard({ asOf, items = [], unmodeled = [] } = {}) {
  if (!iso(asOf)) return { ok: false, reason: 'invalid_as_of' };
  const accepted = [], rejected = [];
  for (const [index, it] of items.entries()) {
    const problems = [];
    if (!SCENARIO_NATURES[it?.nature]) problems.push('nature');
    if (!SCENARIO_CHANNELS.includes(it?.channel)) problems.push('channel');
    for (const k of ['scenario', 'metric', 'unit', 'horizon', 'source', 'coverage']) if (typeof it?.[k] !== 'string' || !it[k].trim()) problems.push(k);
    if (!iso(it?.as_of) || it.as_of > asOf) problems.push('as_of');
    if (!['base', 'scenario'].includes(it?.role)) problems.push('role');
    if (it?.value !== null && typeof it?.value !== 'string') problems.push('value');
    if (problems.length) rejected.push({ index, missing_or_invalid: problems }); else accepted.push(it);
  }
  const groups = Object.keys(SCENARIO_NATURES).map((nature) => {
    const rows = accepted.filter((r) => r.nature === nature);
    if (!rows.length) return null;
    const channels = [...new Set(rows.map((r) => r.channel))].sort();
    const horizons = [...new Set(rows.map((r) => r.horizon))], units = [...new Set(rows.map((r) => `${r.currency ?? '—'}|${r.unit}`))];
    const comparable = channels.length > 1 ? (horizons.length === 1 && units.length === 1 ? 'same_horizon_and_unit' : (horizons.length > 1 ? 'horizons_differ' : 'units_differ')) : 'single_channel';
    return {
      nature, label: SCENARIO_NATURES[nature], channels, cross_channel_comparison: comparable, aggregation: 'not_valid_across_channels',
      rows: rows.map((r) => ({ channel: r.channel, scenario: r.scenario, role: r.role, metric: r.metric, currency: r.currency ?? null, unit: r.unit, value: r.value, horizon: r.horizon, as_of: r.as_of, source: r.source, coverage: r.coverage }))
    };
  }).filter(Boolean);
  return {
    ok: true, methodology: SCENARIO_BOARD_METHODOLOGY, as_of: asOf, groups, rejected,
    unmodeled: [...new Set(unmodeled.filter((x) => typeof x === 'string' && x.trim()))],
    limitations: ['sem_total_entre_canais', 'cada_resultado_vem_do_proprio_motor', 'cenario_nao_e_previsao', 'fatores_nao_modelados_declarados']
  };
}
