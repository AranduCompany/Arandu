import { test, expect } from '@playwright/test';
import { classifyFacilityRows, facilityImportTotals, facilityReference, inspectFacilityFile, readFacilityRows } from '../../lib/finance/facility-import.mjs';

// Importação de dívidas por planilha. A API é simulada, mas a leitura e a classificação são as do servidor (mesmo módulo),
// então a jornada mostra os estados reais. Contrato da rota e gravação: tests/unit/portfolio/facility-import.test.mjs.
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ORG = id(1); const ENT = id(2); const BANK = id(3);
const HEADER = 'Contrato;Operação;Banco;Tipo;Principal;Indexador;Spread;Vencimento;Saldo devedor;Data do saldo';
const FILE = [HEADER,
  'CCB 10/2026;Capital de giro;Banco Sintético;CCB;9.600.000,00;CDI;2,35%;15/06/2028;8.000.000,50;30/11/2026',
  'FN-77;Financiamento de máquinas;Banco Novo;Financiamento;3.000.000,00;Prefixado;;31/02/2029;;'].join('\n');

async function setup(page, { role = 'finance_manager', confirm = null } = {}) {
  const calls = [];
  const db = { providers: [{ id: BANK, name: 'Banco Sintético', kind: 'bank', status: 'active' }], facilities: [], balances: [] };
  const entity = { id: ENT, kind: 'legal_entity', parent_id: null, legal_name: 'Vitta Teste S.A.', short_name: 'Vitta', status: 'active', currency: 'BRL' };
  const preview = (body) => {
    const parsed = readFacilityRows({ ...body, format: body.file.format, bytes: Buffer.from(body.file.content_base64, 'base64') });
    const { rows, unresolved_providers } = classifyFacilityRows(parsed.rows, { ...db, entities: [entity], provider_map: body.provider_map, default_entity: body.defaults.legal_entity_id ?? null });
    const stats = {}; for (const row of rows) stats[row.state] = (stats[row.state] || 0) + 1;
    return { rows, unresolved_providers, stats, totals: facilityImportTotals(rows), fingerprint: `fp-${db.facilities.length}-${JSON.stringify(body.provider_map)}` };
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
    if (path === 'portfolio') return json({ ok: true, facilities: [], balances: [], repayments: [], guarantees: [], views: { currencies: [], guarantees: [], refinancing_windows: [], review_due: [], definitions: {} }, debt: { currencies: [] } });
    if (path === 'providers' && body) { const row = { id: id(50 + db.providers.length), name: body.name, kind: body.kind, status: 'active' }; db.providers.push(row); return json({ ok: true, id: row.id, row }, 201); }
    if (path === 'facility-imports/inspect') return json({ ok: true, inspection: inspectFacilityFile({ format: body.file.format, delimiter: body.delimiter, bytes: Buffer.from(body.file.content_base64, 'base64') }) });
    if (path === 'facility-imports/preview') return json({ ok: true, preview: preview(body) });
    if (path === 'facility-imports/confirm') {
      const forced = confirm?.(); if (forced) return json(forced.body, forced.status);
      const rows = preview(body).rows.filter((row) => body.selected_lines.includes(row.line)).map((row) => {
        const facility = { id: id(100 + row.line), ...row.values, source_reference: facilityReference(row.values.contract_number) };
        db.facilities.push(facility); db.balances.push({ facility_id: facility.id, as_of: row.values.balance_as_of, outstanding_amount: row.values.outstanding_amount });
        return { line: row.line, name: row.values.name, state: 'imported', facility_id: facility.id };
      });
      return json({ ok: true, rows, imported: rows.length, balances: 0, failed: 0, unknown: 0, without_balance: 0 });
    }
    return json({ ok: true, rows: [] });
  });
  return calls;
}
const upload = (dialog, text = FILE, name = 'dividas.csv') => dialog.getByLabel(/^Arquivo/).setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });

