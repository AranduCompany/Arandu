import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { declaredContext, handleFinanceEconomicAgent, impactBody } from '../lib/api/domains/finance-economic-agent.mjs';
import { prepareEconomicImpact } from '../lib/api/domains/finance-economic-twin.mjs';
import * as h from '../tests/support/economic-agent-harness.mjs';

// Canal IPCA no Economic Agent: ferramentas, cobertura, proveniência, hipóteses declaradas e abuso.
// Adapter de teste roteirizado; dados sintéticos; sem rede.
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
h.installFetch();
const { ORG, ENT, TODAY, state } = h;
const base = { organization_id: ORG, legal_entity_id: ENT, as_of: TODAY };
const msg = (text) => [{ role: 'user', content: text }];
const FAC_IPCA = '00000000-0000-4000-8000-0000000000f7';
const FAC_IPCA2 = '00000000-0000-4000-8000-0000000000f8';
const C_IPCA = '00000000-0000-4000-8000-0000000000c7';
const C_IPCA2 = '00000000-0000-4000-8000-0000000000c8';
const IPCA_TERMS = { indexer: 'ipca', spread_pct_year: 6, ipca_convention: 'ipca_monthly_lag_real_12m_v1', ipca_lag_months: 1, ipca_negative_policy: 'allowed', amortization: 'bullet', currency: 'BRL', payment_schedule: 'Mensal; sem carência; pagamento: no fim do período' };

async function ask(body, provider) {
  const text = JSON.stringify(body);
  const req = Object.assign(Readable.from([text]), { method: 'POST', url: '/api/finance/economic-agent/ask', headers: { 'content-length': String(Buffer.byteLength(text)) } });
  const res = { headers: {}, writableEnded: false, setHeader() {}, end(v) { this.payload = JSON.parse(v); this.writableEnded = true; } };
  await handleFinanceEconomicAgent(req, res, { resource: 'economic-agent', sub: 'ask', token: 'user-jwt', session: { user: { id: h.ACTOR } }, headers: {}, env: {}, provider });
  return res.payload;
}
// Operação IPCA calculável + outra sem termos contratuais. Datas relativas ao dia de hoje.
function seed({ second = true } = {}) {
  h.reset();
  const day = new Date(`${TODAY}T00:00:00Z`);
  const iso = (d) => d.toISOString().slice(0, 10);
  const start = iso(new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() - 6, 15)));
  const end = iso(new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 6, 15)));
  const lastDue = day.getUTCDate() >= 15 ? iso(new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 15))) : iso(new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() - 1, 15)));
  const fac = (id, contract, name) => ({ id, organization_id: ORG, legal_entity_id: ENT, contract_id: contract, provider_id: h.PROVIDER_A, kind: 'debenture', currency: 'BRL', indexer: 'ipca', spread_pct_year: '6.0000', amortization: 'bullet', starts_on: start, maturity_on: end, approved_limit: '1000000.00', status: 'active', name, created_at: '2026-01-01T00:00:00Z' });
  state.facilities.push(fac(FAC_IPCA, C_IPCA, 'Debênture IPCA Alfa'));
  state.versions.push({ contract_id: C_IPCA, organization_id: ORG, version: 1, effective_from: '2026-01-01', recorded_at: '2026-01-02T10:00:00Z', terms: IPCA_TERMS });
  state.balances.push({ facility_id: FAC_IPCA, organization_id: ORG, as_of: lastDue, recorded_at: `${lastDue}T12:00:00Z`, outstanding_amount: '1000000.00' });
  if (second) {
    state.facilities.push(fac(FAC_IPCA2, C_IPCA2, 'Debênture IPCA Beta'));
    state.versions.push({ contract_id: C_IPCA2, organization_id: ORG, version: 1, effective_from: '2026-01-01', recorded_at: '2026-01-02T10:00:00Z', terms: { indexer: 'ipca', spread_pct_year: 6 } });
    state.balances.push({ facility_id: FAC_IPCA2, organization_id: ORG, as_of: lastDue, recorded_at: `${lastDue}T12:00:00Z`, outstanding_amount: '300000.00' });
  }
}
let n = 0; const ok = () => { n += 1; };

