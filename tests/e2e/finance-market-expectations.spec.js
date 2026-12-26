import { test, expect } from '@playwright/test';
import { againstExpected, expectedAhead, expectedBefore, FOCUS_SOURCE } from '../../lib/finance/bcb-focus.mjs';
import { expectationImpact } from '../../lib/finance/expectation-impact.mjs';
import { impactTransmission } from '../../lib/finance/impact-transmission.mjs';

// Expectativas de mercado (ARA-50): o que o Focus esperava, o que espera, o efeito como hipótese e o cenário já preenchido.
// Dados SINTÉTICOS; a resposta servida sai da mesma leitura e do mesmo motor da API, a partir de linhas no formato da fonte.
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ORG = id(1), ENT = id('e1'), DOLLAR = id('f7'), SECOND = id('f6'), CONTRACT = id('c1');
const AS_OF = '2026-12-24', CUTOFF = `${AS_OF}T12:00:00Z`;
const INTERNAL = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\b(?:facility|focus_|undefined|null|NaN|not_calculated|unread|stale)\b|\d{4}-\d{2}-\d{2}/;
const source = { name: 'Banco Central do Brasil', series: 1, page: 'https://dadosabertos.bcb.gov.br/' };
const row = (over = {}) => ({ facility_id: DOLLAR, name: 'Empréstimo em dólar', contract_id: CONTRACT, currency: 'USD', outstanding: '100000.00', balance_as_of: '2026-12-01', evidence: { basis: 'contract', contract_version: 1 }, ...over });
const OPERATION = { facility_id: DOLLAR, operation: 'Empréstimo em dólar', legal_entity_id: ENT, entity: 'Entidade Teste 1', institution: 'Banco Alfa', provider_id: id('ba'), contract_id: CONTRACT, contract_number: null, currency: 'USD', indexer: 'pre', indexer_label: 'Prefixado', outstanding: '100000.00', balance_as_of: '2026-12-01', balance_state: 'known', next_due_on: '2027-03-15', maturity_on: '2028-01-31' };
const exposure = (direct) => ({ direct, related: [], undetermined: [], unsupported: [], active: 2 });
const base = { nature: 'fact', state: 'changed', known_from: '2026-12-23T23:59:00.000Z', revisions: [], first_read: { at: '2026-12-24T11:00:00.000Z', exact: true }, read_at: '2026-12-24T11:00:00.000Z', age_days: 1, source, limit: { state: 'no_limit', limit: null }, investigation: null,
  impact: { status: 'not_calculated', reason: 'no_exposure', stock: null, flow: null, operations: [] } };
