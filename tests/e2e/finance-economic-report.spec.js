import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';

// Relatório executivo (ARA-31, ARA-51): a tela desenha o que o servidor montou e a pessoa escolhe o que entra. API simulada,
// valores SINTÉTICOS.
const ORG = '00000000-0000-4000-8000-000000000001';
const ENT = '00000000-0000-4000-8000-0000000000e1';
const ENT2 = '00000000-0000-4000-8000-0000000000e2';
const FAC = '00000000-0000-4000-8000-0000000000f1';
const today = new Date().toISOString().slice(0, 10);
const report = (query) => ({
  model_used: false, version: 'executive-report-v2', scope: query.legal_entity_id ? 'entity' : 'group', scope_label: query.legal_entity_id ? 'Entidade Dois Ltda' : 'Grupo: todas as entidades',
  period: { from: '2026-03-01', to: '2026-05-30', months: Number(query.months) }, period_label: `Recorte de ${query.months} meses`, as_of_label: '30/05/2026', generated_at: '30/05/2026, 10:00',
  headline: [
    { section: 'divida', label: 'Dívida registrada', value: 'R$ 8.000.000,00', hint: '1 de 2 operações com saldo' }, { section: 'vencimentos', label: 'Vence em 90 dias', value: 'R$ 500.000,00', hint: 'só principal' },
    { section: 'covenants', label: 'Cláusulas fora do limite', value: '1 de 2', hint: null, tone: 'danger' }, { section: 'custos', label: 'Custo pago no período', value: 'R$ 47.110,24', hint: 'parcial: há componente não informado' }, { section: 'decisoes', label: 'Decisões pendentes', value: '1', hint: null }
  ],
  attention: [{ section: 'covenants', tone: 'danger', text: 'Cobertura de juros está fora do limite: 1,8x, com limite ≥ 2x.', record: null, href: null }, { section: 'custos', tone: 'info', text: '1 parcela paga com principal diferente do cronograma.', record: null, href: '/finance/spend.html' }],
  sections: [
    { key: 'divida', heading: 'Dívida registrada', metrics: [{ title: 'Saldo registrado', basis: 'declarado', items: [{ label: 'Saldo em BRL', value: 'R$ 8.000.000,00', hint: '1 de 2 operações com saldo' }] }], tables: [
      { title: 'Saldo em BRL por indexador', basis: 'declarado', visual: 'shares', columns: [{ key: 'label', label: 'Indexador' }, { key: 'value', label: 'Saldo' }, { key: 'share', label: 'Participação' }], rows: [{ label: 'CDI', value: 'R$ 6.000.000,00', share: '75%', share_bps: 7500 }, { label: 'IPCA', value: 'R$ 2.000.000,00', share: '25%', share_bps: 2500 }] },
      { title: 'Operações', basis: 'declarado', columns: [{ key: 'operation', label: 'Operação', main: true }, { key: 'institution', label: 'Instituição', fold: '' }, { key: 'maturity', label: 'Vencimento final', narrow: 'vence em' }, { key: 'outstanding', label: 'Saldo', align: 'end' }], rows: [{ operation: 'CCB Alfa', institution: 'Banco Um', maturity: '15/10/2027', outstanding: 'R$ 8.000.000,00', record: `operacao:${FAC}` }, { operation: 'Linha Beta', institution: 'Banco Dois', maturity: 'Não informado', outstanding: 'Sem saldo registrado' }] }
    ], list: ['Fora do total por falta de saldo: Linha Beta.'] },
    { key: 'garantias', heading: 'Garantias', metrics: [{ title: 'Valor comprometido', basis: 'declarado', items: [{ label: 'Comprometido em BRL', value: 'R$ 2.750.000,00', hint: '1 garantia' }] }], tables: [{ title: 'Garantias e a dívida que cobrem', basis: 'declarado',
      columns: [{ key: 'title', label: 'Garantia', main: true }, { key: 'kind', label: 'Tipo', fold: '' }, { key: 'debt', label: 'Dívida que cobre', fold: 'cobre' }, { key: 'until', label: 'Vale até', narrow: 'até' }, { key: 'amount', label: 'Comprometido', align: 'end' }],
      rows: [{ title: 'Equipamentos financiados da unidade', kind: 'Alienação fiduciária', debt: 'Giro CDI', until: '15/10/2027', amount: 'R$ 2.750.000,00', record: `operacao:${FAC}` }] }], list: ['O Arandu mostra o vínculo e as datas. Se a garantia é suficiente, dizem a avaliação e o contrato.'] },
    { key: 'vencimentos', heading: 'Vencimentos', charts: [{ title: 'Principal por mês em BRL', basis: 'declarado', unit: 'BRL', series: [{ label: 'Principal', points: [{ x: '2026-06', y: 500000 }, { x: '2026-07', y: null }, { x: '2026-08', y: 250000 }] }], note: 'Parcelas do cronograma.' }] },
    { key: 'covenants', heading: 'Covenants e obrigações', tables: [{ title: 'Cláusulas acompanhadas', basis: 'declarado', columns: [{ key: 'title', label: 'Cláusula', main: true }, { key: 'measured', label: 'Última medição', align: 'end' }, { key: 'limit', label: 'Limite', align: 'end' }, { key: 'room', label: 'Folga', align: 'end' }, { key: 'due', label: 'Prazo', align: 'end' }], rows: [{ title: 'Cobertura de juros', measured: '1,8x', limit: '≥ 2x', room: '0,2x fora', due: '24/10/2026', tone: 'danger' }] }] },
    { key: 'custos', heading: 'Custo pago', state: 'empty', text: 'Nenhum pagamento lançado no período nem no anterior.' },
    { key: 'mudancas', heading: 'O que mudou', text: 'Nenhuma mudança material do CDI registrada.' },
    { key: 'decisoes', heading: 'Decisões e ações', state: 'unread', text: 'As missões não puderam ser lidas agora; o que está pendente não foi verificado.' },
    { key: 'cenarios', heading: 'Cenários guardados', tables: [{ title: 'Giro: amortizar ou alongar', basis: 'simulado', columns: [{ key: 'effect', label: 'Efeito', main: true }, { key: 'base', label: 'Base', align: 'end' }, { key: 'c0', label: 'Amortizar', align: 'end' }], rows: [{ effect: 'Caixa em 12 meses', base: 'R$ 8.540.179,67', c0: 'R$ 8.405.134,75' }] }] },
    { key: 'dados', heading: 'O que falta registrar', list: ['Covenants: 1 pendência.'] }
  ],
  method: { key: 'metodo', heading: 'Como este relatório foi feito', list: ['Nenhum modelo de IA participa.'] }
});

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
      if (failFirst && calls.length === 1) { status = 503; data = { error: 'Fonte indisponível.' }; } else data = report(calls.at(-1));
    }
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ ok: status === 200, ...data }) });
  });
  return calls;
}
const sections = (page) => page.getByTestId('periodic-report').locator('[data-section]').evaluateAll((nodes) => nodes.map((node) => node.dataset.section));
/** No celular os ajustes ficam recolhidos. */
async function openSettings(page) {
  const settings = page.locator('.rep-settings');
  if (!(await settings.evaluate((node) => node.open))) await settings.locator('summary').click();
}

