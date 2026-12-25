import { test, expect } from '@playwright/test';
import { classifySchedules, inspectScheduleFile, readScheduleRows } from '../../lib/finance/schedule-import.mjs';
import { declaredDebtSchedule } from '../../lib/finance/debt-intelligence.mjs';

// Importação de cronogramas. A API é simulada, mas a leitura e a classificação são as do servidor (mesmo módulo).
// Contrato da rota e gravação: tests/unit/portfolio/schedule-import.test.mjs.
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ORG = id(1), ENT = id(2), BANK = id(3), GIRO = id(10), FROTA = id(11);
const day = (months) => { const now = new Date(); return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + months, 15)).toISOString().slice(0, 10); };
const br = (iso) => iso.split('-').reverse().join('/');
const FILE = ['Contrato;Vencimento;Amortização', `CCB 10;${br(day(1))};2.000.000,00`, `CCB 10;${br(day(2))};1.000.000,00`, `FROTA-9;${br(day(1))};50.000,00`, 'FROTA-9;31/02/2030;50.000,00'].join('\n');

async function setup(page, { role = 'finance_manager', semLeitura = false } = {}) {
  const calls = [];
  const entity = { id: ENT, kind: 'legal_entity', parent_id: null, legal_name: 'Vitta Teste S.A.', short_name: 'Vitta', status: 'active', currency: 'BRL' };
  const facility = (key, name, extra = {}) => ({ id: key, name, kind: 'term_loan', provider_id: BANK, provider_name: 'Banco Sintético', legal_entity_id: ENT, currency: 'BRL', status: 'active', schedule_version: 0, source: 'import', principal_amount: 3000000, approved_limit: null, ...extra });
  const db = {
    facilities: [facility(GIRO, 'Capital de giro', { source_reference: 'Contrato CCB 10' }), facility(FROTA, 'Renovação de frota', { schedule_version: 1 })], providers: [{ id: BANK, name: 'Banco Sintético', kind: 'bank', status: 'active' }],
    balances: [{ facility_id: GIRO, as_of: day(-1), recorded_at: `${day(-1)}T10:00:00Z`, outstanding_amount: '3000000.00', source: 'import' }],
    repayments: [{ facility_id: FROTA, schedule_version: 1, due_on: day(3), principal_amount: '100000.00' }]
  };
  const preview = (body) => {
    const parsed = readScheduleRows({ ...body, format: body.file.format, bytes: Buffer.from(body.file.content_base64, 'base64') });
    const out = classifySchedules(parsed.rows, { ...db, facility_map: body.facility_map, default_facility: body.facility_id ?? null });
    const stats = {}; for (const row of out.operations) stats[row.state] = (stats[row.state] || 0) + 1;
    return { ...out, stats, row_count: parsed.rows.length, facilities: db.facilities, fingerprint: `fp-${db.repayments.length}` };
  };
  await page.route('**/api/finance/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace('/api/finance/', '');
    const body = request.postData() ? JSON.parse(request.postData()) : null;
    calls.push({ method: request.method(), path, body });
    const json = (payload, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
    if (path === 'organizations') return json({ ok: true, rows: [{ id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }] });
    if (path === 'overview') return json({ ok: true, organization: { id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }, profile: [], tasks: [], rfqs: [], contracts: [], providers: db.providers });
    if (path === 'members') return json({ ok: true, rows: [{ user_id: 'u1', role, display_name: 'Paula Nogueira' }], viewer_id: 'u1' });
    if (path === 'entities') return json({ ok: true, rows: [entity], scope: 'group', can_admin: false, base_currency: 'BRL' });
    if (path === 'portfolio') return json({ ok: true, facilities: db.facilities, balances: db.balances, guarantees: [], views: { currencies: [], guarantees: [], refinancing_windows: [], review_due: [], definitions: {} }, debt: { currencies: [], definitions: {} }, debt_schedule: declaredDebtSchedule(db), boundary: 'Valores registrados.' });
    if (path === 'facility-schedule' && semLeitura) return json({ ok: true, rows: [] });
    if (path === 'facility-schedule') {
      const target = db.facilities.find((item) => item.id === new URL(request.url()).searchParams.get('facility_id'));
      return json({ ok: true, version: target.schedule_version, items: db.repayments.filter((item) => item.facility_id === target.id && item.schedule_version === target.schedule_version), balance: db.balances.find((item) => item.facility_id === target.id) ?? null });
    }
    if (path === 'schedule-imports/inspect') return json({ ok: true, inspection: inspectScheduleFile({ format: body.file.format, delimiter: body.delimiter, bytes: Buffer.from(body.file.content_base64, 'base64') }) });
    if (path === 'schedule-imports/preview') return json({ ok: true, preview: preview(body) });
    if (path === 'schedule-imports/confirm') {
      const rows = preview(body).operations.filter((row) => body.selected_facilities.includes(row.facility_id)).map((row) => {
        const target = db.facilities.find((item) => item.id === row.facility_id);
        target.schedule_version += 1;
        db.repayments.push(...row.items.map((item) => ({ ...item, facility_id: target.id, schedule_version: target.schedule_version })));
        return { facility_id: target.id, name: target.name, state: 'recorded', version: target.schedule_version };
      });
      return json({ ok: true, rows, recorded: rows.length, failed: 0, unknown: 0 });
    }
    return json({ ok: true, rows: [] });
  });
  return calls;
}
const upload = (dialog, text = FILE) => dialog.getByLabel(/^Arquivo/).setInputFiles({ name: 'cronogramas.csv', mimeType: 'text/csv', buffer: Buffer.from(text) });
const noInternals = (text) => { expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/i); expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}/); };

