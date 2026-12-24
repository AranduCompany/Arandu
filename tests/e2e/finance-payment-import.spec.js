import { test, expect } from '@playwright/test';
import { classifyPayments, inspectPaymentFile, paymentImportTotals, readPaymentRows } from '../../lib/finance/payment-import.mjs';

// Importação de pagamentos por planilha. A API é simulada, mas a leitura, a comparação com o que já foi lançado e com o
// cronograma são as do servidor (mesmo módulo). Contrato da rota e gravação: tests/unit/portfolio/payment-import.test.mjs.
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ORG = id(1), ENT = id(2), BANK = id(3), GIRO = id(201), MACHINES = id(202);
const TODAY = '2026-12-24';
const PAID = { id: id(500), facility_id: GIRO, entry_kind: 'payment', reverses_payment_id: null, competence: '2026-10-01', paid_on: '2026-10-15', currency: 'BRL', principal_amount: '100000.00', interest_amount: '9000.00',
  monetary_correction_amount: null, fees_amount: null, charges_amount: null, source_type: 'manual', source_reference: 'Extrato', verification_status: 'verified' };
const FILE = ['Contrato;Data do pagamento;Competência;Principal;Juros;Total',
  'CCB 10;15/10/2026;10/2026;100.000,00;9.000,00;109.000,00',
  'CCB 10;16/11/2026;11/2026;80.000,00;8.500,00;88.500,00',
  'FN-0077;10/11/2026;;25.000,00;;',
  'CCB 10;15/12/2026;12/2026;;;108.000,00'].join('\n');

async function setup(page, { role = 'finance_manager' } = {}) {
  const calls = [];
  const facility = (key, name, reference) => ({ id: key, provider_id: BANK, provider_name: 'Banco Sintético', name, kind: 'working_capital', legal_entity_id: ENT, currency: 'BRL', status: 'active', indexer: 'cdi', schedule_version: 1, source_reference: reference });
  const db = { providers: [{ id: BANK, name: 'Banco Sintético', kind: 'bank', status: 'active' }], facilities: [facility(GIRO, 'Capital de giro', 'Contrato CCB 10'), facility(MACHINES, 'Financiamento de máquinas', 'Contrato FN-77')], payments: [PAID],
    repayments: [['2026-10-15', '100000.00'], ['2026-11-15', '100000.00']].map(([due_on, principal_amount]) => ({ facility_id: GIRO, schedule_version: 1, due_on, principal_amount })) };
  const entity = { id: ENT, kind: 'legal_entity', parent_id: null, legal_name: 'Vitta Teste S.A.', short_name: 'Vitta', status: 'active', currency: 'BRL' };
  const preview = (body) => {
    const parsed = readPaymentRows({ ...body, format: body.file.format, bytes: Buffer.from(body.file.content_base64, 'base64'), today: TODAY });
    const { rows, unresolved, schedule } = classifyPayments(parsed.rows, { ...db, facility_map: body.facility_map, default_facility: body.facility_id ?? null, source_type: body.source_type, file_name: body.file.name, today: TODAY });
    const stats = {}; for (const row of rows) stats[row.state] = (stats[row.state] || 0) + 1;
    return { rows, unresolved, schedule, stats, totals: paymentImportTotals(rows), facilities: db.facilities, fingerprint: `fp-${JSON.stringify(body.facility_map)}` };
  };
  await page.route('**/api/finance/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace('/api/finance/', '');
    const body = request.postData() ? JSON.parse(request.postData()) : null;
    calls.push({ path, body });
    const json = (payload, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
    if (path === 'organizations') return json({ ok: true, rows: [{ id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }] });
    if (path === 'overview') return json({ ok: true, organization: { id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }, profile: [], tasks: [], rfqs: [], contracts: [], providers: db.providers });
    if (path === 'members') return json({ ok: true, rows: [{ user_id: 'u1', role, display_name: 'Paula Nogueira' }], viewer_id: 'u1' });
    if (path === 'entities') return json({ ok: true, rows: [entity], scope: 'group', can_admin: false, base_currency: 'BRL' });
    if (path === 'portfolio') return json({ ok: true, facilities: db.facilities, balances: [], repayments: [], guarantees: [], views: { currencies: [], guarantees: [], refinancing_windows: [], review_due: [], definitions: {} }, debt: { currencies: [] } });
    if (path === 'payment-imports/inspect') return json({ ok: true, inspection: inspectPaymentFile({ format: body.file.format, delimiter: body.delimiter, bytes: Buffer.from(body.file.content_base64, 'base64') }) });
    if (path === 'payment-imports/preview') return json({ ok: true, preview: preview(body) });
    if (path === 'payment-imports/confirm') {
      const rows = preview(body).rows.filter((row) => body.selected_lines.includes(row.line)).map((row) => ({ line: row.line, facility_id: row.facility_id, name: row.name, state: 'recorded', payment_id: id(700 + row.line) }));
      return json({ ok: true, rows, recorded: rows.length, failed: 0, unknown: 0 });
    }
    return json({ ok: true, rows: [] });
  });
  return calls;
}
const upload = (dialog, text = FILE, name = 'pagamentos.csv') => dialog.getByLabel(/^Arquivo/).setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });

