// Evidência para consumidores da etapa atestada. Somente o motor fornece os valores.
export function buildCdiScenarioEvidence(results) {
  const reference = results[0];
  const context = (reading) => {
    const { collected_at, ...baseline } = reading.baseline ?? {};
    const { totals, coverage, exposures, provenance } = reading;
    if (!totals || !coverage || !exposures?.eligible?.length || !provenance?.length) return null;
    return {
      as_of: reading.as_of,
      method: [reading.methodology, reading.impact_methodology, reading.twin_methodology],
      baseline,
      coverage,
      currency: totals.currency,
      horizon_months: totals.horizon_months,
      last_period_end: totals.last_period_end,
      baseline_installments: totals.baseline_installments,
      operations: provenance.map((operation) => ({
        ...operation,
        outstanding: exposures.eligible.find((row) => row.facility_id === operation.facility_id)?.outstanding
      })).sort((a, b) => a.facility_id.localeCompare(b.facility_id))
    };
  };
  const base = context(reference.reading);
  return {
    version: 1,
    basis: 'simulated',
    reference: { label: reference.scenario.label, shock_pp: reference.scenario.shock_pp, context: base },
    alternatives: results.slice(1).map(({ scenario, reading }) => {
      const alternative = context(reading);
      const comparable = base !== null && alternative !== null && JSON.stringify(base) === JSON.stringify(alternative);
      return {
        label: scenario.label,
        shock_pp: scenario.shock_pp,
        target_cdi_pct: scenario.target_cdi_pct,
        annual_di_pct: reading.alternative?.annual_di_pct ?? null,
        comparable,
        reason: comparable ? null : 'missing_or_different_projection_context',
        incremental_installments_brl: comparable ? reading.totals.delta_installments : null
      };
    })
  };
}
