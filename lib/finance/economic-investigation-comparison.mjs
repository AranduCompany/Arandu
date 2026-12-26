import { LIQUIDITY_COMMITMENTS_METHODOLOGY } from './liquidity-commitments.mjs';
import { ownGaps } from './group-level-debt.mjs';

// Compara somente valores estruturados gravados pelo servidor. Nenhuma fonte textual é interpretada.
const canonical = (v) => JSON.stringify(sort(v));
function sort(v) {
  if (Array.isArray(v)) return v.map(sort);
  if (!v || typeof v !== 'object') return v;
  return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])]));
}
const cents = (v) => {
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(v ?? ''));
  return m ? BigInt(m[1]) * 100n + BigInt((m[2] || '').padEnd(2, '0')) : null;
};
const amount = (n) => `${n < 0n ? '-' : ''}${(n < 0n ? -n : n) / 100n}.${String((n < 0n ? -n : n) % 100n).padStart(2, '0')}`;
const specs = {
  get_liquidity_commitments: { label: 'Principal declarado a vencer', nature: 'declared_principal', methodology: LIQUIDITY_COMMITMENTS_METHODOLOGY, fields: [['known_total', 'Principal declarado']] },
  get_financial_costs: { label: 'Tarifas e encargos observados', nature: 'observed_fee', methodology: 'financial-cost-observed-v1', fields: [['total', 'Total lançado'], ['verified_total', 'Total verificado'], ['unverified_total', 'Total não verificado']] },
  get_debt_concentration: { label: 'Saldo devedor registrado', nature: 'stock', methodology: 'debt-concentration-v1', fields: [['outstanding', 'Saldo registrado']] }
};

const coverageStates = {
  get_liquidity_commitments: new Set(['declared_principal_only']),
  get_financial_costs: new Set(['observed_fees_only', 'observed_fees_and_realized_payments']),
  get_debt_concentration: new Set(['registered_balances_only'])
};
const unrelatedCostGaps = new Set(['juros pagos não registrados', 'correção monetária paga não registrados']);
const unrelatedCommitmentGaps = new Set(['caixa disponível não registrado', 'entradas operacionais não registradas', 'juros e correção dos períodos futuros não incluídos neste total']);
function sufficientCoverage(step) {
  return coverageStates[step.tool]?.has(step.coverage)
    && Array.isArray(step.coverage_gaps)
    && ownGaps(step.coverage_gaps).every((gap) => step.tool === 'get_financial_costs' && unrelatedCostGaps.has(gap)
      || step.tool === 'get_liquidity_commitments' && unrelatedCommitmentGaps.has(gap))
    && !step.result?.data?.truncated;
}

function reconcilesPrincipal(data) {
  const totals = new Map();
  const identities = new Set();
  for (const row of data.principal_evidence.installments) {
    const identity = canonical([row.facility_id, row.schedule_version, row.due_on]);
    const value = cents(row.principal);
    if (identities.has(identity) || value === null) return false;
    identities.add(identity);
    totals.set(row.currency, (totals.get(row.currency) ?? 0n) + value);
  }
  return Array.isArray(data.by_currency) && data.by_currency.length === totals.size
    && data.by_currency.every((row) => totals.get(row.currency) === cents(row.known_total));
}

