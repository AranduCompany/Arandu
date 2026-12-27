import { test, expect } from '@playwright/test';
import { buildDataQuality } from '../../lib/finance/data-quality.mjs';
import { nextSteps } from '../../lib/api/domains/finance-economic-investigations.mjs';
import { newerInvestigation } from '../../lib/finance/investigation-list.mjs';

// Da lacuna à reavaliação: completar o dado na investigação, refazer só o que ele afeta e continuar com corte novo.
// API simulada com estado; o plano (`nextSteps`) e a qualidade dos dados são os do servidor. Dados sintéticos.
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ORG = id(1), ENT = id(2), LINHA = id(11), OK = id(12), INV = id(70), NEW = id(71);
const RAW = /[0-9a-f]{8}-[0-9a-f]{4}-|\d{4}-\d{2}-\d{2}|undefined|null|NaN|balance_recorded|debt_service|get_[a-z]+/;
const OFFERS = 'compare_proposal_debt_effect', COVERAGE = 'compare_proposal_interest_coverage';
const TODAY = new Date().toISOString().slice(0, 10);

async function setup(page, { role = 'finance_manager', asOf = TODAY, failPlan = false, offers = false, records = null, twin = null } = {}) {
  const calls = [];
  const state = { balance: false, at: null, day: asOf, clock: 0, rows: new Map() };
  const tick = () => new Date(Date.parse(`${state.day}T12:00:00Z`) + (state.clock += 1) * 60000).toISOString();
  const open = (key, more = {}) => state.rows.set(key, { info: { id: key, organization_id: ORG, legal_entity_id: ENT, objective_kind: 'debt_service', title: 'Compromissos do ano', as_of: asOf, state: 'open', version: 1, premises: {}, premises_version: 1, created_at: tick(), updated_at: tick(), supersedes_id: null, ...more }, steps: [] });
  const run = (row, tool, args = {}) => {
    const full = state.balance;
    const plan = tool === 'plan_investigation';
    row.steps.push({ id: id(200 + row.steps.length), seq: row.steps.length + 1, tool, args, as_of: row.info.as_of, premises_version: 1, status: 'ok', coverage: plan || full ? 'complete' : 'partial', coverage_gaps: plan || full ? [] : ['1 operação sem saldo conhecido'],
      methodologies: [], sources: [], executed_at: tick(), result_hash: 'a'.repeat(64),
      result: { blocks: [{ type: 'metrics', title: plan ? 'Plano' : 'Serviço da dívida', items: [{ label: 'Principal pago', value: plan ? '1' : full ? 'R$ 9.000.000,00' : 'R$ 8.000.000,00' }] }],
        data: plan ? { steps: [{ n: 1, tool: 'get_debt_service', competence: 'Serviço', why: 'Parcelas previstas', ready: true, status: 'available' }, ...(offers ? [{ n: 2, tool: OFFERS, competence: 'Capital Structure', why: 'Dívida com cada proposta', ready: true, status: 'needs_input' }, { n: 3, tool: COVERAGE, competence: 'Capital Structure', why: 'Cobertura de juros com cada proposta', ready: true, status: 'needs_input' }] : [])] } : {} } });
    if (tool === OFFERS && args.covenant_title === 'Nome errado') Object.assign(row.steps.at(-1), { status: 'error', error_code: 'covenant_not_found', coverage: 'none', coverage_gaps: ['Não há limite de dívida sobre EBITDA ativo com esse título.'], result: { blocks: [], data: {} } });
    row.info.version += 1;
  };
  open(INV); run(state.rows.get(INV), 'plan_investigation', { goal: 'debt_service' }); run(state.rows.get(INV), 'get_debt_service');
  if (twin) { open(NEW, twin); run(state.rows.get(NEW), 'plan_investigation', { goal: 'debt_service' }); }
  const detail = ({ info, steps }) => ({ entity: 'Matriz', investigation: info, steps, events: [], missions: [], next: nextSteps(info, steps), tools: {},
    continues: info.supersedes_id ? state.rows.get(info.supersedes_id).info : null, continued_by: [...state.rows.values()].find((r) => r.info.supersedes_id === info.id)?.info ?? null, newer: newerInvestigation(info, [...state.rows.values()].map((r) => r.info)),
    freshness: { unchecked: [], after_cutoff: state.at && state.at > `${info.as_of}T23:59:59.999Z` ? ['balance_recorded'] : [], steps: steps.map((s) => { const after = state.at && state.at > s.executed_at ? ['balance_recorded'] : []; return { seq: s.seq, premises_changed: false, records_after_step: after, possibly_stale: after.length > 0 }; }) } });
  const facilities = [LINHA, OK].map((fid) => ({ id: fid, name: fid === OK ? 'Equipamentos' : 'Linha sem saldo', provider_id: 'p1', provider_name: 'Banco Carteira', kind: 'term_loan', currency: 'BRL', indexer: 'cdi', spread_pct_year: 2.1, status: 'active', source: 'declared', legal_entity_id: ENT, contract_id: id(30), maturity_on: '2028-03-18', verified_at: `${TODAY}T01:00:00Z`, review_after_days: 90 }));
  const quality = () => buildDataQuality({ today: TODAY, facilities, payments: [], history: null, covenants: [], contracts: [], guarantees: [], sources: [],
    structure: { ladder_status: 'available', operations: facilities.map((f) => { const known = f.id === OK || state.balance; return { facility_id: f.id, operation: f.name, legal_entity_id: ENT, entity: 'Matriz', institution: 'Banco Carteira', contract_id: id(30), contract_version: 1, currency: 'BRL', indexer: 'cdi', indexer_label: 'CDI', outstanding: known ? '1000.00' : null, balance_state: known ? 'known' : 'missing', balance_as_of: known ? `${TODAY}T01:00:00Z` : null, maturity_on: f.maturity_on, schedule_state: known ? 'declared' : 'no_balance' }; }) } });
  await page.route('**/api/finance/**', async (route) => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname.replace('/api/finance/', ''), body = request.postData() ? JSON.parse(request.postData()) : null;
    if (request.method() !== 'GET') calls.push({ path, body });
    const json = (payload, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ ok: status < 400, ...payload }) });
    if (path === 'organizations') return json({ rows: [{ id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }] });
    if (path === 'overview') return json({ organization: { id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }, profile: [], tasks: [], rfqs: [], providers: [], contracts: [], page: { limit: 100, has_more: {} } });
    if (path === 'members') return json({ rows: [{ user_id: 'u1', role, display_name: 'Paula Nogueira' }], viewer_id: 'u1' });
    if (path === 'entities') return json({ rows: [{ id: ENT, legal_name: 'Matriz', status: 'active' }], scope: 'group', can_admin: false });
    if (path === 'data-quality') return json(quality());
    if (records && path === 'economic-scenarios') { calls.asked = url.search; return json({ factors: { clauses: records.clauses } }); }
    if (records && path === 'counterparties') return json({ operations: records.operations });
    if (path === 'portfolio') return json({ facilities, balances: [], guarantees: [], views: {} });
    if (path === 'facility-balances') { state.balance = true; state.day = TODAY; state.at = tick(); return json({ id: id(99) }, 201); }
    const sub = path.replace(/^economic-investigations\/?/, '');
    if (!path.startsWith('economic-investigations')) return json({ rows: [] });
    if (request.method() === 'GET') { const wanted = url.searchParams.get('investigation_id'); return json(wanted ? detail(state.rows.get(wanted)) : { investigations: [...state.rows.values()].map((r) => r.info), objective_kinds: ['debt_service'] }); }
    const row = state.rows.get(body.investigation_id);
    if (sub === 'steps') { if (failPlan && row.steps.length >= 2) return json({ error: 'Fonte indisponível. Tente novamente.', code: 'upstream_unavailable' }, 502); run(row, body.tool, body.args); return json({ version: row.info.version, step: { tool: body.tool, status: 'ok' } }, 201); }
    if (sub === 'transition') { row.info.state = 'consolidated'; row.info.version += 1; row.info.consolidation = { ok: 2, steps: 2 }; return json({ investigation: row.info }); }
    if (sub === 'create') { open(NEW, { as_of: TODAY, supersedes_id: body.supersedes_id }); return json({ created: true, investigation: state.rows.get(NEW).info }, 201); }
    return json({ error: 'x' }, 404);
  });
  await page.goto(`/finance/investigations.html?entidade=${ENT}&investigacao=${INV}`);
  return { calls, state, trail: page.getByTestId('resolution-trail'), panel: page.getByTestId('investigation-gaps') };
}
async function registerBalance(page, panel) {
  await panel.getByRole('button', { name: 'Registrar saldo: Linha sem saldo, saldo' }).click();
  const dialog = page.locator('dialog.drawer');
  await dialog.getByLabel('Saldo devedor').fill('1000');
  await dialog.getByRole('button', { name: 'Registrar fotografia' }).click();
}
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test('completar o dado na investigação, refazer só a análise afetada e ver antes e depois', async ({ page }) => {
  const { calls, trail, panel } = await setup(page);
  await expect(trail.getByRole('heading')).toHaveText('Análises feitas, com lacunas');
  await trail.getByRole('button', { name: 'Completar dados' }).click();
  await expect(panel).toContainText('1 operação desta entidade tem dado que falta');
  await expect(panel).toContainText('Fica fora da dívida total, da concentração e dos cenários.');
  await expect(panel).not.toContainText('Equipamentos');
  expect(await overflow(page)).toBeLessThanOrEqual(1);
  expect(await panel.innerText()).not.toMatch(RAW);
  await registerBalance(page, panel);
  // Gravar relê a investigação no lugar: nada volta à lista, e a próxima ação passa a ser refazer.
  await expect(trail.getByRole('heading')).toHaveText('Há registro novo para usar');
  await expect(trail).toContainText('1 análise foi feita antes de registros novos (saldo).');
  calls.length = 0;
  await trail.getByRole('button', { name: 'Refazer a análise' }).click();
  const redone = page.getByTestId('step-redone');
  await expect(redone).toContainText('Antes, na etapa 2');
  await expect(redone).toContainText('Principal pago: R$ 8.000.000,00 · 1 lacuna');
  await expect(redone).toContainText('Principal pago: R$ 9.000.000,00 · sem lacuna');
  expect(calls.map((c) => [c.body.tool, c.body.args])).toEqual([['plan_investigation', { goal: 'debt_service' }], ['get_debt_service', {}]]);
  await expect(trail.getByRole('heading')).toHaveText('Pronta para concluir');
  await expect(panel).toHaveCount(0);
  expect(await page.locator('#main').innerText()).not.toMatch(RAW);
});