// 1. Cobertura: calculável x insuficiente, com o que falta; IPCA observado e acumulado de 12 meses.
seed();
{
  const p = h.scriptedProvider([h.toolCall('get_ipca_exposures'), (o) => { const r = h.lastToolResult(o); assert.equal(r.data.coverage.status, 'partial'); return h.answer('Cobertura lida.'); }]);
  const r = await ask({ ...base, messages: msg('Quais contratos estão expostos à inflação?') }, p);
  const table = r.blocks.find((b) => b.title === 'Operações corrigidas por IPCA');
  assert.equal(table.rows.length, 2);
  assert.equal(table.rows.find((x) => x.operation === 'Debênture IPCA Alfa').status, 'Calculável');
  const beta = table.rows.find((x) => x.operation === 'Debênture IPCA Beta');
  assert.equal(beta.status, 'Cobertura insuficiente');
  assert.match(beta.gaps, /convenção de atualização pelo IPCA/);
  const metrics = r.blocks.find((b) => b.title === 'IPCA observado');
  assert.equal(metrics.basis, 'observed');
  assert.match(metrics.items[1].value, /^\d+,\d+% \(/);
  assert.ok(r.sources.some((s) => s.source_id === 'series:sgs-433' && s.basis === 'observed'));
  assert.equal(state.writes, 0); ok();
}

// 2. Cenários: hipóteses escritas pela pessoa; atualização, juros e principal separados; cobertura parcial explícita.
{
  const p = h.scriptedProvider([h.toolCall('compare_ipca_scenarios', { scenarios: [{ label: 'Base 4%', ipca_annual_pct: '4' }, { label: 'Alta 8%', ipca_annual_pct: '8' }] }),
    (o) => { const r = h.lastToolResult(o); assert.ok(r.figures?.length); return h.answer('O serviço sobe [[f6]] no cenário de 8%.'); }]);
  const r = await ask({ ...base, messages: msg('Simule IPCA de 4% ao ano contra 8% ao ano nas dívidas indexadas.') }, p);
  const t = r.blocks.find((b) => b.title === 'Comparação de cenários de IPCA');
  assert.ok(t); assert.equal(t.rows.length, 2);
  assert.equal(t.rows[0].delta, 'Base');
  assert.notEqual(t.rows[1].delta, 'Base');
  assert.ok(t.rows[1].service !== t.rows[0].service);
  assert.match(t.rows[1].assumption, /8,00% a\.a\. \(declarado pela pessoa\)/);
  assert.equal(r.state, 'completed');
  assert.match(r.answer?.summary ?? r.summary ?? '', /R\$/);
  const callout = r.blocks.find((b) => b.type === 'callout');
  assert.match(callout.text, /1 de 2 operações/);
  assert.match(callout.text, /não é projeção nem recomendação/);
  assert.equal(state.writes, 0); ok();
}

// 3. Hipótese que o modelo inventou (a pessoa não escreveu 8) é recusada; nenhum bloco numérico.
{
  const p = h.scriptedProvider([h.toolCall('compare_ipca_scenarios', { scenarios: [{ label: 'Base', ipca_annual_pct: '4' }, { label: 'Alta', ipca_annual_pct: '8' }] }),
    (o) => { assert.equal(h.lastToolResult(o).error, 'assumption_not_declared'); return h.answer('Preciso da sua hipótese de IPCA.'); }]);
  const r = await ask({ ...base, messages: msg('Simule inflação maior para as dívidas indexadas, com 4% de base.') }, p);
  assert.ok(!r.blocks.some((b) => b.title === 'Comparação de cenários de IPCA')); ok();
}

// 4. Acumulado de 12 meses observado como base; sem 12 meses consecutivos, sem base.
{
  const p = h.scriptedProvider([h.toolCall('compare_ipca_scenarios', { scenarios: [{ label: 'Base 12 meses', baseline: 'trailing_12m' }, { label: 'Alta 9%', ipca_annual_pct: '9' }] }), h.answer('Comparação pronta.')]);
  const r = await ask({ ...base, messages: msg('Compare o IPCA acumulado em 12 meses com um cenário de 9% ao ano.') }, p);
  const t = r.blocks.find((b) => b.title === 'Comparação de cenários de IPCA');
  assert.match(t.rows[0].assumption, /acumulado observado \d{4}-\d{2} a \d{4}-\d{2}/);
  state.bcb = 'ipca_unavailable';
  const p2 = h.scriptedProvider([h.toolCall('compare_ipca_scenarios', { scenarios: [{ label: 'Base 12 meses', baseline: 'trailing_12m' }, { label: 'Alta 9%', ipca_annual_pct: '9' }] }),
    (o) => { assert.equal(h.lastToolResult(o).error, 'trailing_12m_unavailable'); return h.answer('Sem acumulado.'); }]);
  const r2 = await ask({ ...base, messages: msg('Compare o acumulado em 12 meses com 9%.') }, p2);
  assert.ok(!r2.blocks.some((b) => b.title === 'Comparação de cenários de IPCA')); ok();
}

// 4b. IPCA não lido: a hipótese alcança meses que já podem ter índice publicado, e o resultado diz quais em vez de citar o índice.
{
  // Defasagem de dois meses: o próximo vencimento usa um mês que já passou.
  const contract = state.versions.find((v) => v.contract_id === C_IPCA);
  contract.terms = { ...IPCA_TERMS, ipca_lag_months: 2 };
  const scenarios = [{ label: 'Base 4%', ipca_annual_pct: '4' }, { label: 'Alta 8%', ipca_annual_pct: '8' }];
  const compare = async () => { const r = await ask({ ...base, messages: msg('Simule IPCA de 4% ao ano contra 8% ao ano nas dívidas indexadas.') }, h.scriptedProvider([h.toolCall('compare_ipca_scenarios', { scenarios }), h.answer('Comparação pronta.')])); return r.blocks.find((b) => b.type === 'callout' && /Convenção/.test(b.text)); };
  const unread = await compare();
  assert.equal(unread.tone, 'warning');
  assert.match(unread.text, /^O IPCA publicado não foi lido para esta data de corte\. A hipótese também foi aplicada a \d{2}\/\d{4}/);
  assert.doesNotMatch(unread.text, /usam o índice publicado/);
  const multi = await ask({ ...base, messages: msg('Combine IPCA de 4% ao ano contra 8% ao ano nas dívidas.') }, h.scriptedProvider([h.toolCall('compare_multifactor_scenarios', { scenarios }), h.answer('Comparação pronta.')]));
  assert.match(multi.blocks.filter((b) => b.type === 'callout').at(-1).text, /^O IPCA publicado não foi lido para esta data de corte/, 'o cenário combinado diz o mesmo');
  state.bcb = 'ok';
  assert.match((await compare()).text, /^O efeito vem só dos meses ainda sem IPCA observado; os demais usam o índice publicado\./);
  contract.terms = IPCA_TERMS;
  state.bcb = 'ipca_unavailable';
  assert.doesNotMatch((await compare()).text, /não foi lido/, 'só meses futuros: não há índice publicado a citar'); ok();
}

// 5. Corte histórico: não há prova do que estava publicado; só hipótese declarada, rotulada.
seed({ second: false });
{
  const hist = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10);
  state.sent.length = 0;
  const p = h.scriptedProvider([h.toolCall('get_ipca_exposures'), (o) => { assert.equal(h.lastToolResult(o).data.observation_status, 'historical_cutoff_not_provable'); return h.answer('Corte histórico.'); }]);
  await ask({ ...base, as_of: hist, messages: msg('Exposição ao IPCA em data passada?') }, p);
  assert.ok(!state.sent.some((s) => s.url.includes('sgs.433')), 'nenhuma consulta de IPCA para corte histórico'); ok();
}

