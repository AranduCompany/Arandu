import { test, expect } from '@playwright/test';
import { twinChanges } from '../../lib/finance/twin-changes.mjs';
import { compositionChanges } from '../../lib/finance/twin-composition-changes.mjs';
import { installmentChanges } from '../../lib/finance/twin-installment-changes.mjs';

// "O que mudou" na Visão do Digital Twin (ARA-44): dos registros em dois momentos até a operação que mudou. A API é simulada com
// dados SINTÉTICOS passados pelo motor real; a leitura sob RLS é provada na suíte de investigações contra o banco.
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ORG = id(1), ENT = id('e1'), INV = id('d1'), MISSION = id('a9'), CDI = id('f1'), BRIDGE = id('f2'), DOLLAR = id('f3');
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const TODAY = new Date().toISOString().slice(0, 10);
const back = (days) => new Date(Date.parse(`${TODAY}T00:00:00Z`) - days * 86400000).toISOString().slice(0, 10);

const row = (facility_id, name, outstanding, over = {}) => ({ facility_id, name, legal_entity_id: ENT, contract_id: null, currency: 'BRL', indexer: 'cdi', status: 'active', balance: outstanding === null ? null : { as_of: back(1), outstanding, conflict: false }, ...over });
const facts = { metric: 'net_debt_ebitda', operator: 'le', threshold: '2.5', unit: 'ratio', currency: null };
function comparisonOf(changed) {
  const since = `${back(20)}T12:00:00.000Z`, until = `${TODAY}T12:00:00.000Z`, at = `${back(2)}T10:00:00Z`;
  const before = [row(CDI, 'Capital de giro', '8000000.00'), row(DOLLAR, 'Empréstimo em dólar', '500000.00', { currency: 'USD', indexer: 'fx' })];
  const after = !changed ? before : [row(CDI, 'Capital de giro', '7650000.00'), before[1], row(BRIDGE, 'Ponte de curto prazo', '1200000.50', { indexer: 'ipca' })];
  const registry = (over) => new Map([[CDI, { provider_id: 'p1', maturity_on: back(-900), schedule_version: 0 }], [DOLLAR, { provider_id: 'p1', maturity_on: back(-900), schedule_version: 1 }], [BRIDGE, { provider_id: 'p2', maturity_on: back(-90), schedule_version: 0 }]].map(([key, value]) => [key, { ...value, ...over?.[key] }]));
  const composition = compositionChanges({ since, until, before, after, statesBefore: registry(), statesAfter: registry(changed ? { [CDI]: { schedule_version: 1 } } : null), providers: new Map([['p1', 'Banco Alfa'], ['p2', 'Banco Beta']]) });
  // Só o capital de giro muda de cronograma: a parcela de 60 dias vai para daqui a dois anos. A ponte entra sem cronograma.
  const versions = (cdi) => new Map([[CDI, { schedule_version: cdi }], [DOLLAR, { schedule_version: 1 }], [BRIDGE, { schedule_version: 0 }]]);
  const flow = (facility_id, schedule_version, days, principal_amount) => ({ facility_id, schedule_version, due_on: back(-days), principal_amount });
  const installments = installmentChanges({ since, until, before, after, statesBefore: versions(1), statesAfter: versions(changed ? 2 : 1), repayments: [
    flow(CDI, 1, 5 - 10, '350000.00'), flow(CDI, 1, 60, '3000000.00'), flow(CDI, 1, 700, '4650000.00'), flow(CDI, 2, 60, '1000000.00'), flow(CDI, 2, 700, '6650000.00'), flow(DOLLAR, 1, 30, '500000.00')] });
  return { composition, installments, ...twinChanges({ since, until, before, after,
    created: new Map([[BRIDGE, at]]), history: changed ? [{ facility_id: CDI, changed_at: at, previous: { maturity_on: '2027-06-30' }, current: { maturity_on: '2027-12-31' } }] : [], versions: [], products: new Map(),
    payments: changed ? [{ facility_id: CDI, entry_kind: 'payment', recorded_at: at }] : [],
    periods: changed ? [{ id: id('b2'), obligation_id: id('b1'), title: 'Dívida líquida / EBITDA', period_end: back(5), facts }] : [], measurements: changed ? [{ period_id: id('b2'), measured_value: '2.7', recorded_at: at }] : [], reviews: [] }) };
}
const LAST = { kind: 'last_analysis', at: `${back(20)}T12:00:00.000Z`, investigation: { id: INV, title: 'Serviço da dívida em alta de CDI', legal_entity_id: ENT } };

