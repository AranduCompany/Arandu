import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDecisionBriefing, cdiScenarioEvidenceLines } from '../../../lib/finance/economic-investigation-report.mjs';
import { buildCdiScenarioEvidence } from '../../../lib/finance/economic-cdi-scenario-evidence.mjs';

// A evidência vem do mesmo construtor que o motor usa (contrato versão 1): o briefing não monta valores.
const reading = ({ delta, context = 'base' }) => ({
  as_of: '2026-12-15', methodology: 'm1', impact_methodology: 'i1', twin_methodology: 't1',
  baseline: { method: 'di-observed', series_id: 12, window_business_days: 21, window_from: '2026-11-13', window_to: '2026-12-15', annual_di_pct: '14.9000', collected_at: '2026-12-15T22:31:00Z' },
  coverage: { di_registered_outstanding_brl: '9600000.00', eligible_outstanding_brl: context === 'base' ? '8000000.00' : '7000000.00', ratio_bps: context === 'base' ? 8333 : 7292 },
  exposures: { eligible: [{ facility_id: 'f1', outstanding: '8000000.00' }] },
  provenance: [{ facility_id: 'f1', contract_id: 'c1', contract_version: 1 }],
  totals: { currency: 'BRL', horizon_months: 12, last_period_end: '2027-12-15', baseline_installments: '10000000.00', delta_installments: delta },
  alternative: { annual_di_pct: delta === '0.00' ? '14.9000' : '15.9000' }
});
const evidence = buildCdiScenarioEvidence([
  { scenario: { label: 'Referência', shock_pp: '0' }, reading: reading({ delta: '0.00' }) },
  { scenario: { label: 'Alta de 1 p.p.', shock_pp: '1' }, reading: reading({ delta: '61234.56' }) },
  { scenario: { label: 'Outra cobertura', shock_pp: '2' }, reading: reading({ delta: '999999.99', context: 'diferente' }) }
]);
const inv = { state: 'consolidated', title: 'Serviço da dívida sob alta do CDI', as_of: '2026-12-15', premises_version: 3, premises: {}, consolidation: { ok: 1, steps: 1, results_digest: 'd' } };
const step = (seq, data, extra = {}) => ({ seq, tool: 'compare_cdi_scenarios', status: 'ok', premises_version: 3, args: { scenarios: [{ label: 'x', shock_pp: String(seq) }] }, result_hash: 'abcdef0123456789', result: { blocks: [], data }, ...extra });

test('cenários de CDI: só a evidência atestada, rotulada como simulação, com incremento apenas quando comparável', () => {
  const lines = cdiScenarioEvidenceLines({ investigation: inv, steps: [step(4, { evidence })] });
  const text = lines.join('\n');
  assert.match(text, /Etapa 4 \(resultado atestado abcdef012345; premissas, versão 3\): simulação, não mudança observada/);
  assert.match(text, /CDI observado 14,90% a\.a\. na janela de 21 dias úteis de 13\/11\/2026 a 15\/12\/2026/);
  assert.match(text, /parcelas de referência R\$\s10\.000\.000,00 em 12 meses, até 15\/12\/2027; 1 operação elegível, cobrindo 83,33%/);
  assert.match(text, /"Alta de 1 p\.p\." \(choque \+1 p\.p\., CDI 15,90% a\.a\.\): \+R\$\s61\.234,56 nas parcelas/);
  // Contexto diferente: o número do motor não vaza para o briefing.
  assert.match(text, /"Outra cobertura" \(choque \+2 p\.p\., CDI 15,90% a\.a\.\): sem incremento/);
  assert.doesNotMatch(text, /999\.999,99|999999/);
  assert.match(text, /não é o impacto total da carteira nem previsão/);
});

test('cenários de CDI: etapa anterior ao contrato, de premissas antigas ou com erro não vira evidência', () => {
  const old = cdiScenarioEvidenceLines({ investigation: inv, steps: [step(2, {})] });
  assert.match(old[0], /gravada sem a evidência estruturada/);
  assert.equal(cdiScenarioEvidenceLines({ investigation: inv, steps: [step(2, { evidence }, { premises_version: 2 })] }), null);
  assert.equal(cdiScenarioEvidenceLines({ investigation: inv, steps: [step(2, { evidence }, { status: 'error' })] }), null);
  assert.match(cdiScenarioEvidenceLines({ investigation: inv, steps: [step(2, { evidence: { ...evidence, version: 2 } })] })[0], /gravada sem a evidência/);
  // Mesma análise repetida: vale a última execução.
  const twice = cdiScenarioEvidenceLines({ investigation: inv, steps: [step(5, { evidence: { ...evidence, alternatives: [] } }, { args: { a: 1 } }), step(7, { evidence }, { args: { a: 1 } })] });
  assert.equal(twice.filter((l) => l.startsWith('Etapa')).length, 1);
  assert.match(twice[0], /^Etapa 7/);
});

