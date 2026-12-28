import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { buildFinancialCalendar } from '../../lib/finance/financial-calendar.mjs';

// Calendário financeiro. API simulada com a mesma composição do servidor; as fontes e o escopo estão em tests/unit/portfolio/financial-calendar-api.test.mjs.
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ORG = id(1), MATRIZ = id(2), FILIAL = id(3), OP = id(10);
const names = new Map([[MATRIZ, 'Matriz'], [FILIAL, 'Filial']]);
const entry = (on, amount, basis = 'schedule', operation = 'Capital de giro') => ({ facility_id: OP, operation, entity: 'Matriz', due_on: on, amount, basis });
const structure = { ladder_status: 'available', operations: [{ facility_id: id(12), operation: 'Linha sem extrato', currency: 'BRL', outstanding: null }],
  by_currency: [{ currency: 'BRL', ladder: { unallocated: [], buckets: [{ entries: [entry('2027-01-15', '800000.00'), entry('2027-03-18', '6000000.00', 'final_maturity', 'Linha vigente'), entry('2027-05-15', '800000.00'), entry('2027-07-15', '800000.00')] }] } },
    { currency: 'USD', ladder: { unallocated: [], buckets: [{ entries: [{ ...entry('2027-02-10', '500000.00'), operation: 'Trade finance' }] }] } }] };
const sources = {
  covenants: [{ id: id(40), title: 'Dívida líquida / EBITDA', kind: 'financial_covenant', legal_entity_id: MATRIZ, due_on: '2026-12-03', facts: { status: 'awaiting_data', has_data: false } }],
  waivers: [], guarantees: [], approvals: [], rfqs: [],
  contracts: [{ id: id(30), title: null, provider_name: 'Banco Atlas', status: 'active', ends_on: '2027-03-18', renewal_notice_days: 60, legal_entity_id: null }],
  tasks: Array.from({ length: 4 }, (_, i) => ({ id: id(60 + i), title: `Conferir extrato ${i + 1}`, due_on: `2027-01-1${i}`, legal_entity_id: FILIAL }))
};

async function setup(page, { fail = false, missing = null, operations = [], role = 'finance_manager', above = null, contracts = sources.contracts, over = {} } = {}) {
  const calls = [], state = { fail };
  await page.route('**/api/finance/**', async (route) => {
    const url = new URL(route.request().url()), path = url.pathname.replace('/api/finance/', ''), q = url.searchParams;
    const json = (payload, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ ok: status < 400, ...payload }) });
    if (path === 'organizations') return json({ rows: [{ id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }] });
    if (path === 'overview') return json({ organization: { id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }, profile: [], tasks: [], rfqs: [], providers: [], contracts: [] });
    if (path === 'members') return json({ rows: [{ user_id: 'u1', role, display_name: 'Paula Nogueira' }], viewer_id: 'u1' });
    if (path === 'entities') return json({ rows: [...names].map(([key, legal_name]) => ({ id: key, legal_name })), scope: 'group', can_admin: false, base_currency: 'BRL' });
    if (path === 'economic-twin/calendar') {
      calls.push(q.toString());
      if (state.fail) return json({ error: 'Fonte indisponível' }, 502);
      return json({ scope: 'group', ...buildFinancialCalendar({ asOf: '2026-12-23', months: Number(q.get('months')), structure: { ...structure, group_level: q.get('legal_entity_id') ? above : null, operations: [...structure.operations, ...operations], ...over }, entityNames: names, sources: { ...sources, contracts, ...(missing ? { [missing]: null } : {}) } }) });
    }
    return json({ rows: [] });
  });
  return { calls, state };
}
const groupOf = (page, name) => page.getByRole('region', { name, exact: true });

