// Casos sintéticos e determinísticos para o motor de impacto DI (ARA-27).
// Não representam contratos reais. Dados de referência ficam aqui; resultados esperados
// são calculados pelos testes com uma referência independente (ponto flutuante).

const exposure = (outstanding, extra = {}) => ({
  classification: 'calculable_di_252',
  facility_id: 'synthetic-facility',
  contract_id: 'synthetic-contract',
  contract_version: 1,
  currency: 'BRL',
  declared_terms: { di_percentage: '100', di_convention: 'di_252_effective_multiplicative', spread_pct_year: '0', di_calendar_holidays: 0 },
  balance: { as_of: '2024-01-01', recorded_at: '2024-01-02T10:00:00Z', outstanding },
  ...extra
});

export const CASES = Object.freeze([
  {
    id: 'bullet-1m-no-holidays',
    exposure: exposure('100000.00'),
    premises: { startDate: '2024-01-02', termMonths: 1, system: 'bullet', holidays: 'nenhum', source: 'Premissa sintética 1' },
    baseline: '10', alternative: '12'
  },
  {
    id: 'price-12m-holiday',
    exposure: exposure('250000.00', { declared_terms: { di_percentage: '100', di_convention: 'di_252_effective_multiplicative', spread_pct_year: '1.5', di_calendar_holidays: 1 } }),
    premises: { startDate: '2024-03-04', termMonths: 12, system: 'price', holidays: '2024-04-01', source: 'Premissa sintética 2' },
    baseline: '10', alternative: '14'
  },
  {
    id: 'sac-24m-pct-80',
    exposure: exposure('1200000.00', { declared_terms: { di_percentage: '80', di_convention: 'di_252_effective_multiplicative', spread_pct_year: '0', di_calendar_holidays: 0 } }),
    premises: { startDate: '2024-01-15', termMonths: 24, system: 'sac', holidays: 'nenhum', source: 'Premissa sintética 3' },
    baseline: '9', alternative: '11'
  },
  {
    id: 'zero-rates-bullet',
    exposure: exposure('5000.00'),
    premises: { startDate: '2024-01-02', termMonths: 3, system: 'bullet', holidays: 'nenhum', source: 'Premissa sintética 4' },
    baseline: '0', alternative: '0'
  }
]);