const EVENTS = {
  fx: { ...base, id: 'fx:2026-12', kind: 'fx', before: { date: '2026-11-23', value: '5.4000' }, after: { date: '2026-12-23', value: '5.5000' }, since: '2026-11-23', change: { unit: 'percent', value: '1.85' }, exposure: exposure([row(), row({ facility_id: SECOND, name: 'Segunda em dólar' })]) },
  ipca: { ...base, id: 'ipca:2026-10', kind: 'ipca', before: { date: '2026-09-01', value: '0.30' }, after: { date: '2026-10-01', value: '0.14' }, since: '2026-10-01', change: { unit: 'pp', value: '-0.16' }, trailing: { before: { value: '4.8000' }, after: { value: '4.6400', from: '2025-11', through: '2026-10' } }, exposure: exposure([]) },
  cdi: { ...base, id: 'cdi:2026-12-10', kind: 'cdi', before: { date: '2026-12-09', value: '13.90' }, after: { date: '2026-12-23', value: '13.65' }, since: '2026-12-10', change: { unit: 'pp', value: '-0.25' }, exposure: exposure([]) }
};
const survey = (extra) => ({ Media: 5, DesvioPadrao: 0.1, numeroRespondentes: 122, baseCalculo: 0, Data: '2026-12-18', ...extra });
const ROWS = {
  fx: Array.from({ length: 24 }, (_, i) => survey({ Indicador: 'Câmbio', DataReferencia: `${String(((11 + i) % 12) + 1).padStart(2, '0')}/${2026 + Math.floor((11 + i) / 12)}`, Mediana: 5.6, Minimo: 4.8, Maximo: 6.42 })),
  ipca: [survey({ Indicador: 'IPCA', Suavizada: 'S', Mediana: 5.5211, Minimo: 3.4372, Maximo: 6.718 })],
  selic: Array.from({ length: 16 }, (_, i) => survey({ Indicador: 'Selic', Reuniao: `R${(i % 8) + 1}/${2027 + Math.floor(i / 8)}`, Mediana: 13.5 - i / 4, Minimo: 9, Maximo: 15 }))
};
const answer = (value) => async () => new Response(JSON.stringify({ value }), { status: 200 });
/** A mesma composição da rota, com a fonte trocada por linhas sintéticas. */
async function reading(kind, asOf = AS_OF) {
  const surveyed = kind === 'cdi' ? 'selic' : kind, event = EVENTS[kind];
  const read = await expectedAhead(surveyed, { asOf: AS_OF, fetcher: answer(ROWS[surveyed]) });
  const before = await expectedBefore(event, { asOf: AS_OF, fetcher: answer([survey({ Indicador: 'IPCA', Data: '2026-11-11', DataReferencia: '10/2026', Mediana: 0.264, Minimo: 0.15, Maximo: 0.4993 })]) });
  const flows = (...cashflows) => ({ status: 'available', reasons: [], cashflows: cashflows.map(([due_on, principal]) => ({ due_on, principal })) });
  const impact = expectationImpact({ event, exposure: event.exposure, snapshot: null, asOf, cutoff: CUTOFF, survey: read, fxCashflows: new Map([[DOLLAR, flows(['2027-03-15', '40000.00'])]]) });
  const names = new Map(event.exposure.direct.map((item) => [item.facility_id, item.name]));
  return { api_version: 'market-expectations-v1', kind, surveyed_kind: surveyed, as_of: AS_OF, published_through: '2026-12-18', survey_state: 'current', survey: read, observed: { ...event.after, state: 'changed', trailing: event.trailing?.after ?? null },
    result: againstExpected(event, before), if_confirmed: { ...impact, operations: impact.operations.map((item) => ({ ...item, name: names.get(item.facility_id) })) }, source: FOCUS_SOURCE };
}