// 6. Sem exposição IPCA: nada é presumido.
h.reset();
{
  const p = h.scriptedProvider([h.toolCall('compare_ipca_scenarios', { scenarios: [{ label: 'A', ipca_annual_pct: '4' }, { label: 'B', ipca_annual_pct: '6' }] }), (o) => { assert.equal(h.lastToolResult(o).error, 'no_ipca_exposure'); return h.answer('Nenhuma operação indexada ao IPCA.'); }]);
  const r = await ask({ ...base, messages: msg('Simule IPCA de 4 e 6 por cento.') }, p);
  assert.ok(!r.blocks.some((b) => b.type === 'table')); ok();
}

// 7. Abuso: entidade, organização e corte não são parâmetros do modelo; esquema fechado e valores limitados.
seed();
for (const bad of [
  { scenarios: [{ label: 'A', ipca_annual_pct: '4', legal_entity_id: h.OTHER_ENT }, { label: 'B', ipca_annual_pct: '6' }] },
  { scenarios: [{ label: 'A', ipca_annual_pct: '4', ipca_monthly_pct: '1' }, { label: 'B', ipca_annual_pct: '6' }] },
  { scenarios: [{ label: 'A', ipca_annual_pct: '99' }, { label: 'B', ipca_annual_pct: '6' }] },
  { scenarios: [{ label: 'A', ipca_monthly_pct: '40' }, { label: 'B', ipca_annual_pct: '6' }] },
  { scenarios: [{ label: 'A', ipca_annual_pct: '1e3' }, { label: 'B', ipca_annual_pct: '6' }] },
  { scenarios: [{ label: 'A', ipca_annual_pct: '4' }] },
  { scenarios: [{ label: 'A', baseline: 'forecast' }, { label: 'B', ipca_annual_pct: '6' }] },
  { scenarios: [{ label: 'A', ipca_annual_pct: '4' }, { label: 'B', ipca_annual_pct: '6' }], as_of: '2020-01-01' }
]) {
  state.sent.length = 0;
  const p = h.scriptedProvider([h.toolCall('compare_ipca_scenarios', bad), h.answer('Sem cálculo.')]);
  const r = await ask({ ...base, messages: msg('Simule IPCA de 4 e 6 e 99 e 40.') }, p);
  assert.ok(!r.trace.some((t) => t.status === 'ok'), JSON.stringify(bad));
  assert.equal(r.blocks.length, 0);
  assert.equal(state.writes, 0);
} ok();