test('da planilha ao calendário: agrupa por contrato, confere com o saldo e segura a operação com problema', async ({ page }, info) => {
  const calls = await setup(page);
  await page.goto('/finance/portfolio.html?acao=importar-cronogramas');
  const dialog = page.getByRole('dialog', { name: 'Importar cronogramas de amortização' });
  await upload(dialog);
  await dialog.getByRole('button', { name: 'Ler planilha' }).click();
  await expect(dialog.locator('[data-field="principal_amount"]')).toHaveValue('Amortização');
  await dialog.getByRole('button', { name: 'Gerar prévia' }).click();

  const giro = dialog.getByRole('row', { name: /Capital de giro/ });
  await expect(giro).toContainText('Novo cronograma');
  await expect(giro).toContainText('R$ 3.000.000,00');
  await expect(giro).toContainText('As parcelas futuras somam o saldo.');
  // "FROTA-9" não é contrato nem nome cadastrado: a pessoa diz qual operação é.
  const unresolved = dialog.getByRole('region', { name: 'Contratos não reconhecidos' });
  await unresolved.getByLabel(/FROTA-9/).selectOption(FROTA);
  await unresolved.getByRole('button', { name: 'Aplicar e atualizar prévia' }).click();
  const frota = dialog.getByRole('row', { name: /Renovação de frota/ });
  await expect(frota).toContainText('Linha 5, Vencimento: Data inválida');
  await expect(frota).toContainText('Nada desta operação será gravado');
  await expect(dialog.getByLabel('Registrar cronograma de Renovação de frota')).toBeDisabled();
  noInternals(await dialog.innerText());
  expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  // `.table-card` corta o que passa da largura: a conferência com o saldo precisa caber inteira.
  expect(await dialog.locator('.table-card').evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/cronograma-${info.project.name}.png` });
  expect(calls.some((c) => c.path.endsWith('/confirm'))).toBe(false);

  await dialog.getByRole('button', { name: 'Registrar cronogramas' }).click();
  await page.getByRole('dialog', { name: /Registrar 1 cronograma/ }).getByRole('button', { name: 'Registrar', exact: true }).click();
  await expect(dialog.getByRole('status').filter({ hasText: '1 cronograma registrado' })).toBeVisible();
  expect(calls.find((c) => c.path.endsWith('/confirm')).body).toMatchObject({ confirmation: true, selected_facilities: [GIRO], facility_map: { '|frota-9': FROTA } });
  await expect(dialog.getByRole('link', { name: 'Ver vencimentos' })).toHaveAttribute('href', `/finance/twin.html?entidade=${ENT}#vencimentos`);
  await dialog.getByRole('button', { name: 'Fechar painel' }).click();
  await expect(page.locator('#main')).toContainText('R$ 2.000.000,00');
});

test('a partir da operação: planilha sem contrato e substituição só entra se a pessoa marcar', async ({ page }) => {
  const calls = await setup(page);
  await page.goto('/finance/portfolio.html');
  await page.getByRole('button', { name: 'Renovação de frota', exact: true }).click();
  await page.getByRole('dialog', { name: 'Renovação de frota' }).getByRole('button', { name: 'Registrar cronograma' }).click();
  await page.getByRole('dialog', { name: 'Cronograma de Renovação de frota' }).getByRole('button', { name: 'Importar de uma planilha' }).click();
  const dialog = page.getByRole('dialog', { name: 'Importar cronogramas de amortização' });
  await upload(dialog, `Data;Principal\n${br(day(4))};80.000,00`);
  await dialog.getByRole('button', { name: 'Ler planilha' }).click();
  await expect(dialog.getByLabel('Operação das linhas sem contrato')).toHaveValue(FROTA);
  await dialog.getByRole('button', { name: 'Gerar prévia' }).click();
  const row = dialog.getByRole('row', { name: /Renovação de frota/ });
  await expect(row).toContainText('Substitui o atual');
  await expect(row).toContainText('O atual tem 1 parcela e soma R$ 100.000,00');
  await expect(row).toContainText('Sem saldo registrado');
  await expect(dialog.getByRole('button', { name: 'Registrar cronogramas' })).toBeDisabled();
  await dialog.getByLabel('Registrar cronograma de Renovação de frota').check();
  await dialog.getByRole('button', { name: 'Registrar cronogramas' }).click();
  const confirm = page.getByRole('dialog', { name: /Registrar 1 cronograma/ });
  await expect(confirm).toContainText('1 cronograma atual será substituído');
  await confirm.getByRole('button', { name: 'Registrar', exact: true }).click();
  await expect(dialog).toContainText('ainda fora do calendário');
  expect(calls.find((c) => c.path.endsWith('/confirm')).body.facility_id).toBe(FROTA);
});

test('cronograma atual ilegível: a tela diz, não abre lista que o substituiria e mantém o caminho da planilha', async ({ page }) => {
  const calls = await setup(page, { semLeitura: true });
  await page.goto('/finance/portfolio.html');
  await page.getByRole('button', { name: 'Renovação de frota', exact: true }).click();
  await page.getByRole('dialog', { name: 'Renovação de frota' }).getByRole('button', { name: 'Registrar cronograma' }).click();
  const form = page.getByRole('dialog', { name: 'Cronograma de Renovação de frota' });
  await expect(form.getByText('Não foi possível carregar')).toBeVisible();
  await expect(form.getByLabel('Vencimento da parcela')).toHaveCount(0);
  await form.getByRole('button', { name: 'Importar de uma planilha' }).click();
  await expect(page.getByRole('dialog', { name: 'Importar cronogramas de amortização' })).toBeVisible();
  expect(calls.filter((c) => c.path === 'facility-schedule' && c.method === 'POST')).toHaveLength(0);
});

test('sem permissão de registro não há importação', async ({ page }) => {
  await setup(page, { role: 'viewer' });
  await page.goto('/finance/portfolio.html?acao=importar-cronogramas');
  await page.getByRole('tab', { name: 'Vencimentos' }).click();
  await expect(page.getByRole('heading', { name: 'Principal declarado por mês' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Importar cronogramas' })).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