async function setup(page, { reply = null } = {}) {
  const asked = [];
  await page.route('**/api/finance/**', async (route) => {
    const url = new URL(route.request().url()), path = url.pathname.replace('/api/finance/', '');
    let data = { rows: [] }, status = 200;
    if (path === 'organizations') data = { rows: [{ id: ORG, kind: 'BUYER', legal_name: 'Empresa Teste Ltda' }] };
    if (path === 'overview') data = { organization: { id: ORG, kind: 'BUYER', legal_name: 'Empresa Teste Ltda' }, providers: [], contracts: [], rfqs: [], tasks: [] };
    if (path === 'members') data = { rows: [{ user_id: 'u1', role: 'viewer' }], viewer_id: 'u1' };
    if (path === 'entities') data = { rows: [{ id: ENT, name: 'Entidade Teste 1', legal_name: 'Entidade Teste 1 Ltda', status: 'active' }], scope: 'group', can_admin: false, base_currency: 'BRL' };
    if (path === 'economic-twin/structure') data = { scope: 'entity', as_of: TODAY, structure: { status: 'unavailable', reason: 'source_unavailable' }, covenants: { status: 'unavailable', reason: 'source_unavailable' }, costs: { status: 'unavailable', reason: 'source_unavailable' } };
    if (path === 'economic-twin/changes') {
      const since = url.searchParams.get('since'); asked.push(since);
      [status, data] = reply?.(since, asked.length) ?? [200, { scope: 'entity', as_of: TODAY, reference: since ? { kind: 'day', at: `${since}T23:59:59.999Z`, day: since } : LAST, comparison: comparisonOf(!since) }];
    }
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(status < 300 ? { ok: true, ...data } : data) });
  });
  return asked;
}
const open = (page, search = '') => page.goto(`/finance/twin.html?entidade=${ENT}${search}#mudancas`);