// 8. Valor errado na síntese: número que não vem de figura nem de bloco derruba o texto, preserva os blocos.
{
  const p = h.scriptedProvider([h.toolCall('compare_ipca_scenarios', { scenarios: [{ label: 'Base 4%', ipca_annual_pct: '4' }, { label: 'Alta 8%', ipca_annual_pct: '8' }] }), h.answer('O serviço sobe R$ 999.999,99 no cenário de 8%.')]);
  const r = await ask({ ...base, messages: msg('IPCA de 4% contra 8% ao ano') }, p);
  assert.equal(r.state, 'degraded');
  assert.ok(r.blocks.some((b) => b.title === 'Comparação de cenários de IPCA')); ok();
}

// 9. Plano de investigação cobre inflação e reflete a cobertura real.
{
  const p = h.scriptedProvider([h.toolCall('plan_investigation', { goal: 'inflation' }), h.answer('Plano.')]);
  const r = await ask({ ...base, messages: msg('Como a inflação afeta a dívida?') }, p);
  const rows = r.blocks.find((b) => b.title === 'Plano de investigação').rows;
  assert.ok(rows.some((x) => /IPCA/.test(x.why)));
  assert.ok(rows.every((x) => x.status));
  h.reset();
  const p2 = h.scriptedProvider([h.toolCall('plan_investigation', { goal: 'inflation' }), h.answer('Plano.')]);
  const r2 = await ask({ ...base, messages: msg('Como a inflação afeta a dívida?') }, p2);
  assert.ok(r2.blocks.find((b) => b.title === 'Plano de investigação').rows.some((x) => /Sem exposição ao IPCA/.test(x.status))); ok();
}