test('da planilha aos lançamentos: já lançado, parcela abaixo do cronograma, contrato a reconhecer e linha só com o total', async ({ page }) => {
  const calls = await setup(page);
  await page.goto('/finance/portfolio.html?acao=importar-pagamentos');
  const dialog = page.getByRole('dialog', { name: 'Importar pagamentos de uma planilha' });
  await upload(dialog);
  await dialog.getByRole('button', { name: 'Ler planilha' }).click();
  await expect(dialog.locator('[data-field="interest_amount"]')).toHaveValue('Juros');
  await dialog.getByLabel('De onde veio a planilha').selectOption({ label: 'Extrato bancário' });
  await dialog.getByRole('button', { name: 'Gerar prévia' }).click();

  const line = (n) => dialog.locator(`tr[data-line="${n}"]`);
  await expect(line(2)).toContainText('Já lançado');
  await expect(line(3)).toContainText('Pagamento novo');
  await expect(line(3)).toContainText('Novembro de 2026');
  await expect(line(3)).toContainText(/Principal R\$\s20\.000,00 abaixo do cronograma, que prevê R\$\s100\.000,00\./);
  await expect(line(4)).toContainText('Operação não reconhecida');
  await expect(line(4)).toContainText('pela regra da planilha');
  await expect(line(5)).toContainText('Total: A linha traz só o total: separe o que é principal e o que é juros.');
  await expect(dialog.getByLabel('Lançar linha 5')).toBeDisabled();
  await expect(dialog).toContainText('não indica, por si, cobrança indevida nem atraso');

  const unknown = dialog.getByRole('region', { name: 'Contratos não reconhecidos' });
  await unknown.getByLabel('FN-0077').selectOption({ label: 'Financiamento de máquinas · Banco Sintético' });
  await unknown.getByRole('button', { name: 'Aplicar e atualizar prévia' }).click();
  await expect(unknown).toHaveCount(0);
  await expect(line(4)).toContainText('A operação não tem cronograma registrado.');
  await expect(dialog.getByRole('region', { name: 'Totais para conferência' })).toContainText(/BRL, 3 pagamentos: principal R\$\s205\.000,00, juros R\$\s17\.500,00 em 2\./);
  expect(calls.some((c) => c.path.endsWith('/confirm'))).toBe(false);

  await dialog.getByRole('button', { name: 'Lançar pagamentos' }).click();
  await page.getByRole('dialog', { name: 'Lançar 2 pagamentos?' }).getByRole('button', { name: 'Lançar', exact: true }).click();
  await expect(dialog.getByRole('status').filter({ hasText: '2 pagamentos lançados' })).toBeVisible();
  await expect(dialog).toContainText('Falta outra pessoa conferir com o comprovante');
  await expect(dialog.getByRole('link', { name: 'Capital de giro' })).toBeVisible();
  expect(calls.find((c) => c.path.endsWith('/confirm')).body).toMatchObject({ confirmation: true, source_type: 'bank_statement', selected_lines: [3, 4] });
});

test('sem coluna de contrato ou de valor, a prévia não é gerada', async ({ page }) => {
  const calls = await setup(page);
  await page.goto('/finance/portfolio.html?acao=importar-pagamentos');
  const dialog = page.getByRole('dialog', { name: 'Importar pagamentos de uma planilha' });
  await upload(dialog, 'Data;Principal\n10/11/2026;25.000,00');
  await dialog.getByRole('button', { name: 'Ler planilha' }).click();
  await dialog.getByRole('button', { name: 'Gerar prévia' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Relacione a coluna do contrato ou escolha a operação da planilha.');
  await dialog.getByLabel(/^Operação das linhas sem contrato/).selectOption({ label: 'Financiamento de máquinas · Banco Sintético' });
  await dialog.locator('[data-field="principal_amount"]').selectOption('');
  await dialog.getByRole('button', { name: 'Gerar prévia' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Relacione ao menos um valor pago');
  expect(calls.some((c) => c.path.endsWith('/preview'))).toBe(false);
  await dialog.locator('[data-field="principal_amount"]').selectOption('Principal');
  await dialog.getByRole('button', { name: 'Gerar prévia' }).click();
  await expect(dialog.locator('tr[data-line="2"]')).toContainText('Financiamento de máquinas');
});

test('quem só consulta não vê a importação de pagamentos', async ({ page }) => {
  await setup(page, { role: 'viewer' });
  await page.goto('/finance/portfolio.html?acao=importar-pagamentos');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Importar pagamentos de uma planilha' })).toHaveCount(0);
  await expect(page.locator('[data-intent="importar-pagamentos"]')).toHaveCount(0);
});
