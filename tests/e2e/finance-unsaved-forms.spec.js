import { test, expect } from '@playwright/test';
import { portfolioViews } from '../../lib/finance/portfolio.mjs';

// Formulário em painel não perde o que a pessoa digitou (ARA-34): fechar por Esc, clique fora, X ou Cancelar pergunta antes,
// só quando há algo não gravado. A regra é uma só, em `drawer()` (finance/src/ui.js).
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ORG = id(1), BANK = id(2), LOAN = id(3);
const LOAN_ROW = { id: LOAN, name: 'Capital de giro', provider_id: BANK, provider_name: 'Banco Sintético', legal_entity_id: null, contract_id: null, kind: 'term_loan', currency: 'BRL', status: 'active',
  indexer: 'cdi', spread_pct_year: 2.1, principal_amount: 1000000, source: 'declared', review_after_days: 90, schedule_version: 0 };

async function setup(page) {
  const sent = [];
  await page.route('**/api/finance/**', (route) => {
    const request = route.request(), path = new URL(request.url()).pathname.replace('/api/finance/', '');
    const json = (payload) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, ...payload }) });
    if (request.method() === 'POST') { sent.push(path); return path.endsWith('/inspect') ? json({ inspection: { row_count: 1, columns: ['Nome', 'Banco', 'Principal'], mapping: { name: 'Nome', provider: 'Banco', principal_amount: 'Principal' }, reading: {} } }) : json({ id: LOAN }); }
    if (path === 'organizations') return json({ rows: [{ id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }] });
    if (path === 'overview') return json({ organization: { id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }, profile: [], tasks: [], rfqs: [], providers: [{ id: BANK, name: 'Banco Sintético' }], contracts: [] });
    if (path === 'members') return json({ rows: [{ user_id: 'u1', role: 'finance_manager', display_name: 'Paula Nogueira' }], viewer_id: 'u1' });
    if (path === 'entities') return json({ rows: [], scope: 'group' });
    if (path === 'portfolio') return json({ facilities: [LOAN_ROW], balances: [], guarantees: [], views: portfolioViews({ facilities: [LOAN_ROW], providers: [{ id: BANK, name: 'Banco Sintético' }], today: '2026-12-23' }) });
    return json({ rows: [] });
  });
  return sent;
}
const ask = (page) => page.getByRole('dialog', { name: 'Descartar o que foi preenchido?' });

test('painel preenchido pergunta antes de fechar; sem alteração, ou com o valor de volta, fecha direto', async ({ page }) => {
  const sent = await setup(page);
  await page.goto(`/finance/portfolio.html?acao=completar-operacao#facility-${LOAN}`);
  const dialog = page.getByRole('dialog', { name: 'Editar operação' }), name = dialog.getByLabel('Nome');
  // Só abrir e olhar não prende ninguém.
  await expect(name).toHaveValue('Capital de giro');
  await name.click();
  await name.fill('Capital de giro 2027');
  await page.keyboard.press('Escape');
  await expect(ask(page)).toContainText('O que você preencheu e ainda não gravou será perdido.');
  // A saída segura vem com o foco: Enter ou Esc não apagam nada.
  await expect(ask(page).getByRole('button', { name: 'Continuar preenchendo' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(ask(page)).toHaveCount(0);
  await expect(name).toHaveValue('Capital de giro 2027');
  for (const leave of [() => dialog.getByRole('button', { name: 'Fechar painel' }).click(), () => dialog.getByRole('button', { name: 'Cancelar' }).click()]) {
    await leave();
    await ask(page).getByRole('button', { name: 'Continuar preenchendo' }).click();
    await expect(name).toHaveValue('Capital de giro 2027');
  }
  // Voltou ao que era: não há o que perder.
  await name.fill('Capital de giro');
  await dialog.getByRole('button', { name: 'Cancelar' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(ask(page)).toHaveCount(0);
  expect(sent).toEqual([]);
});

test('descartar fecha sem gravar; salvar fecha sem perguntar', async ({ page }) => {
  const sent = await setup(page);
  await page.goto(`/finance/portfolio.html?acao=completar-operacao#facility-${LOAN}`);
  const dialog = page.getByRole('dialog', { name: 'Editar operação' });
  await dialog.getByLabel('Indexador').selectOption('ipca');
  await page.keyboard.press('Escape');
  await ask(page).getByRole('button', { name: 'Descartar' }).click();
  await expect(dialog).toHaveCount(0);
  expect(sent).toEqual([]);
  await page.goto(`/finance/portfolio.html?acao=completar-operacao&de=novo#facility-${LOAN}`);
  await dialog.getByLabel('Nome').fill('Linha renovada');
  await dialog.getByRole('button', { name: 'Salvar' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(ask(page)).toHaveCount(0);
  expect(sent).toEqual(['facilities']);
});

test('planilha lida e não gravada: sair pergunta; antes de ler o arquivo, não', async ({ page }) => {
  await setup(page);
  await page.goto('/finance/portfolio.html?acao=importar-dividas');
  const dialog = page.getByRole('dialog', { name: 'Importar dívidas de uma planilha' });
  await expect(dialog.getByRole('button', { name: 'Ler planilha' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.goto('/finance/portfolio.html?acao=importar-dividas&de=novo');
  await dialog.locator('input[type=file]').setInputFiles({ name: 'dividas.csv', mimeType: 'text/csv', buffer: Buffer.from('Nome;Banco;Principal\nGiro;Banco Sintético;1000000\n') });
  await dialog.getByRole('button', { name: 'Ler planilha' }).click();
  await expect(dialog).toContainText('dividas.csv');
  await page.keyboard.press('Escape');
  const leave = page.getByRole('dialog', { name: 'Sair da importação?' });
  await expect(leave).toContainText('nada foi gravado');
  await leave.getByRole('button', { name: 'Continuar preenchendo' }).click();
  await expect(leave).toHaveCount(0);
  await expect(dialog).toContainText('dividas.csv');
  await page.keyboard.press('Escape');
  await leave.getByRole('button', { name: 'Descartar' }).click();
  await expect(dialog).toHaveCount(0);
});