test('registro depois do corte: consolida, abre a continuação com corte de hoje e liga as duas', async ({ page }) => {
  const past = new Date(Date.now() - 8 * 86400000).toISOString().slice(0, 10);
  const { calls, trail, panel } = await setup(page, { asOf: past });
  await trail.getByRole('button', { name: 'Completar dados' }).click();
  await registerBalance(page, panel);
  await expect(trail.getByRole('heading')).toHaveText('Os registros novos ficam fora deste corte');
  await expect(trail.getByRole('button', { name: /Refazer/ })).toHaveCount(0);
  calls.length = 0;
  await trail.getByRole('button', { name: 'Continuar com corte de hoje' }).click();
  const dialog = page.getByRole('dialog', { name: 'Continuar com corte de hoje' });
  await expect(dialog).toContainText('deixa de aceitar etapas');
  await dialog.getByRole('button', { name: 'Consolidar e continuar' }).click();
  await expect(page.locator('.inv-chain')).toContainText('Continua');
  await expect(trail.getByRole('heading')).toHaveText('Pronta para concluir');
  expect(calls.map((c) => c.path.split('/')[1])).toEqual(['transition', 'create', 'steps', 'steps']);
  expect(calls[1].body).toMatchObject({ supersedes_id: INV, objective_kind: 'debt_service', title: 'Compromissos do ano' });
  expect(calls[1].body.as_of, 'o corte é o dia do servidor').toBeUndefined();
  await expect(page).toHaveURL(new RegExp(`investigacao=${NEW}`));
  // Título longo quebra a linha: no celular, a página não passa da largura da tela (o clique cairia fora do botão).
  const chain = page.locator('.inv-chain').getByRole('button');
  await chain.locator('.btn-label').evaluate((node) => { node.dataset.was = node.textContent; node.textContent = 'Compromissos do segundo semestre da matriz e das controladas, corte em 17/12/2026'; });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await chain.locator('.btn-label').evaluate((node) => { node.textContent = node.dataset.was; });
  // A anterior continua consolidada, com o caminho para a continuação.
  await chain.click();
  await expect(page.locator('.inv-chain')).toContainText('Continuada em');
  await expect(trail.getByRole('heading')).toHaveText('Consolidada');
});