test('briefing: a seção de evidência entra só com etapa de cenários de CDI e antes das decisões', () => {
  const without = buildDecisionBriefing({ investigation: inv, steps: [], label: 'Vitta' });
  assert.ok(!without.sections.some((s) => s.heading.startsWith('Cenários de CDI')));
  const r = buildDecisionBriefing({ investigation: inv, steps: [step(4, { evidence })], label: 'Vitta' });
  const headings = r.sections.map((s) => s.heading);
  const at = headings.indexOf('Cenários de CDI — evidência estruturada (simulação)');
  assert.ok(at > headings.indexOf('Suficiência') && at < headings.indexOf('Decisões pendentes'), JSON.stringify(headings));
  assert.match(r.markdown, /## Cenários de CDI — evidência estruturada \(simulação\)/);
  assert.match(r.csv, /Cenários de CDI — evidência estruturada \(simulação\)/);
  assert.doesNotMatch(r.markdown, /undefined|NaN|f1|c1/);
  const pending = buildDecisionBriefing({
    investigation: inv, steps: [step(4, { evidence })], label: 'Vitta',
    next: { planned: true, steps: [{ tool: 'compare_cdi_scenarios', hypothesis_pending: true, latest_seq: null }] }
  });
  assert.match(pending.markdown, /Etapa 4: simulação registrada separadamente da hipótese do plano vigente/);
});

// Comparação autorizada (evidence_version 1), montada pelo mesmo motor da rota de comparação.
import { compareInvestigationSteps } from '../../../lib/finance/economic-investigation-comparison.mjs';
import { comparisonLines } from '../../../lib/finance/economic-investigation-report.mjs';

const H = 'a'.repeat(64);
const side = (id, as_of, outstanding, extra = {}) => ({
  investigation: { id, organization_id: 'o', legal_entity_id: 'e', as_of, title: `Concentração ${as_of}`, version: 4, premises_version: 1 },
  step: { id: `s-${id}`, seq: 3, tool: 'get_debt_concentration', args: {}, premises_hash: 'p', premises_version: 1, status: 'ok', result_hash: `${id}0123456789abcdef`,
    methodologies: ['debt-concentration-v1'], coverage: 'registered_balances_only', coverage_gaps: [], sources: [],
    result: { data: { methodology: 'debt-concentration-v1', portfolio_hash: H, by_currency: [{ currency: 'BRL', outstanding }], ...extra } } }
});

test('comparação no briefing: só evidência versionada; diferença do motor, sem causa atribuída', () => {
  const comparison = compareInvestigationSteps(side('ref', '2026-11-30', '9600000.00'), side('cmp', '2026-12-15', '8800000.00'));
  const lines = comparisonLines(comparison);
  if (!comparison.comparable) assert.fail(`fixture não comparável: ${comparison.reasons.join(' ')}`);
  const text = lines.join('\n');
  assert.match(text, /Referência \(esta investigação\): "Concentração 2026-11-30", corte em 30\/11\/2026, etapa 3/);
  assert.match(text, /referência R\$\s9\.600\.000,00; comparada R\$\s8\.800\.000,00; diferença registrada -R\$\s800\.000,00/);
  assert.match(text, /Datas de corte diferentes/);
  assert.match(text, /sem atribuição de causa/);
  assert.deepEqual(comparisonLines({ ...comparison, evidence_version: undefined }), ['Comparação sem evidência versionada: nenhum valor foi incluído.']);
  assert.equal(comparisonLines(null), null);
});

test('comparação no briefing: não comparável traz motivos e nenhum valor', () => {
  const comparison = compareInvestigationSteps(side('ref', '2026-11-30', '9600000.00'), side('cmp', '2026-12-15', '8800000.00', { portfolio_hash: 'b'.repeat(64) }));
  assert.equal(comparison.comparable, false);
  const text = comparisonLines(comparison).join('\n');
  assert.match(text, /Não comparável: .*composição/);
  assert.doesNotMatch(text, /8\.800\.000|9\.600\.000/);
  const r = buildDecisionBriefing({ investigation: inv, steps: [], label: 'Vitta', comparison });
  assert.ok(r.sections.some((s) => s.heading === 'Comparação entre investigações'));
});