test('relatório: o link da Central só tem destino quando a empresa é conhecida', async ({ page }) => {
  await setup(page);
  // O HTML inicial reserva o lugar do botão, sem destino: antes, um clique cedo abria o relatório do grupo inteiro.
  expect(await (await page.request.get('/finance/economic-center.html')).text()).not.toContain('executive-report.html');
  let release; const held = new Promise((done) => { release = done; });
  await page.route('**/api/finance/entities?**', async (route) => { await held; await route.fallback(); });
  await page.goto('/finance/economic-center.html');
  const action = page.locator('.page-actions a', { hasText: 'Relatório executivo' });
  await expect(action).toBeVisible();
  await expect(action).not.toHaveAttribute('href');
  release();
  await expect(action).toHaveAttribute('href', new RegExp(`entidade=${ENT}`));
});

test('relatório: abre pronto a partir da Central, no recorte da entidade, legível e dentro da tela', async ({ page }) => {
  const calls = await setup(page);
  await page.goto(`/finance/economic-center.html?entidade=${ENT2}`);
  await page.getByRole('link', { name: 'Relatório executivo' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Relatório executivo' })).toBeVisible();
  const paper = page.getByTestId('periodic-report');
  await expect(paper).toContainText('Entidade Dois Ltda');
  expect(calls).toEqual([{ organization_id: ORG, legal_entity_id: ENT2, as_of: today, months: '3' }]);
  // Modelo da diretoria por padrão: só as seções dele, e a abertura fala só delas.
  expect(await sections(page)).toEqual(['divida', 'garantias', 'vencimentos', 'covenants', 'decisoes']);
  await expect(paper).toContainText('Cobertura de juros está fora do limite');
  await expect(paper).not.toContainText('Custo pago no período');
  await expect(paper).not.toContainText('parcela paga com principal diferente');
  await expect(paper.locator('[data-section=decisoes]')).toHaveAttribute('data-state', 'unread');
  await expect(paper.getByRole('link', { name: 'CCB Alfa' })).toBeVisible();
  const row = paper.getByRole('row', { name: /CCB Alfa/ });
  await expect(row).toContainText('Banco Um');
  await expect(row).toContainText('15/10/2027');
  expect(await paper.innerText()).not.toMatch(/undefined|null|\d{4}-\d{2}-\d{2}|[0-9a-f]{8}-[0-9a-f]{4}-/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  // Nenhuma tabela é cortada: tudo o que ela tem cabe na largura do documento.
  expect(await paper.locator('.table-scroll').evaluateAll((nodes) => nodes.filter((node) => node.scrollWidth > node.clientWidth + 1).length)).toBe(0);
});

test('relatório: trocar seções não lê de novo; trocar período ou entidade lê, e o endereço guarda o recorte', async ({ page }) => {
  const calls = await setup(page);
  await page.goto('/finance/executive-report.html?entidade=grupo');
  await expect(page.getByTestId('periodic-report')).toContainText('Grupo: todas as entidades');
  expect(calls).toEqual([{ organization_id: ORG, as_of: today, months: '3' }]);
  await openSettings(page);
  await page.getByRole('button', { name: 'Completo' }).click();
  expect(await sections(page)).toEqual(['divida', 'garantias', 'vencimentos', 'covenants', 'custos', 'mudancas', 'decisoes', 'cenarios', 'dados']);
  await expect(page.locator('[data-section=cenarios]')).toContainText('Simulado');
  for (const name of ['Vencimentos', 'O que mudou']) await page.getByRole('checkbox', { name }).uncheck();
  expect(await sections(page)).toEqual(['divida', 'garantias', 'covenants', 'custos', 'decisoes', 'cenarios', 'dados']);
  await expect(page.locator('.rep-models [aria-pressed=true]')).toHaveCount(0);
  expect(calls).toHaveLength(1);
  await page.getByRole('button', { name: '12 meses' }).click();
  await expect(page.getByTestId('periodic-report')).toContainText('Recorte de 12 meses');
  await page.getByLabel('Entidade', { exact: true }).selectOption(ENT2);
  await expect(page.getByTestId('periodic-report')).toContainText('Entidade Dois Ltda');
  expect(calls.slice(1)).toEqual([{ organization_id: ORG, as_of: today, months: '12' }, { organization_id: ORG, legal_entity_id: ENT2, as_of: today, months: '12' }]);
  // Reabrir o endereço devolve o mesmo documento.
  await page.reload();
  await expect(page.getByTestId('periodic-report')).toContainText('Recorte de 12 meses');
  expect(await sections(page)).toEqual(['divida', 'garantias', 'covenants', 'custos', 'decisoes', 'cenarios', 'dados']);
  expect(calls.at(-1)).toEqual({ organization_id: ORG, legal_entity_id: ENT2, as_of: today, months: '12' });
});

test('relatório: arquivo sai com o que está à vista; a nota entra no documento e não no endereço', async ({ page }) => {
  await setup(page);
  await page.goto('/finance/executive-report.html?entidade=grupo&secoes=divida');
  await expect(page.getByTestId('periodic-report')).toBeVisible();
  await openSettings(page);
  await page.getByLabel('Nota de abertura').fill('Conferir com a tesouraria.');
  await expect(page.getByTestId('periodic-report')).toContainText('Conferir com a tesouraria.');
  expect(page.url()).not.toContain('tesouraria');
  const save = async (name) => {
    await page.getByRole('button', { name: 'Baixar o relatório' }).click();
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name }).click()]);
    return { name: file.suggestedFilename(), text: await readFile(await file.path(), 'utf8') };
  };
  const csv = await save('Planilha (CSV)');
  expect(csv.name).toBe('relatorio-executivo-2026-05-30.csv');
  expect(csv.text).toContain('CCB Alfa');
  expect(csv.text).not.toContain('Cobertura de juros');
  const markdown = await save('Texto (Markdown)');
  expect(markdown.name).toBe('relatorio-executivo-2026-05-30.md');
  expect(markdown.text).toContain('Conferir com a tesouraria.');
  expect(markdown.text).not.toContain('Cobertura de juros');
});

test('relatório: falha é recuperável e a impressão leva só o documento', async ({ page }) => {
  const calls = await setup(page, { failFirst: true });
  await page.goto('/finance/executive-report.html');
  await expect(page.locator('#main')).toContainText('Não foi possível montar o relatório');
  await expect(page.getByRole('button', { name: 'Imprimir ou salvar PDF' })).toBeDisabled();
  await page.getByRole('button', { name: /Tentar/ }).click();
  await expect(page.getByTestId('periodic-report')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Imprimir ou salvar PDF' })).toBeEnabled();
  expect(calls).toHaveLength(2);
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('button', { name: 'Imprimir ou salvar PDF' })).toBeHidden();
  await expect(page.locator('.rep-settings')).toBeHidden();
  await expect(page.getByTestId('periodic-report')).toBeVisible();
  // No papel e no celular, o valor não quebra entre o símbolo e o número, em tabela nem em frase.
  expect(await page.getByTestId('periodic-report').evaluate((node) => /(R\$|US\$) \d/.test(node.textContent))).toBe(false);
  await expect(page.getByTestId('periodic-report')).toContainText('R$ 8.000.000,00');
});