export function compareInvestigationSteps(reference, compared) {
  const a = reference.step, b = compared.step, ai = reference.investigation, bi = compared.investigation;
  const reasons = [];
  if (ai.organization_id !== bi.organization_id || ai.legal_entity_id !== bi.legal_entity_id) reasons.push('Organização ou entidade incompatível.');
  if (a.tool !== b.tool || !specs[a.tool]) reasons.push('Análises diferentes ou ainda não suportadas.');
  if (canonical(a.args ?? {}) !== canonical(b.args ?? {})) reasons.push('Parâmetros ou cenário diferentes.');
  if (a.premises_hash !== b.premises_hash) reasons.push('Premissas diferentes.');
  if (a.premises_version !== ai.premises_version || b.premises_version !== bi.premises_version) reasons.push('Etapa registrada sob premissas anteriores.');
  if (a.status !== 'ok' || b.status !== 'ok') reasons.push('Uma etapa não tem resultado utilizável.');
  if (!a.result?.data?.methodology || a.result.data.methodology !== b.result?.data?.methodology || canonical(a.methodologies ?? []) !== canonical(b.methodologies ?? [])) reasons.push('Metodologia ausente ou diferente.');
  if (a.coverage !== b.coverage || canonical(ownGaps(a.coverage_gaps)) !== canonical(ownGaps(b.coverage_gaps))) reasons.push('Cobertura ou lacunas diferentes.');
  if (!sufficientCoverage(a) || !sufficientCoverage(b)) reasons.push('Cobertura desconhecida, parcial ou indisponível para esta métrica.');
  const spec = specs[a.tool];
  const ad = a.result?.data, bd = b.result?.data;
  if (spec && ad?.methodology !== spec.methodology) reasons.push('Metodologia ainda não suportada para esta métrica.');
  if (a.tool === 'get_liquidity_commitments') {
    const ae = ad?.principal_evidence, be = bd?.principal_evidence;
    if ([ae, be].some((item) => item?.status !== 'available' || item.version !== 1 || !Array.isArray(item.installments) || !item.installments.length)) {
      reasons.push('Não há evidência suficiente das parcelas declaradas nas duas etapas.');
    } else if (![ad, bd].every(reconcilesPrincipal)) {
      reasons.push('Os totais por moeda não reconciliam com as parcelas declaradas.');
    } else if (ai.as_of !== bi.as_of || canonical(ae) !== canonical(be)) {
      reasons.push('O corte, horizonte ou conjunto de parcelas declaradas é diferente.');
    }
  }
  if (a.tool === 'get_financial_costs' && (canonical(ad?.window) !== canonical(bd?.window))) reasons.push('Períodos de custos diferentes: fluxos de janelas distintas não são comparados.');
  if (a.tool === 'get_financial_costs' && [ad, bd].some((d) => d?.truncated || d?.excluded?.invalid || d?.excluded?.partially_in_window)) reasons.push('Custos com registros inválidos, truncados ou fora da janela não são comparáveis.');
  if (a.tool === 'get_debt_concentration' && (ad?.skipped?.unknown_balance || bd?.skipped?.unknown_balance)) reasons.push('Há saldo desconhecido na composição.');
  const aa = ad?.by_currency, bb = bd?.by_currency;
  if (!Array.isArray(aa) || !Array.isArray(bb) || !aa.length || !bb.length) reasons.push('Sem valores estruturados para comparar.');
  const ac = (Array.isArray(aa) ? aa : []).map(x => x?.currency).sort(), bc = (Array.isArray(bb) ? bb : []).map(x => x?.currency).sort();
  if (canonical(ac) !== canonical(bc) || ac.some(c => !/^[A-Z]{3}$/.test(c)) || new Set(ac).size !== ac.length || new Set(bc).size !== bc.length) reasons.push('Moedas ausentes ou diferentes.');
  if (spec && a.tool !== 'get_liquidity_commitments') {
    if (![ad, bd].every((data) => /^[a-f0-9]{64}$/.test(data?.portfolio_hash ?? ''))) reasons.push('A composição da carteira ou dos lançamentos não está comprovada nas duas etapas.');
    else if (ad.portfolio_hash !== bd.portfolio_hash) reasons.push('Mudou a composição econômica das operações ou dos lançamentos.');
  }
  const metrics = [];
  if (spec && !reasons.length) for (const row of aa) {
    const other = bb.find(x => x?.currency === row.currency);
    if (spec.nature === 'observed_fee' && (row.nature !== spec.nature || other?.nature !== spec.nature)) { reasons.push('Natureza econômica incompatível.'); break; }
    for (const [key, label] of spec.fields) {
      const x = cents(row[key]), y = cents(other?.[key]);
      if (x === null || y === null) { reasons.push('Valor estruturado ausente ou inválido.'); break; }
      metrics.push({ label, currency: row.currency, reference: amount(x), compared: amount(y), difference: amount(y - x), unit: 'currency', nature: spec.nature });
    }
  }
  const sources = (s) => (s.sources ?? []).map(({source_id, methodology, status, basis}) => ({source_id, methodology, status, basis}));
  const sourceChanged = canonical(sources(a)) !== canonical(sources(b));
  return { evidence_version: 1, comparable: reasons.length === 0, classification: reasons.length ? 'not_comparable' : a.tool === 'get_liquidity_commitments' ? 'confirmed_same_declared_principal' : ai.as_of === bi.as_of ? 'same_cutoff_revision_possible' : 'registered_difference', reasons, metrics: reasons.length ? [] : metrics,
    label: spec?.label ?? 'Análise', methodology: ad?.methodology ?? null, coverage: [a.coverage, b.coverage], gaps: [a.coverage_gaps ?? [], b.coverage_gaps ?? []], source_changed: sourceChanged,
    note: 'Diferença entre registros, sem atribuição de causa. As fontes registradas não comprovam, por si, qual registro foi revisado.',
    evidence: [reference, compared].map(({investigation, step}) => ({investigation_id: investigation.id, step_id: step.id, tool: step.tool, args: step.args, premises_hash: step.premises_hash, portfolio_hash: step.result?.data?.portfolio_hash ?? null, principal_evidence: step.result?.data?.principal_evidence, title: investigation.title, as_of: investigation.as_of, version: investigation.version, premises_version: step.premises_version, seq: step.seq, result_hash: step.result_hash, sources: step.sources})) };
}