test('já há outra igual com corte posterior: a investigação leva a ela em vez de abrir a terceira', async ({ page }) => {
  const past = new Date(Date.now() - 8 * 86400000).toISOString().slice(0, 10);
  const { calls, trail, panel } = await setup(page, { asOf: past, twin: { as_of: TODAY } });
  await trail.getByRole('button', { name: 'Completar dados' }).click();
  await registerBalance(page, panel);
  await expect(trail.getByRole('heading')).toHaveText('Já há uma mais recente');
  await expect(trail).toContainText('Siga por ela; esta fica guardada como está.');
  await expect(trail.getByRole('button', { name: 'Continuar com corte de hoje' })).toHaveCount(0);
  expect(await overflow(page)).toBeLessThanOrEqual(1);
  calls.length = 0;
  await trail.getByRole('button', { name: 'Abrir a mais recente' }).click();
  await expect(page).toHaveURL(new RegExp(`investigacao=${NEW}`));
  await expect(trail.getByRole('heading')).toHaveText('1 análise pronta para executar');
  expect(calls, 'abrir não grava nada').toHaveLength(0);
});

test('falha ao refazer para na primeira e conserva o que já estava gravado', async ({ page }) => {
  const { calls, trail, panel } = await setup(page, { failPlan: true });
  await trail.getByRole('button', { name: 'Completar dados' }).click();
  await registerBalance(page, panel);
  calls.length = 0;
  await trail.getByRole('button', { name: 'Refazer a análise' }).click();
  await expect(page.getByText(/Execução parada na primeira falha/)).toBeVisible();
  expect(calls).toHaveLength(1);
  await expect(trail.getByRole('heading')).toHaveText('Há registro novo para usar');
  await expect(page.locator('.inv-result')).toContainText('R$ 8.000.000,00');
});