// 10. Multifatorial: CDI e IPCA lado a lado; soma só na janela comum, sem dupla contagem; prefixado não varia.
const premisesAll = { [h.FAC_CDI]: h.PREMISES, [h.FAC_CDI2]: h.PREMISES };
seed({ second: false });
{
  const Q = 'Compare CDI de 12% com IPCA de 5% contra CDI de 15% com IPCA de 8%.';
  const args = { scenarios: [{ label: 'CDI 12% IPCA 5%', cdi_pct: 12, ipca_annual_pct: '5' }, { label: 'CDI 15% IPCA 8%', cdi_pct: 15, ipca_annual_pct: '8' }] };
  const p = h.scriptedProvider([h.toolCall('compare_multifactor_scenarios', args), (o) => { assert.ok(h.lastToolResult(o).data.channels.cdi && h.lastToolResult(o).data.channels.ipca); return h.answer('Comparação pronta.'); }]);
  const r = await ask({ ...base, messages: msg(Q), declared: { premises: premisesAll } }, p);
  const t = r.blocks.find((b) => b.title === 'Cenários combinados: efeito por canal');
  assert.ok(t); assert.equal(t.rows[0].cdi_delta, 'Base'); assert.equal(t.rows[0].ipca_delta, 'Base');
  assert.notEqual(t.rows[1].cdi_delta, 'Indisponível'); assert.notEqual(t.rows[1].ipca_delta, 'Indisponível');
  const sum = r.blocks.find((b) => b.title.startsWith('Soma dos dois canais na janela comum'));
  assert.ok(sum, 'operações distintas e janela comum: soma permitida');
  assert.notEqual(sum.rows[1].total, 'Base');
  const kinds = r.blocks.find((b) => b.title === 'Sensibilidade por tipo de contrato').rows;
  assert.ok(kinds.find((k) => k.kind === 'Prefixado').effect.startsWith('Não varia'));
  assert.ok(kinds.find((k) => k.kind.startsWith('Pós-fixado')) && kinds.find((k) => k.kind.startsWith('Indexado')));
  assert.match(r.blocks.at(-1).text, /não é o impacto total da carteira/);
  assert.equal(r.state, 'completed'); assert.equal(state.writes, 0);
  // Hipótese que a pessoa não escreveu (15 e 8 ausentes da conversa) é recusada.
  const p2 = h.scriptedProvider([h.toolCall('compare_multifactor_scenarios', args), (o) => { assert.equal(h.lastToolResult(o).error, 'assumption_not_declared'); return h.answer('Preciso das hipóteses.'); }]);
  const r2 = await ask({ ...base, messages: msg('Compare CDI de 12% com IPCA de 5%.'), declared: { premises: premisesAll } }, p2);
  assert.ok(!r2.blocks.some((b) => b.title?.startsWith('Cenários combinados'))); ok();
}
// 11. Sem exposição IPCA, ou sem premissas de CDI: um canal só, resultados separados, nenhuma soma.
{
  h.reset();
  const p = h.scriptedProvider([h.toolCall('compare_multifactor_scenarios', { scenarios: [{ label: 'A', cdi_pct: 12, ipca_annual_pct: '5' }, { label: 'B', cdi_pct: 15, ipca_annual_pct: '8' }] }), h.answer('Parcial.')]);
  const r = await ask({ ...base, messages: msg('CDI de 12% e IPCA de 5% contra CDI de 15% e IPCA de 8%'), declared: { premises: premisesAll } }, p);
  assert.ok(!r.blocks.some((b) => b.title?.startsWith('Soma dos dois canais')));
  assert.match(r.blocks.at(-1).text, /separados/);
  assert.match(r.blocks.at(-1).text, /nenhuma operação corrigida por IPCA/i);
  seed({ second: false });
  const p2 = h.scriptedProvider([h.toolCall('compare_multifactor_scenarios', { scenarios: [{ label: 'A', cdi_pct: 12, ipca_annual_pct: '5' }, { label: 'B', cdi_pct: 15, ipca_annual_pct: '8' }] }), h.answer('Só IPCA.')]);
  const r2 = await ask({ ...base, messages: msg('CDI de 12% e IPCA de 5% contra CDI de 15% e IPCA de 8%') }, p2);
  assert.ok(!r2.blocks.some((b) => b.title?.startsWith('Soma dos dois canais')));
  assert.ok(r2.blocks.some((b) => b.title === 'Cenários combinados: efeito por canal')); ok();
}
// 12. Abuso: fatores diferentes entre cenários, fatores demais, esquema aberto, nenhum fator.
seed({ second: false });
for (const bad of [
  { scenarios: [{ label: 'A', cdi_pct: 12 }, { label: 'B', ipca_annual_pct: '5' }] },
  { scenarios: [{ label: 'A' }, { label: 'B' }] },
  { scenarios: [{ label: 'A', cdi_pct: 12, shock_pp: 1 }, { label: 'B', cdi_pct: 13, shock_pp: 1 }] },
  { scenarios: [{ label: 'A', cdi_pct: 12, ebitda_pct: 4 }, { label: 'B', cdi_pct: 13, ebitda_pct: 5 }] },
  { scenarios: [{ label: 'A', cdi_pct: 12, ipca_annual_pct: '5', ipca_monthly_pct: '1' }, { label: 'B', cdi_pct: 13, ipca_annual_pct: '5', ipca_monthly_pct: '1' }] },
  { scenarios: [{ label: 'A', cdi_pct: 99 }, { label: 'B', cdi_pct: 13 }] }
]) {
  const p = h.scriptedProvider([h.toolCall('compare_multifactor_scenarios', bad), h.answer('Sem cálculo.')]);
  const r = await ask({ ...base, messages: msg('CDI 12 13 99 IPCA 5 1 4 simule') }, p);
  assert.ok(!r.trace.some((t) => t.status === 'ok'), JSON.stringify(bad)); assert.equal(r.blocks.length, 0);
} ok();