test('desde a última análise: total anterior, total atual, parcelas da diferença e o caminho até cada registro', async ({ page }, info) => {
  const asked = await setup(page);
  await open(page);
  await expect(page.getByTestId('changes-lead')).toContainText('2 operações mudaram e 1 covenant teve medição ou revisão');
  await expect(page.getByTestId('changes-lead').getByRole('link', { name: 'Serviço da dívida em alta de CDI' })).toHaveAttribute('href', new RegExp(`investigacao=${INV}`));
  const brl = page.getByTestId('changes-debt').locator('[data-currency="BRL"]');
  await expect(brl).toContainText(/R\$\s8\.000\.000,00/);
  await expect(brl).toContainText(/R\$\s8\.850\.000,50/);
  await expect(brl.locator('[data-part="entered"]')).toContainText(/\+R\$\s1\.200\.000,50/);
  await expect(brl.locator('[data-part="changed"]')).toContainText(/−R\$\s350\.000,00/);
  await expect(page.getByTestId('changes-debt').locator('[data-currency="USD"]')).toContainText('Igual nos dois momentos.');
  const operations = page.getByTestId('changes-operations');
  await expect(operations.locator('> li')).toHaveCount(2);
  const cdi = operations.locator('> li').filter({ hasText: 'Capital de giro' });
  await expect(cdi).toContainText(/Vencimento final de 30\sde\sjun\sde\s2027 para 31\sde\sdez\sde\s2027/);
  await expect(cdi).toContainText('1 pagamento lançado');
  await expect(cdi.getByRole('link', { name: 'Capital de giro' })).toHaveAttribute('href', new RegExp(`portfolio\\.html#facility-${CDI}`));
  await expect(page.getByTestId('changes-covenants')).toContainText('Primeira medição: 2,7x. Limite: até 2,5x.');
  // Composição e cobertura: só as divisões que mudaram, com a diferença que se lê nos dois percentuais.
  const composition = page.getByTestId('changes-composition');
  await expect(composition.getByRole('table', { name: 'Indexador em BRL, antes e agora' }).getByRole('row', { name: /CDI/ })).toContainText(/100,00% · R\$\s8\.000\.000,00.*86,44% · R\$\s7\.650\.000,00.*−13,56\sp\.p\./);
  await expect(composition.getByRole('table', { name: 'Instituição em BRL, antes e agora' }).getByRole('row', { name: /Banco Beta/ })).toContainText(/Nenhuma operação.*13,56% · R\$\s1\.200\.000,50/);
  await expect(composition.getByRole('table', { name: 'Prazo final em BRL, antes e agora' })).toContainText('Vence em até 12 meses');
  await expect(composition.locator('[data-currency="USD"]')).toContainText('Mesma divisão por indexador, instituição e prazo final.');
  // Parcelas a vencer: os mesmos prazos dos dois lados, a operação que explica e o que ficou fora.
  const installments = page.getByTestId('changes-installments'), table = installments.getByRole('table', { name: 'Parcelas a vencer em BRL, antes e agora' });
  await expect(table.getByRole('row', { name: /Até 90 dias/ })).toContainText(/R\$\s3\.000\.000,00.*R\$\s1\.000\.000,00.*−R\$\s2\.000\.000,00/);
  await expect(table.getByRole('row', { name: /De 1 a 2 anos/ })).toContainText(/\+R\$\s2\.000\.000,00/);
  await expect(table.getByRole('row', { name: /Total a vencer/ })).toContainText('Igual');
  const fromCdi = installments.getByRole('listitem').filter({ hasText: 'cronograma revisado' });
  await expect(fromCdi.getByRole('link', { name: 'Capital de giro' })).toHaveAttribute('href', new RegExp(`portfolio\\.html#facility-${CDI}`));
  await expect(installments).toContainText(/R\$\s350\.000,00 de principal previsto venceu entre os dois momentos e saiu da conta\. O cronograma não diz se foi pago\./);
  await expect(installments).toContainText('Operações sem cronograma, fora da conta: 0 antes e 1 agora.');
  await expect(installments.locator('[data-currency="USD"]')).toContainText(/As parcelas a vencer são as mesmas: US\$\s500\.000,00\./);
  if (process.env.SHOTS) await page.locator('main').screenshot({ path: `${process.env.SHOTS}/mudancas-${info.project.name}.png` });
  const coverage = page.getByTestId('changes-coverage');
  await expect(coverage.locator('[data-item="schedule"]')).toContainText('1 de 2 antes, 2 de 3 agora');
  await expect(coverage.locator('[data-item="schedule"]')).toContainText('Passou a ter: Capital de giro.');
  await expect(coverage.locator('[data-item="schedule"]')).toContainText('Entrou sem o dado: Ponte de curto prazo.');
  await expect(page.getByRole('link', { name: 'Resolver o que falta' })).toHaveAttribute('href', new RegExp(`data-quality\\.html\\?entidade=${ENT}`));
  await expect(page.locator('main')).toContainText('Ela não explica a causa.');
  expect(await page.locator('main').innerText()).not.toMatch(UUID);
  expect(asked).toEqual([null]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('outra data: compara com o dia escolhido, guarda no endereço e diz quando nada mudou', async ({ page }) => {
  const asked = await setup(page);
  await open(page);
  await page.getByLabel('Comparar com').selectOption('outra');
  await expect(page.locator('main')).toContainText('Escolha uma data anterior à data de corte.');
  await page.getByLabel('Data anterior').fill(back(9));
  await expect(page.getByTestId('changes-lead')).toContainText('Nada mudou nas operações nem nos covenants.');
  await expect(page).toHaveURL(new RegExp(`desde=${back(9)}`));
  await expect(page.getByTestId('changes-operations')).toHaveCount(0);
  await expect(page.getByTestId('changes-coverage')).toHaveCount(0);
  await expect(page.getByTestId('changes-composition').locator('[data-currency="BRL"]')).toContainText('Mesma divisão por indexador, instituição e prazo final.');
  expect(asked).toEqual([null, back(9)]);
  await page.reload();
  await expect(page.getByLabel('Data anterior')).toHaveValue(back(9));
  await expect(page.getByTestId('changes-lead')).toContainText('Nada mudou');
});

test('a partir de uma missão: o endereço diz a decisão de onde a comparação parte', async ({ page }) => {
  const ref = `missao:${MISSION}`;
  const asked = await setup(page, { reply: () => [200, { scope: 'entity', as_of: TODAY, reference: { kind: 'mission', decided: true, at: `${back(20)}T12:00:00.000Z`, mission: { id: MISSION, legal_entity_id: ENT, objective: 'Revisar a dívida em CDI' } }, comparison: comparisonOf(true) }] });
  await open(page, `&desde=${encodeURIComponent(ref)}`);
  await expect(page.getByLabel('Comparar com')).toHaveValue(ref);
  await expect(page.getByTestId('changes-lead')).toContainText('Desde a decisão da missão Revisar a dívida em CDI');
  await expect(page.getByTestId('changes-lead').getByRole('link')).toHaveAttribute('href', new RegExp(`missao=${MISSION}`));
  expect(asked).toEqual([ref]);
});

test('falha, fonte não lida e investigação sem etapa: cada uma é dita, e tentar de novo funciona', async ({ page }) => {
  await setup(page, { reply: (since, n) => (n === 1 ? [502, { error: 'Fonte indisponível.' }]
    : since ? [200, { scope: 'entity', as_of: TODAY, reference: { kind: 'investigation', at: null, unread: false }, comparison: null }]
      : [200, { scope: 'entity', as_of: TODAY, reference: LAST, comparison: { ...comparisonOf(false), installments: null, unread: ['payments', 'covenants', 'installments'] } }]) });
  await open(page);
  await expect(page.locator('main')).toContainText('Não foi possível comparar');
  await page.getByRole('button', { name: 'Tentar novamente' }).click();
  await expect(page.locator('main')).toContainText('Os pagamentos, os covenants e as parcelas a vencer não puderam ser lidos agora.');
  await expect(page.getByTestId('changes-installments')).toHaveCount(0);
  await open(page, `&desde=${encodeURIComponent(`investigacao:${INV}`)}`);
  await expect(page.locator('main')).toContainText('Esta investigação ainda não tem etapa concluída');
});

test('data anterior ao primeiro registro: diz que as operações entraram depois e não compara com o vazio', async ({ page }) => {
  const since = `${back(60)}T23:59:59.999Z`, until = `${TODAY}T12:00:00.000Z`, at = `${back(2)}T10:00:00Z`;
  const after = [row(CDI, 'Capital de giro', '7650000.00'), row(BRIDGE, 'Ponte de curto prazo', '1200000.50', { indexer: 'ipca' })], states = (ids) => new Map(ids.map((key) => [key, { provider_id: 'p1', maturity_on: back(-900), schedule_version: 0 }]));
  const comparison = { composition: compositionChanges({ since, until, before: [], after, statesBefore: new Map(), statesAfter: states([CDI, BRIDGE]), providers: new Map([['p1', 'Banco Alfa']]) }),
    installments: installmentChanges({ since, until, before: [], after, statesBefore: new Map(), statesAfter: states([CDI, BRIDGE]), repayments: [] }),
    ...twinChanges({ since, until, before: [], after, created: new Map([[CDI, at], [BRIDGE, at]]), payments: [], periods: [], measurements: [], reviews: [] }) };
  await setup(page, { reply: (day) => (day ? [200, { scope: 'entity', as_of: TODAY, reference: { kind: 'day', at: since, day }, comparison }] : null) });
  await open(page, `&desde=${back(60)}`);
  await expect(page.getByTestId('changes-lead')).toContainText('As 2 operações foram registradas depois da data escolhida.');
  await expect(page.locator('main')).toContainText('Na data anterior não havia dívida registrada aqui.');
  await expect(page.getByTestId('changes-operations').locator('> li')).toHaveCount(2);
  for (const id of ['changes-composition', 'changes-installments', 'changes-coverage']) await expect(page.getByTestId(id)).toHaveCount(0);
  await expect(page.getByLabel('Data anterior')).toBeVisible();
  await expect(page.locator('main')).not.toContainText('Não comparável');
});