test('régua escolhe o mês, as somas não misturam moedas e o endereço guarda o recorte', async ({ page }) => {
  await setup(page);
  await page.goto('/finance/calendar.html');
  await expect(page.getByTestId('endings-unread')).toHaveCount(0);
  const late = groupOf(page, 'Prazo vencido');
  await expect(late.getByRole('listitem')).toHaveCount(1);
  await expect(late).toContainText('Covenant · Matriz · Sem dados registrados · desde 03 de dez de 2026');
  await expect(groupOf(page, 'janeiro de 2027')).toContainText('R$ 800.000,00 de principal');
  await expect(groupOf(page, 'maio de 2027')).toHaveCount(0);
  await page.getByRole('button', { name: 'Ver mais 2 meses' }).click();
  await expect(groupOf(page, 'maio de 2027')).toBeVisible();
  const march = page.getByRole('button', { name: /^março de 2027: R\$\s6\.000\.000,00 de principal, 2 itens$/ });
  await march.click();
  await expect(page).toHaveURL('/finance/calendar.html?mes=2027-03');
  await expect(march).toHaveAttribute('aria-pressed', 'true');
  await expect(march).toBeFocused();
  await expect(late).toHaveCount(0);
  await expect(groupOf(page, 'março de 2027').getByRole('listitem')).toHaveCount(2);
  await expect(groupOf(page, 'março de 2027')).toContainText('Vencimento final · Matriz');
  // Mês sem nada não é escolhível e diz por quê a quem usa leitor de tela.
  await expect(page.getByRole('button', { name: 'abril de 2027: sem principal registrado, 0 itens' })).toBeDisabled();
  await page.reload();
  await expect(groupOf(page, 'março de 2027')).toBeVisible();
  await page.getByRole('button', { name: 'Ver todos os meses' }).click();
  await expect(page).toHaveURL('/finance/calendar.html');
  const side = page.getByRole('complementary', { name: 'Resumo do período' });
  await expect(side).toContainText('R$ 8.400.000,00');
  await expect(side).toContainText('US$ 500.000,00');
  await expect(side).toContainText('Linha sem extratosem saldo registrado');
  await page.getByRole('button', { name: 'USD', exact: true }).click();
  await expect(page.getByRole('button', { name: /^fevereiro de 2027: US\$\s500\.000,00 de principal/ })).toBeVisible();
  expect(await page.locator('main').innerText()).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-|\d{4}-\d{2}-\d{2}|undefined|null/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('prazos da equipe ficam recolhidos ao lado dos compromissos; o filtro mostra só o tipo pedido', async ({ page }) => {
  await setup(page);
  await page.goto('/finance/calendar.html');
  const january = groupOf(page, 'janeiro de 2027');
  await expect(january.getByText('Conferir extrato 1')).toBeHidden();
  await january.getByText('4 prazos da equipe').click();
  await expect(january.getByText('Conferir extrato 1')).toBeVisible();
  await page.getByRole('button', { name: /^Trabalho da equipe/ }).click();
  await expect(page).toHaveURL('/finance/calendar.html?tipo=work');
  await expect(january.getByRole('listitem')).toHaveCount(4);
  await expect(january).not.toContainText('Capital de giro');
  await expect(page.getByRole('button', { name: /^janeiro de 2027: sem principal registrado, 4 itens/ })).toBeVisible();
});

test('fonte que falhou é dita; erro da leitura inteira permite tentar de novo; entidade e período vão ao servidor', async ({ page }) => {
  const { calls, state } = await setup(page, { missing: 'tasks', fail: true, contracts: [{ ...sources.contracts[0], endings_unread: true }] });
  await page.goto('/finance/calendar.html');
  await expect(page.getByText('Não foi possível montar o calendário')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Levar para a agenda' })).toBeHidden();
  state.fail = false;
  await page.getByRole('button', { name: 'Tentar novamente' }).click();
  await expect(page.getByTestId('calendar-unread')).toHaveText('Não foi possível ler: tarefas. O calendário está incompleto.');
  await expect(page.getByTestId('endings-unread')).toContainText('algum pode aparecer pedindo renovação sem precisar');
  await page.getByRole('combobox', { name: 'Entidade' }).selectOption(MATRIZ);
  await expect.poll(() => calls.at(-1)).toContain(`legal_entity_id=${MATRIZ}`);
  await page.getByRole('combobox', { name: 'Período' }).selectOption('3');
  await expect.poll(() => calls.at(-1)).toContain('months=3');
  await expect(page).toHaveURL(new RegExp(`entidade=${MATRIZ}.*periodo=3`));
  await expect(page.getByRole('group', { name: 'Escolher o mês' }).getByRole('button')).toHaveCount(3);
  await expect(page.getByRole('link', { name: 'Simular o saldo de caixa' })).toHaveAttribute('href', `/finance/economic-impact.html?entidade=${MATRIZ}&cenario=liquidity`);
});

test('arquivo de agenda leva só o recorte da tela, com os mesmos textos', async ({ page }) => {
  await setup(page);
  await page.goto('/finance/calendar.html?mes=2027-03&tipo=principal');
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Levar para a agenda' }).click()]);
  expect(file.suggestedFilename()).toBe('calendario-financeiro-2026-12-23.ics');
  const text = (await readFile(await file.path(), 'utf8')).replace(/\r\n /g, '');
  expect(text.match(/BEGIN:VEVENT/g)).toHaveLength(1);
  expect(text).toContain('SUMMARY:Vencimento final: Linha vigente');
  expect(text).toMatch(/DESCRIPTION:R\$\s6\.000\.000\\,00 de principal\\, sem juros\\nMatriz/);
});

test('operação sem cronograma que vence depois do período: o total sai como parcial e a tela leva ao cadastro', async ({ page }) => {
  const fleet = { facility_id: id(15), operation: 'Financiamento de frota', currency: 'BRL', outstanding: '980000.00', maturity_on: '2029-09-15', maturity_only: true };
  await setup(page, { operations: [fleet] });
  await page.goto('/finance/calendar.html');
  await expect(page.getByText('Total parcial: 1 operação sem cronograma e 1 sem saldo registrado.')).toBeVisible();
  const block = page.locator('.rail-block', { has: page.getByRole('heading', { name: 'Sem cronograma' }) });
  await expect(block).toContainText('Parcela que vença antes dele não está no calendário.');
  await expect(block).toContainText(/Financiamento de frota\s*R\$\s980\.000,00, vence em 15 de set de 2029/);
  await expect(block.getByRole('link', { name: 'Registrar cronograma: Financiamento de frota' })).toHaveAttribute('href', `/finance/portfolio.html?acao=registrar-cronograma#facility-${id(15)}`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('contratada que ainda não começou: o início tem data no calendário, sem valor somado ao que a empresa paga', async ({ page }) => {
  await setup(page, { operations: [{ facility_id: id(16), operation: 'Empréstimo novo', entity: 'Matriz', currency: 'BRL', outstanding: null, balance_state: 'not_started', starts_on: '2027-01-14' }] });
  await page.goto('/finance/calendar.html');
  const month = groupOf(page, 'janeiro de 2027'), row = month.getByRole('listitem').filter({ hasText: 'Empréstimo novo' });
  await expect(row).toContainText('Início da operação · Matriz · Registre o saldo quando o valor for liberado');
  await expect(row).not.toContainText('R$');
  await expect(month).toContainText('R$ 800.000,00 de principal');
  // A operação sem saldo continua fora do calendário; a que ainda não começou, não.
  const outside = page.locator('.rail-block', { has: page.getByRole('heading', { name: 'Fora do calendário' }) });
  await expect(outside).toContainText('Linha sem extrato');
  await expect(outside).not.toContainText('Empréstimo novo');
});

test('quem só lê vê o aviso sem a ação; sem operação nessa situação o aviso não existe', async ({ page }) => {
  await setup(page, { role: 'viewer', operations: [{ facility_id: id(15), operation: 'Financiamento de frota', currency: 'BRL', outstanding: '980000.00', maturity_on: '2029-09-15', maturity_only: true }] });
  await page.goto('/finance/calendar.html');
  await expect(page.getByRole('heading', { name: 'Sem cronograma' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Registrar cronograma/ })).toHaveCount(0);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await setup(page);
  await page.goto('/finance/calendar.html?periodo=6');
  await expect(groupOf(page, 'janeiro de 2027')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Sem cronograma' })).toHaveCount(0);
  await expect(page.getByText('Total parcial: 1 operação sem saldo registrado.')).toBeVisible();
});

test('saldo anterior a parcelas vencidas: sem data nenhuma, a tela não diz que nada vence e leva aos saldos', async ({ page }) => {
  const left = ['Giro Alfa', 'Giro Beta'].map((operation, i) => ({ facility_id: id(17 + i), operation, amount: '100000.00', reason: 'há parcelas vencidas depois do último saldo: atualize o saldo' }));
  await setup(page, { over: { operations: [], by_currency: [{ currency: 'BRL', ladder: { buckets: [], unallocated: left } }] } });
  await page.goto('/finance/calendar.html');
  await expect(page.getByText('Não dá para dizer quanto vence no período: 2 operações com o saldo a atualizar.')).toBeVisible();
  await expect(page.getByText('Nenhum principal registrado no período.')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Atualizar saldos' })).toHaveAttribute('href', /acao=atualizar-saldos/);
});

test('empresa: prazo e dívida do grupo não somem; o prazo vem marcado e a dívida fica fora dos totais', async ({ page }) => {
  await setup(page, { above: { operations: 1, without_balance: 0, totals: [{ currency: 'BRL', outstanding: '6000000.00' }] } });
  await page.goto('/finance/calendar.html?entidade=grupo');
  await expect(page.locator('.cal-card')).toBeVisible();
  await expect(page.getByTestId('group-level-debt')).toHaveCount(0);
  await page.goto(`/finance/calendar.html?entidade=${MATRIZ}`);
  await expect(page.getByTestId('group-level-debt')).toContainText(/1 operação no nível do grupo.*R\$\s6\.000\.000,00 de saldo\./);
  await expect(page.locator('.cal-row').filter({ hasText: 'Contrato com Banco Atlas' }).first()).toContainText('Nível de grupo');
});