test('quem só consulta vê o que falta, sem formulário; recarregar mantém a investigação aberta', async ({ page }) => {
  const { trail, panel } = await setup(page, { role: 'viewer' });
  await expect(trail).toContainText('O próximo passo cabe a quem analisa, gerencia ou administra as finanças do grupo.');
  await trail.getByRole('button', { name: 'Ver o que falta' }).click();
  await expect(panel).toContainText('Nenhum saldo registrado.');
  await expect(panel.getByRole('button', { name: /Registrar/ })).toHaveCount(0);
  await expect(panel).toContainText('Sua conta consulta estes registros, sem alterar.');
  await page.getByRole('button', { name: 'Voltar à lista' }).click();
  await page.getByRole('button', { name: 'Compromissos do ano', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`investigacao=${INV}`));
  await page.reload();
  await expect(trail).toBeVisible();
});

// ARA-58: quem só lê abre a lista e as investigações; o que grava não aparece, e a de um corte passado também abre.
test('quem só consulta lê a investigação de um corte passado e não recebe comando que o servidor recusaria', async ({ page }) => {
  const { calls, trail } = await setup(page, { role: 'viewer', asOf: new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10) });
  await expect(trail.getByRole('heading')).toHaveText('Análises feitas, com lacunas');
  const main = page.locator('#main'), writes = /^(Executar|Informar parâmetros|Planejar|Consolidar|Pausar|Cancelar|Continuar|Propor missão|Abrir investigação|Reexecutar)/;
  await expect(main.getByRole('button', { name: writes })).toHaveCount(0);
  await expect(trail.getByRole('button', { name: 'Ver o que falta' })).toBeVisible();
  await expect(page.locator('.inv-result')).toContainText('R$ 8.000.000,00');
  await main.getByRole('button', { name: 'Voltar à lista' }).click();
  await expect(page.getByTestId('investigation-reader')).toContainText('Você lê as que já existem.');
  await expect(main.getByRole('button', { name: 'Abrir Compromissos do ano' })).toBeVisible();
  await expect(main.getByRole('button', { name: writes })).toHaveCount(0);
  // Link de outra tela que prepara uma investigação nova: sem quem possa abrir, não há o que preparar.
  await page.goto(`/finance/investigations.html?entidade=${ENT}&iniciar=covenants`);
  await expect(page.getByTestId('investigation-reader')).toBeVisible();
  await expect(page.getByTestId('investigation-start')).toHaveCount(0);
  expect(calls).toEqual([]);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

// O corte de "agora" é o dia do registro (UTC). À noite no Brasil ele já é o dia seguinte: com o dia local, o que foi
// gravado naquela noite ficaria fora e o servidor trataria a leitura de hoje como histórica.
test.describe('corte de agora à noite em Brasília', () => {
  test.use({ timezoneId: 'America/Sao_Paulo' });
  const pages = ['investigations', 'economic-center', 'economic-impact', 'twin', 'executive-report'];
  for (const [when, now, cut, told] of [['22h30', '2026-12-24T01:30:00Z', '2026-12-24', true], ['15h', '2026-12-23T18:00:00Z', '2026-12-23', false]]) {
    test(`às ${when} as telas econômicas abrem no dia do registro${told ? ' e dizem por quê' : ''}`, async ({ page }) => {
      await page.clock.setFixedTime(new Date(now));
      await setup(page);
      for (const name of pages) {
        await page.goto(`/finance/${name}.html?entidade=${ENT}`);
        const field = page.getByLabel('Data de corte').first();
        await expect(field, name).toHaveValue(cut);
        await expect(field, name).toHaveAttribute('max', cut);
        await expect(page.getByText('A esta hora o dia de registro é 24 de dez de 2026 (horário universal).'), name).toHaveCount(told ? 1 : 0);
      }
    });
  }
});

test('etapa com valores que não conclui diz o motivo na linha e aceita outros valores', async ({ page }) => {
  const { calls } = await setup(page, { offers: true });
  const step = page.locator(`[data-tool="${OFFERS}"]`), form = step.locator('.eco-params');
  await step.getByRole('button', { name: 'Informar parâmetros' }).click();
  await form.getByLabel('Covenant').fill('Nome errado');
  await form.getByRole('button', { name: 'Registrar comparação' }).click();
  await expect(form).toContainText('Covenant: informe também EBITDA declarado.');
  await form.getByLabel('EBITDA declarado').fill('19.700.000,00');
  await form.getByLabel('Dívida declarada').fill('41.300.000,00');
  await form.getByRole('button', { name: 'Registrar comparação' }).click();
  await expect(step.locator('summary').first()).toContainText('Não há limite de dívida sobre EBITDA ativo com esse título.');
  await expect(step.locator('summary').first()).toContainText('Não concluída');
  await step.getByRole('button', { name: 'Informar outros valores' }).click();
  await form.getByLabel('Covenant').fill('Dívida líquida / EBITDA');
  await form.getByLabel('EBITDA declarado').fill('19.700.000,00');
  await form.getByLabel('Dívida declarada').fill('41.300.000,00');
  await form.getByRole('button', { name: 'Registrar comparação' }).click();
  await expect(step).not.toContainText('Não concluída');
  expect(calls.at(-1).body).toMatchObject({ tool: OFFERS, args: { covenant_title: 'Dívida líquida / EBITDA', ebitda_brl: 19700000, debt_brl: 41300000 } });
  expect(await page.locator('#main').innerText()).not.toMatch(RAW);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('cláusula e operação das etapas vêm do que está registrado; cada conta só oferece o que sabe ler', async ({ page }, info) => {
  const row = (title, form) => ({ title, ids: [title], form, factor: null, debt: form === 'denominator_over_ebitda' ? { net: true, part: 'all', said: 'Dívida líquida', entity: null } : null }), operation = (name, currency, outstanding) => ({ operation: name, currency, outstanding });
  const records = { clauses: [row('Dívida líquida / EBITDA', 'denominator_over_ebitda'), row('Cobertura de juros', 'ebitda_over_denominator'), row('Liquidez corrente', null)],
    operations: [operation('Equipamentos', 'BRL', '8000000.00'), operation('Financiamento em dólar', 'USD', '450000.00'), operation('Linha sem saldo', 'BRL', null)] };
  const { calls } = await setup(page, { offers: true, records });
  const at = (tool) => page.locator(`[data-tool="${tool}"]`), options = (tool, label) => at(tool).getByLabel(label).locator('option');
  await at(OFFERS).getByRole('button', { name: 'Informar parâmetros' }).click();
  await expect(options(OFFERS, /^Covenant/)).toHaveText(['Escolha', 'Dívida líquida / EBITDA']);
  // A quitação lê saldo em reais: operação em dólar ou sem saldo não entra na lista.
  await expect(options(OFFERS, /^Operação quitada/)).toHaveText(['Escolha', 'Equipamentos']);
  await expect(at(OFFERS)).toContainText('Sem escolha: dívida nova.');
  expect(calls.asked).toContain(`legal_entity_id=${ENT}`);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/etapa-clausula-${info.project.name}.png`, fullPage: true });
  await at(OFFERS).getByLabel(/^Covenant/).selectOption('Dívida líquida / EBITDA');
  await at(OFFERS).getByLabel(/^Operação quitada/).selectOption('Equipamentos');
  await at(OFFERS).getByLabel('EBITDA declarado').fill('19.700.000,00');
  // A dívida da cláusula na data de corte da investigação já está na carteira: entra a pedido, menos o caixa que a pessoa informa.
  const asked = [], known = at(OFFERS).getByTestId('registered-debt');
  await page.route('**/api/finance/registered-debt?**', (route) => {
    asked.push(Object.fromEntries(new URL(route.request().url()).searchParams));
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, registry: { on: TODAY, scope: 'group', status: 'complete', movements_read: true, group_level: 0, guarantees: [], missing: [], oldest: TODAY, newest: TODAY,
      currencies: [{ currency: 'BRL', total: '43300000.00', operations: 1 }], operations: [{ facility_id: OK, operation: 'Equipamentos', legal_entity_id: ENT, currency: 'BRL', amount: '43300000.00', balance_as_of: TODAY }] } }) });
  });
  await known.getByRole('button', { name: /^Ver a dívida registrada em/ }).click();
  await known.getByLabel(/^Caixa a descontar/).fill('2.000.000,00');
  await known.getByRole('button', { name: 'Usar a dívida menos o caixa' }).click();
  await expect(at(OFFERS).getByLabel('Dívida declarada')).toHaveValue('41.300.000,00');
  expect(asked).toEqual([{ organization_id: ORG, on: TODAY }]);
  await at(OFFERS).getByRole('button', { name: 'Registrar comparação' }).click();
  await expect.poll(() => calls.at(-1)?.body).toMatchObject({ tool: OFFERS, args: { settles_operation: 'Equipamentos', covenant_title: 'Dívida líquida / EBITDA', ebitda_brl: 19700000, debt_brl: 41300000 } });
  // Sem cláusula de cobertura, a etapa diz isso em vez de pedir um nome.
  records.clauses = records.clauses.filter((clause) => clause.form !== 'ebitda_over_denominator');
  await at(COVERAGE).getByRole('button', { name: 'Informar parâmetros' }).click();
  await expect(at(COVERAGE)).toContainText('Nenhum covenant de cobertura de juros ativo nesta empresa nem no nível do grupo.');
  await expect(at(COVERAGE).getByLabel(/^Covenant/)).toBeDisabled();
  await expect(options(COVERAGE, /^Operação quitada/)).toHaveText(['Escolha', 'Equipamentos', 'Financiamento em dólar', 'Linha sem saldo']);
  expect(await page.locator('#main').innerText()).not.toMatch(RAW);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

test('cobertura de juros com as propostas: pede os valores do período e registra a etapa', async ({ page }) => {
  const { calls } = await setup(page, { offers: true });
  const step = page.locator(`[data-tool="${COVERAGE}"]`), form = step.locator('.eco-params');
  await step.getByRole('button', { name: 'Informar parâmetros' }).click();
  await expect(form).toContainText('Use valores do mesmo período, com a definição do contrato.');
  await form.getByLabel('Covenant').fill('Cobertura de juros');
  await form.getByLabel('EBITDA do período').fill('4.600.000,00');
  await form.getByRole('button', { name: 'Registrar comparação' }).click();
  await expect(form).toContainText('Falta: Despesa financeira do período.');
  await expect(form).toContainText('Falta: Período dos dois valores.');
  await form.getByLabel('Despesa financeira do período').fill('2.000.000,00');
  await form.getByLabel('Período dos dois valores').selectOption('3');
  await form.getByLabel('CDI', { exact: false }).first().fill('14,9');
  await form.getByLabel('Juros da operação quitada no período').fill('100.000,00');
  await form.getByRole('button', { name: 'Registrar comparação' }).click();
  await expect(form).toContainText('informe também Operação quitada.');
  await form.getByLabel('Juros da operação quitada no período').fill('');
  await form.getByRole('button', { name: 'Registrar comparação' }).click();
  await expect.poll(() => calls.at(-1)?.body).toMatchObject({ tool: COVERAGE, args: { covenant_title: 'Cobertura de juros', ebitda_brl: 4600000, interest_expense_brl: 2000000, period_months: 3, cdi_pct: 14.9 } });
  expect(await page.locator('#main').innerText()).not.toMatch(RAW);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});