async function setup(page, { change = (read) => read, fail = 0 } = {}) {
  const calls = { read: [], computed: [] };
  let broken = fail;
  await page.route('**/api/finance/**', async (route) => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname.replace('/api/finance/', ''), kind = url.searchParams.get('event')?.split(':')[0];
    let data = { rows: [] }, status = 200;
    if (path === 'organizations') data = { rows: [{ id: ORG, kind: 'BUYER', legal_name: 'Empresa Teste Ltda' }] };
    if (path === 'overview') data = { organization: { id: ORG, kind: 'BUYER', legal_name: 'Empresa Teste Ltda' }, providers: [], contracts: [], rfqs: [], tasks: [] };
    if (path === 'members') data = { rows: [{ user_id: 'u1', role: 'finance_manager' }], viewer_id: 'u1' };
    if (path === 'entities') data = { rows: [{ id: ENT, name: 'Entidade Teste 1', legal_name: 'Entidade Teste 1 Ltda', status: 'active' }], scope: 'group', can_admin: false, base_currency: 'BRL' };
    if (path === 'economic-agent/status') data = { available: false, notice: 'Nenhum modelo de IA está habilitado neste ambiente.' };
    if (path === 'economic-twin/structure') data = { structure: { status: 'available', ladder_status: 'available', operations_total: 1, by_currency: [], coverage: [], limitations: [], ladder: { by_currency: [] }, operations: [OPERATION] }, covenants: { status: 'available', items: [] }, costs: { status: 'available', by_currency: [], window: { from: '2026-01-01', to: AS_OF } } };
    if (path === 'economic-twin/events') data = { events: Object.values(EVENTS), investigations_read: true };
    if (path === 'economic-twin/transmission') data = { ...impactTransmission({ event: EVENTS[kind], structure: { operations: [OPERATION], ladder_status: 'available' }, covenants: [], plan: null, saved: [], renegotiations: [], missions: [] }), superseded: false };
    if (path === 'economic-twin/expectations') {
      calls.read.push(Object.fromEntries(url.searchParams));
      if (broken > 0) { broken -= 1; status = 502; data = { error: 'Fonte indisponível.' }; } else data = change(await reading(kind));
    }
    if (path === 'economic-scenarios' && request.method() === 'GET') data = { factors: { cdi: 1, ipca: 1, usd: 2, covenants: [] } };
    if (path === 'economic-scenarios/compare') { calls.computed.push(request.postDataJSON()); data = { kind: 'fx', as_of: AS_OF, status: 'not_calculated', reason: 'engine_rejected', coverage: 'none', coverage_gaps: [], blocks: [], sources: [] }; }
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(status < 300 ? { ok: true, ...data } : data) });
  });
  return calls;
}
async function chain(page, kind) {
  await page.goto(`/finance/twin.html?entidade=${ENT}&acontecimento=${kind}#dependencias`);
  const node = page.getByTestId('twin-chain');
  await node.locator('.chain-step').first().click();
  return node;
}
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test('dólar: mediana, intervalo e pesquisa datada, com o efeito como hipótese e a operação que ficou fora', async ({ page }) => {
  const calls = await setup(page), node = await chain(page, 'fx'), block = page.getByTestId('expectation');
  await expect(block.getByTestId('expectation-ahead').getByRole('listitem')).toHaveText([/Dezembro de 2026, média do mês.*R\$\s5,60.*Mediana, de R\$\s4,80 a R\$\s6,42/, /Dezembro de 2027, média do mês/]);
  await expect(block).toContainText('Pesquisa de 18 de dez de 2026 com 122 instituições');
  await expect(block).toContainText(/Parcelas, se a mediana se confirmar\+R\$\s4\.000,00Próximos 12 meses/);
  await expect(block).toContainText('Fora do cálculo: Segunda em dólar (cronograma de principal incompleto).');
  await expect(block).toContainText('Não são fato nem previsão do Arandu.');
  await expect(block.getByTestId('expectation-result')).toHaveCount(0);
  await expect(block.getByRole('link', { name: 'Testar como cenário' })).toHaveAttribute('href', new RegExp(`entidade=${ENT}&cenario=fx&expectativa=1#fatores$`));
  expect(await block.innerText()).not.toMatch(INTERNAL);
  expect(await fits(page)).toBeLessThanOrEqual(1);
  await node.locator('.chain-step').nth(1).click();
  await node.locator('.chain-step').first().click();
  await expect(block.getByTestId('expectation-ahead')).toBeVisible();
  expect(calls.read, 'ir e voltar entre os elos não consulta a fonte de novo').toHaveLength(1);
  expect(calls.read[0]).toMatchObject({ organization_id: ORG, legal_entity_id: ENT, event: 'fx' });
});

test('IPCA diz se veio acima ou abaixo do esperado; CDI mostra a Selic esperada sem converter', async ({ page }) => {
  await setup(page);
  await chain(page, 'ipca');
  const block = page.getByTestId('expectation');
  await expect(block.getByTestId('expectation-result')).toContainText(/O IPCA de outubro veio 0,12\sp\.p\. abaixo do esperado \(0,26%\), fora do intervalo que as instituições informaram\./);
  await expect(block).toContainText('Nenhuma operação ativa desta entidade depende deste indicador.');
  await expect(block.getByRole('link', { name: 'Testar como cenário' })).toHaveCount(0);
  await chain(page, 'cdi');
  await expect(block).toContainText(/Próxima reunião \(1ª reunião de 2027\)/);
  await expect(block).toContainText('O Focus não pesquisa o CDI.');
  await expect(block.locator('.chain-amounts')).toHaveCount(0);
  expect(await block.innerText()).not.toMatch(INTERNAL);
});

