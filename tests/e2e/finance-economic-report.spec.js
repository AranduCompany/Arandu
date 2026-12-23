import { test, expect } from '@playwright/test';

// Relatório executivo periódico (ARA-31): a tela desenha o que o servidor montou. API simulada, valores SINTÉTICOS.
const ORG = '00000000-0000-4000-8000-000000000001';
const ENT = '00000000-0000-4000-8000-0000000000e1';
const ENT2 = '00000000-0000-4000-8000-0000000000e2';
const today = new Date().toISOString().slice(0, 10);
const REPORT = {
  model_used: false, title: 'Relatório executivo periódico', entity: 'Entidade Teste Ltda', period: { from: '2026-03-01', to: '2026-05-30', days: 90 },
  markdown: '# Relatório executivo periódico\n', csv: '"secao"\r\n',
  sections: [
    { heading: 'Objetivo', text: 'Mostrar o que mudou.' },
    { heading: 'Resumo do período', list: ['Período: 01/03/2026 a 30/05/2026.', 'Mudanças materiais do CDI: 1 evento.', 'Decisões pendentes hoje: 1 missão.'] },
    { heading: 'O que mudou no período', list: ['10/05/2026: mudança material do CDI; de 14,15% para 15,00% ao ano.'] },
    { heading: 'Situação da dívida', metrics: [{ title: 'Saldo registrado', basis: 'declarado', items: [{ label: 'BRL', value: 'R$ 4.000.000,00' }] }] },
    { heading: 'Calendário de compromissos', tables: [{ title: 'Principal por mês', basis: 'declarado', columns: [{ key: 'm', label: 'Mês' }, { key: 'v', label: 'Principal', align: 'end' }], rows: [{ m: '2026-06', v: 'R$ 500.000,00' }] }] },
    { heading: 'Covenants', text: 'Sem registro suficiente para esta seção. O motivo está em Limitações.' },
    { heading: 'Decisões pendentes', list: ['Aguardando decisão: Rever CCB Alfa.'] },
    { heading: 'Limitações', list: ['Compromissos futuros: caixa disponível não registrado'] }
  ]
};

async function setup(page, { failFirst = false } = {}) {
  const calls = [];
  await page.route('**/api/finance/**', async (route) => {
    const url = new URL(route.request().url()); const path = url.pathname.replace('/api/finance/', '');
    let status = 200, data = { rows: [] };
    if (path === 'organizations') data = { rows: [{ id: ORG, kind: 'BUYER', legal_name: 'Empresa Teste Ltda' }] };
    if (path === 'overview') data = { organization: { id: ORG, kind: 'BUYER', legal_name: 'Empresa Teste Ltda' }, providers: [], contracts: [], rfqs: [], tasks: [] };
    if (path === 'members') data = { rows: [{ user_id: 'u1', role: 'admin' }], viewer_id: 'u1' };
    if (path === 'entities') data = { rows: [{ id: ENT, name: 'Entidade Teste', legal_name: 'Entidade Teste Ltda', status: 'active' }, { id: ENT2, name: 'Entidade Dois', legal_name: 'Entidade Dois Ltda', status: 'active' }], scope: 'group', can_admin: true, base_currency: 'BRL' };
    if (path === 'economic-report') {
      calls.push(Object.fromEntries(url.searchParams));
      if (failFirst && calls.length === 1) { status = 503; data = { error: 'Fonte indisponível.' }; } else data = REPORT;
    }
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ ok: status === 200, ...data }) });
  });
  return calls;
}

test('relatório: só gera a pedido, mostra seções legíveis e baixa os mesmos dados', async ({ page }) => {
  const calls = await setup(page);
  // A Central é a porta de entrada: o relatório não ocupa item de menu e herda a entidade.
  await page.goto(`/finance/economic-center.html?entidade=${ENT2}`);
  await expect(page.getByRole('link', { name: 'Relatório executivo' })).toHaveAttribute('href', new RegExp(`entidade=${ENT2}$`));
  await page.locator('select[name=legal_entity_id]').selectOption(ENT);
  await page.getByRole('link', { name: 'Relatório executivo' }).click();
  await expect(page.getByLabel('Entidade', { exact: true })).toHaveValue(ENT);
  await expect(page.getByRole('heading', { level: 1, name: 'Relatório executivo' })).toBeVisible();
  expect(calls).toHaveLength(0);
  await page.getByRole('button', { name: 'Gerar relatório' }).click();
  const report = page.getByTestId('periodic-report');
  await expect(report).toContainText('de 14,15% para 15,00% ao ano');
  expect(calls[0]).toEqual({ organization_id: ORG, legal_entity_id: ENT, as_of: today, period_days: '90' });
  await expect(report.getByRole('row', { name: /jun\/2026/ })).toContainText('R$ 500.000,00');
  await expect(report).toContainText('caixa disponível não registrado');
  // No celular o cabeçalho da tabela some: cada valor leva o nome da coluna.
  await expect(report.locator('td').nth(1)).toHaveAttribute('data-label', 'Principal');
  const text = await report.innerText();
  expect(text).not.toMatch(/undefined|null|\d{4}-\d{2}-\d{2}|[0-9a-f]{8}-[0-9a-f]{4}-/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  const [file] = await Promise.all([page.waitForEvent('download'), report.getByRole('button', { name: 'Baixar planilha (CSV)' }).click()]);
  expect(file.suggestedFilename()).toBe('relatorio-executivo-2026-05-30.csv');
  await page.getByLabel('Entidade', { exact: true }).selectOption(ENT2);
  await expect(page.getByTestId('periodic-report')).toHaveCount(0);
  await expect(page.locator('#main')).toContainText('Gere o relatório para o novo recorte.');
});

test('relatório: falha é recuperável e a impressão esconde os controles', async ({ page }) => {
  const calls = await setup(page, { failFirst: true });
  await page.goto('/finance/executive-report.html');
  await page.getByRole('button', { name: 'Gerar relatório' }).click();
  await expect(page.locator('#main')).toContainText('Não foi possível montar o relatório');
  await page.getByRole('button', { name: /Tentar/ }).click();
  await expect(page.getByTestId('periodic-report')).toBeVisible();
  expect(calls).toHaveLength(2);
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('button', { name: 'Gerar relatório' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Baixar texto' })).toBeHidden();
  await expect(page.getByTestId('periodic-report')).toBeVisible();
});