test('primeira carteira: da planilha à posição econômica, com prévia e instituição nova', async ({ page }) => {
  const calls = await setup(page);
  const started = Date.now();
  await page.goto('/finance/portfolio.html?acao=importar-dividas');
  const dialog = page.getByRole('dialog', { name: 'Importar dívidas de uma planilha' });
  await upload(dialog);
  await dialog.getByRole('button', { name: 'Ler planilha' }).click();
  // Colunas de nome conhecido já vêm relacionadas; a planilha não tem moeda nem empresa, e a tela diz o que será usado.
  await expect(dialog.locator('[data-field="outstanding_amount"]')).toHaveValue('Saldo devedor');
  await expect(dialog.getByLabel(/^Moeda das linhas sem moeda/)).toHaveValue('BRL');
  await expect(dialog.getByLabel(/^Empresa das linhas sem empresa/)).toHaveValue(ENT);
  await dialog.getByRole('button', { name: 'Gerar prévia' }).click();

  const first = dialog.locator('tr[data-line="2"]');
  await expect(first).toContainText('Nova operação');
  await expect(first).toContainText('CDI + 2,35% a.a.');
  await expect(first).toContainText('8.000.000,50');
  const second = dialog.locator('tr[data-line="3"]');
  await expect(second).toContainText('Com problema');
  await expect(second).toContainText('Vencimento: Data inválida');
  await expect(second).toContainText('Não informado');
  await expect(dialog.getByLabel('Registrar linha 3')).toBeDisabled();
  await expect(dialog.getByRole('region', { name: 'Totais para conferência' })).toContainText('BRL: saldo devedor de');
  expect(calls.some((c) => c.path.endsWith('/confirm') || c.path === 'providers')).toBe(false);

  const providers = dialog.getByRole('region', { name: 'Instituições sem cadastro' });
  await providers.getByLabel('Banco Novo').selectOption('new:bank');
  await providers.getByRole('button', { name: 'Aplicar e atualizar prévia' }).click();
  await expect(providers).toHaveCount(0);
  expect(calls.find((c) => c.path === 'providers').body).toMatchObject({ name: 'Banco Novo', kind: 'bank' });

  await dialog.getByRole('button', { name: 'Registrar operações' }).click();
  await page.getByRole('dialog', { name: /Registrar 1 linha/ }).getByRole('button', { name: 'Registrar', exact: true }).click();
  await expect(dialog.getByRole('status').filter({ hasText: '1 operação registrada' })).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'Ver posição econômica' })).toHaveAttribute('href', `/finance/twin.html?entidade=${ENT}`);
  expect(calls.find((c) => c.path.endsWith('/confirm')).body).toMatchObject({ confirmation: true, selected_lines: [2] });
  // Medida da automação (não é promessa de uso): vai para o relatório do teste.
  test.info().annotations.push({ type: 'tempo até o primeiro resultado (automação)', description: `${Date.now() - started} ms` });
});

test('arquivo inválido e coluna obrigatória param antes de gravar; falha sem resposta manda conferir', async ({ page }) => {
  const calls = await setup(page, { confirm: () => ({ status: 502, body: { ok: false } }) });
  await page.goto('/finance/portfolio.html?acao=importar-dividas');
  const dialog = page.getByRole('dialog', { name: 'Importar dívidas de uma planilha' });
  await dialog.getByRole('button', { name: 'Ler planilha' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Escolha um arquivo');
  await upload(dialog, 'x', 'dividas.pdf');
  await dialog.getByRole('button', { name: 'Ler planilha' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Formato não suportado');
  expect(calls.filter((c) => c.path.startsWith('facility-imports'))).toHaveLength(0);
  await upload(dialog, FILE.split('\n').slice(0, 2).join('\n'));
  await dialog.getByRole('button', { name: 'Ler planilha' }).click();
  await dialog.locator('[data-field="provider"]').selectOption('');
  await dialog.getByRole('button', { name: 'Gerar prévia' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Escolha a coluna de: Instituição');
  await dialog.locator('[data-field="provider"]').selectOption('Banco');
  await dialog.getByRole('button', { name: 'Gerar prévia' }).click();
  await dialog.getByRole('button', { name: 'Registrar operações' }).click();
  await page.getByRole('dialog', { name: /Registrar 1 linha/ }).getByRole('button', { name: 'Registrar', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('Gere a prévia de novo');
});

test('quem só consulta não vê a importação', async ({ page }) => {
  await setup(page, { role: 'viewer' });
  await page.goto('/finance/portfolio.html');
  await expect(page.getByText('Nenhuma facility registrada')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Importar planilha' })).toHaveCount(0);
});