test('mapa do Twin: o fator escolhido traz o que o mercado espera, lido só ao abrir e uma vez', async ({ page }) => {
  const calls = await setup(page);
  await page.goto(`/finance/twin.html?entidade=${ENT}#dependencias`);
  const map = page.getByTestId('twin-map'), block = map.getByTestId('map-expectation');
  const node = (name) => map.locator('.map-node').filter({ has: page.getByText(name, { exact: true }) });
  await node('Dólar americano').click();
  await expect(block).toBeVisible();
  expect(calls.read, 'escolher o fator não consulta a fonte').toEqual([]);
  await block.getByText('O que o mercado espera').click();
  await expect(block).toContainText(/Parcelas, se a mediana se confirmar\+R\$\s4\.000,00/);
  await expect(block).toContainText('Não são fato nem previsão do Arandu.');
  expect(calls.read).toHaveLength(1);
  expect(calls.read[0]).toMatchObject({ organization_id: ORG, legal_entity_id: ENT, event: 'fx' });
  expect(await block.innerText()).not.toMatch(INTERNAL);
  expect(await fits(page)).toBeLessThanOrEqual(1);
  await map.getByRole('button', { name: 'Limpar seleção' }).click();
  await expect(block).toHaveCount(0);
  // Taxa contratada não tem expectativa de mercado que a mude.
  await node('Prefixado').click();
  await expect(block).toHaveCount(0);
  await map.getByRole('button', { name: 'Limpar seleção' }).click();
  await node('Dólar americano').click();
  await expect(block.getByTestId('expectation-ahead')).toBeVisible();
  expect(calls.read, 'voltar ao fator não consulta de novo').toHaveLength(1);
});

test('mapa do grupo: o efeito da expectativa é de uma entidade por vez, escolhida pela pessoa', async ({ page }) => {
  const calls = await setup(page), OTHER = id('e2');
  await page.route('**/economic-twin/structure?**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true,
    structure: { status: 'available', scope: 'group', ladder_status: 'available', operations_total: 4, by_currency: [], coverage: [], limitations: [], ladder: { by_currency: [] },
      operations: [OPERATION, { ...OPERATION, facility_id: SECOND, operation: 'Segunda em dólar', legal_entity_id: OTHER, entity: 'Entidade Teste 2' },
        ...[ENT, OTHER].map((legal_entity_id, i) => ({ ...OPERATION, facility_id: id(`c${i + 5}`), operation: `Giro ${i + 1}`, legal_entity_id, entity: `Entidade Teste ${i + 1}`, currency: 'BRL', indexer: 'cdi', indexer_label: 'CDI' }))] },
    covenants: { status: 'available', items: [] }, costs: { status: 'available', items: [] } }) }));
  await page.goto('/finance/twin.html#dependencias');
  const map = page.getByTestId('twin-map'), block = map.getByTestId('map-expectation');
  await map.locator('.map-node').filter({ has: page.getByText('Dólar americano', { exact: true }) }).click();
  await block.getByText('O que o mercado espera').click();
  await expect(block).toContainText('O efeito nas parcelas é de uma entidade por vez.');
  expect(calls.read).toEqual([]);
  const second = block.getByRole('button', { name: 'Entidade Teste 2' });
  await second.click();
  await expect(second).toHaveAttribute('aria-pressed', 'true');
  await expect(second).toBeFocused();
  await expect(block.getByTestId('expectation-ahead')).toBeVisible();
  expect(calls.read.map((read) => read.legal_entity_id)).toEqual([OTHER]);
  // No CDI a pesquisa é da Selic e nenhum efeito é calculado: não há empresa a escolher.
  await map.getByRole('button', { name: 'Limpar seleção' }).click();
  await map.locator('.map-node').filter({ has: page.getByText('CDI', { exact: true }) }).click();
  await block.getByText('O que o mercado espera').click();
  await expect(block).toContainText('O Focus não pesquisa o CDI.');
  await expect(block.locator('.chip')).toHaveCount(0);
});