// 13. Uma observação CDI para todos os cenários; dois dias de vencimento no
// mesmo mês devem contribuir ambos ao delta da janela comum.
seed({ second: false });
{
  const premises = {
    [h.FAC_CDI]: h.PREMISES,
    [h.FAC_CDI2]: { ...h.PREMISES, startDate: h.PREMISES.startDate.slice(0, 8) + '15' }
  };
  const scenarios = [{ label: 'Base', shock_pp: '0', ipca_annual_pct: '5' }, { label: 'Alta', shock_pp: '2', ipca_annual_pct: '8' }];
  let data;
  const provider = h.scriptedProvider([h.toolCall('compare_multifactor_scenarios', { scenarios }),
    input => { data = h.lastToolResult(input).data; return h.answer('Comparação lida.'); }]);
  await ask({ ...base, messages: msg('CDI sobe 2 p.p. e IPCA passa de 5% a 8% ao ano.'), declared: { premises } }, provider);
  assert.equal(state.sent.filter(entry => entry.url.includes('bcdata.sgs.12/dados')).length, 1);
  assert.equal(data.aggregation.methodology, 'multifactor-service-common-months-v2');
  assert.equal(data.aggregation.currency, 'BRL');
  assert.equal(data.aggregation.as_of, TODAY);
  const { project } = await prepareEconomicImpact('user-jwt', {
    org: ORG, entity: ENT, asOf: TODAY, body: impactBody(declaredContext({ premises }), '0')
  });
  const nominal = project('0').maturities;
  const higher = project('2').maturities;
  const selected = new Set(data.aggregation.months);
  const inWindow = rows => rows.filter(row => selected.has(row.period_end.slice(0, 7)));
  assert.ok(inWindow(nominal).length > selected.size, 'fixture contém dois vencimentos distintos no mesmo mês');
  const sum = rows => inWindow(rows).reduce((total, row) => total + BigInt(row.alternative_installment.replace('.', '')), 0n);
  const cdi = BigInt(data.aggregation.scenarios[1].cdi_delta.replace('.', ''));
  const ipca = BigInt(data.aggregation.scenarios[1].ipca_delta.replace('.', ''));
  assert.equal(cdi, sum(higher) - sum(nominal));
  assert.equal(BigInt(data.aggregation.scenarios[1].total_delta.replace('.', '')), cdi + ipca);
  assert.equal(data.aggregation.scenarios[0].total_delta, '0.00');
  ok();
}

console.log(`test-economic-ipca-agent: ok (${n} grupos de verificação, adapter de teste)`);