test('fonte fora do ar: diz que não leu, mantém o fato publicado e tenta de novo no lugar', async ({ page }) => {
  await setup(page, { fail: 1 });
  await chain(page, 'fx');
  const block = page.getByTestId('expectation');
  await expect(block).toContainText('As expectativas de mercado não puderam ser lidas');
  await expect(page.getByTestId('chain-panel')).toContainText(/R\$\s5,5000/);
  await block.getByRole('button', { name: 'Tentar novamente' }).click();
  await expect(block.getByTestId('expectation-ahead')).toBeVisible();
});

test('pesquisa que não respondeu: diz que não leu e deixa tentar de novo no lugar', async ({ page }) => {
  let answered = false;
  const calls = await setup(page, { change: (read) => (answered ? read : { ...read, survey_state: 'unread', survey: null, if_confirmed: { status: 'not_calculated', reason: 'survey_unread', stock: null, flow: null, operations: [] } }) });
  await chain(page, 'fx');
  const block = page.getByTestId('expectation');
  await expect(block).toContainText('As expectativas de mercado não puderam ser lidas agora.');
  answered = true;
  await block.getByRole('button', { name: 'Tentar novamente' }).click();
  await expect(block.getByTestId('expectation-ahead')).toBeVisible();
  await expect(block.getByRole('button', { name: 'Tentar novamente' })).toHaveCount(0);
  expect(calls.read).toHaveLength(2);
});

test('cenário preenchido com o Focus: a pessoa vê a origem, pode mudar e só ela calcula', async ({ page }) => {
  const calls = await setup(page);
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&cenario=fx&expectativa=1#fatores`);
  const form = page.getByRole('form', { name: 'Cenário: Câmbio (dólar)' });
  await expect(page.getByTestId('survey-note')).toContainText('mediana, mínimo e máximo da pesquisa Focus de 18 de dez de 2026');
  await expect(form.locator('[name="rows.0.label"]')).toHaveValue('Focus 18/12/2026, mediana 12/2027');
  for (const [i, value] of ['5,60', '4,80', '6,42', ''].entries()) await expect(form.locator(`[name="rows.${i}.rate"]`)).toHaveValue(value);
  expect(calls.computed, 'nada é calculado sem a pessoa').toEqual([]);
  await form.locator('[name="rows.0.rate"]').fill('5,70');
  await form.getByRole('button', { name: 'Calcular cenário' }).click();
  await expect.poll(() => calls.computed.length).toBe(1);
  expect(calls.computed[0].args.scenarios.map((item) => item.rate)).toEqual(['5,70', '4,80', '6,42']);
  expect(await fits(page)).toBeLessThanOrEqual(1);
});

test('pesquisa velha não preenche o cenário', async ({ page }) => {
  await setup(page, { change: (read) => ({ ...read, survey_state: 'stale' }) });
  await page.goto(`/finance/economic-impact.html?entidade=${ENT}&cenario=ipca#fatores`);
  const form = page.getByRole('form', { name: 'Cenário: Inflação (IPCA)' });
  await page.getByRole('button', { name: 'Usar expectativas do mercado' }).click();
  await expect(page.getByTestId('survey-note')).toContainText('antiga demais para servir de hipótese');
  await expect(form.locator('[name="rows.0.ipca_annual_pct"]')).toHaveValue('');
});
