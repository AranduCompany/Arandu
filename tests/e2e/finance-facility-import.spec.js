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

async function setup(page, { role = 'finance_manager', confirm = null, facilities = [], balances = [], others = [] } = {}) {
  const calls = [];
  const db = { providers: [{ id: BANK, name: 'Banco Sintético', kind: 'bank', status: 'active' }], facilities: [...facilities], balances: [...balances] };
  const entity = { id: ENT, kind: 'legal_entity', parent_id: null, legal_name: 'Vitta Teste S.A.', short_name: 'Vitta', status: 'active', currency: 'BRL' };
  const preview = (body) => {
    const parsed = readFacilityRows({ ...body, format: body.file.format, bytes: Buffer.from(body.file.content_base64, 'base64') });
    const { rows, unresolved_providers, absent } = classifyFacilityRows(parsed.rows, { ...db, entities: [entity], provider_map: body.provider_map, facility_map: body.facility_map, default_entity: body.defaults.legal_entity_id ?? null });
    const stats = {}; for (const row of rows) stats[row.state] = (stats[row.state] || 0) + 1;
    return { rows, unresolved_providers, absent, stats, totals: facilityImportTotals(rows), fingerprint: `fp-${db.facilities.length}-${JSON.stringify(body.provider_map)}` };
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
    if (path === 'entities') return json({ ok: true, rows: [entity, ...others], scope: 'group', can_admin: false, base_currency: 'BRL' });
    if (path === 'portfolio') return json({ ok: true, facilities: others.length ? db.facilities : [], balances: [], repayments: [], guarantees: [], views: { currencies: [], guarantees: [], refinancing_windows: [], review_due: [], definitions: {} }, debt: { currencies: [] } });
    if (path === 'providers' && body) { const row = { id: id(50 + db.providers.length), name: body.name, kind: body.kind, status: 'active' }; db.providers.push(row); return json({ ok: true, id: row.id, row }, 201); }
    if (path === 'facility-imports/inspect') return json({ ok: true, inspection: inspectFacilityFile({ format: body.file.format, delimiter: body.delimiter, bytes: Buffer.from(body.file.content_base64, 'base64') }) });
    if (path === 'facility-imports/preview') return json({ ok: true, preview: preview(body) });
    if (path === 'facility-imports/confirm') {
      const forced = confirm?.(); if (forced) return json(forced.body, forced.status);
      if (body.updates) {
        const rows = [...body.selected_lines, ...Object.keys(body.updates).map(Number)].map((number) => preview(body).rows.find((row) => row.line === number))
          .map((row) => ({ line: row.line, name: row.values.name, facility_id: row.facility_id, state: { update: 'updated', schedule: 'schedule_recorded' }[body.updates[row.line]] ?? 'balance_recorded', ...(row.schedule && !row.schedule.missing && !row.schedule.kept && body.updates[row.line] !== 'balance' ? { schedule: 'recorded' } : {}) }));
        const count = (state) => rows.filter((row) => row.state === state).length;
        return json({ ok: true, rows, imported: 0, updated: count('updated'), balances: count('balance_recorded'), schedules: rows.filter((row) => row.schedule).length, failed: 0, unknown: 0, without_balance: 0 });
      }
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

test('arquivo como o Excel e o banco exportam: título, acentos antigos, vírgula e "CDI + 2,35% a.a." entram, e a tela diz o que ajustou', async ({ page }) => {
  const calls = await setup(page);
  await page.goto('/finance/portfolio.html');
  await page.getByRole('button', { name: 'Importar planilha' }).first().click();
  const dialog = page.getByRole('dialog');
  const text = ['Posição de contratos', 'Contrato,Operação,Banco,Tipo,Principal,Indexador,Vencimento,Saldo devedor,Data do saldo',
    'CCB 10/2026,Capital de giro São Paulo,Banco Sintético,CCB,"9.600.000,00","CDI + 2,35% a.a.",15/06/2028,"8.000.000,50",30/11/2026',
    'CCB 11/2026,Giro 2,Banco Sintético,CCB,"1.000.000,00",110% do CDI,15/06/2028,-,'].join('\r\n');
  await dialog.getByLabel(/^Arquivo/).setInputFiles({ name: 'posicao.csv', mimeType: 'text/csv', buffer: Buffer.from(text, 'latin1') });
  await dialog.getByRole('button', { name: 'Ler planilha' }).click();
  const notes = dialog.getByTestId('import-reading');
  await expect(notes).toContainText('O cabeçalho está na linha 2. A linha com texto acima dele ficou de fora.');
  await expect(notes).toContainText('O separador deste arquivo é a vírgula.');
  await expect(notes).toContainText('Confira os acentos na prévia.');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/import-notas-${test.info().project.name}.png` });
  await dialog.getByRole('button', { name: 'Gerar prévia' }).click();
  const first = dialog.locator('tr[data-line="3"]');
  await expect(first).toContainText('Capital de giro São Paulo');
  await expect(first).toContainText('CDI + 2,35% a.a.');
  await expect(first).toHaveAttribute('data-state', 'new');
  const second = dialog.locator('tr[data-line="4"]');
  await expect(second).toContainText('O percentual do índice fica nos termos do contrato');
  await expect(second).toContainText('Um traço pode ser zero ou falta de dado');
  await expect(second.getByRole('checkbox')).toBeDisabled();
  expect(calls.find((call) => call.path === 'facility-imports/preview').body.delimiter).toBe(',');
});

test('planilha de tesouraria: sem coluna de contrato, com total e taxa ao mês; a pessoa escolhe registrar sem o que não deu para ler', async ({ page }) => {
  const calls = await setup(page);
  await page.goto('/finance/portfolio.html');
  await page.getByRole('button', { name: 'Importar planilha' }).first().click();
  const dialog = page.getByRole('dialog');
  await upload(dialog, ['Relação de dívidas;;;;;;', 'Banco;Operação;Modalidade;Indexador;Taxa;Valor contratado (R$);Saldo em 30/11/2026', 'Banco Sintético;CCB 4471;CCB;CDI + 2,1% a.a.;-;5.000.000,00;4.200.000,00',
    'Banco Sintético;Conta garantida (matriz);Conta garantida;;1,95% a.m.;800.000,00;310.000,00', 'Banco Sintético;CCB 90;CCB;115% do CDI;;900.000,00;700.000,00', 'Total;;;;;6.700.000,00;5.210.000,00'].join('\r\n'));
  await dialog.getByRole('button', { name: 'Ler planilha' }).click();
  const notes = dialog.getByTestId('import-reading');
  await expect(notes).toContainText('A linha de total ficou de fora.');
  await expect(notes).toContainText('O nome da operação faz esse papel');
  await expect(dialog.getByLabel(/^Número do contrato/)).toHaveValue('Operação');
  await expect(dialog.getByLabel(/^Data dos saldos sem data/)).toHaveValue('2026-11-30');
  await dialog.getByRole('button', { name: 'Gerar prévia' }).click();
  await expect(dialog.locator('tr[data-line="3"]')).toHaveAttribute('data-state', 'new');
  await expect(dialog.locator('tr[data-line="4"]')).toContainText('A taxa está ao mês');
  const blanks = dialog.getByTestId('import-blanks');
  await expect(blanks).toContainText('2 linhas não entram só por causa de dado opcional que não deu para ler.');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/import-sem-dado-${test.info().project.name}.png` });
  await blanks.getByRole('button', { name: 'Registrar sem estes dados' }).click();
  await expect(blanks).toContainText('2 operações entram sem os dados que não deu para ler.');
  await expect(dialog.locator('tr[data-line="4"]')).toContainText('Entra sem: Taxa fixa (% a.a.).');
  await expect(dialog.locator('tr[data-line="5"]')).toContainText('O percentual do índice fica para os termos do contrato.');
  await expect(dialog.getByLabel('Totais para conferência')).toContainText('5.210.000,00');
  // A escolha volta atrás com o mesmo botão.
  await blanks.getByRole('button', { name: 'Voltar a exigir estes dados' }).click();
  await expect(dialog.locator('tr[data-line="4"]')).toHaveAttribute('data-state', 'invalid');
  await blanks.getByRole('button', { name: 'Registrar sem estes dados' }).click();
  await expect(dialog.getByText('3 linhas selecionadas para gravar.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Registrar operações' }).click();
  await page.getByRole('dialog', { name: 'Registrar 3 linhas?' }).getByRole('button', { name: /^Registrar/ }).click();
  await expect(dialog.getByText('3 operações registradas.')).toBeVisible();
  const sent = calls.find((call) => call.path === 'facility-imports/confirm').body;
  expect(sent).toMatchObject({ leave_blank: true, defaults: { balance_as_of: '2026-11-30' }, selected_lines: [3, 4, 5] });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('empresa nova do grupo: o link abre a carteira nela, e a importação e o formulário já vêm com ela', async ({ page }) => {
  const NEW = id(9);
  await setup(page, { others: [{ id: NEW, kind: 'legal_entity', parent_id: null, legal_name: 'Vitta Distribuição Ltda.', short_name: null, status: 'active', currency: 'BRL' }],
    facilities: [{ id: id(20), name: 'Capital de giro', provider_id: BANK, provider_name: 'Banco Sintético', legal_entity_id: ENT, kind: 'term_loan', currency: 'BRL', status: 'active' }] });
  await page.goto(`/finance/portfolio.html?acao=importar-dividas&entidade=${NEW}`);
  const dialog = page.getByRole('dialog', { name: 'Importar dívidas de uma planilha' });
  await upload(dialog);
  await dialog.getByRole('button', { name: 'Ler planilha' }).click();
  await expect(dialog.getByLabel(/^Empresa das linhas sem empresa/)).toHaveValue(NEW);
  await page.keyboard.press('Escape');
  // Fechar o painel pede confirmação só quando há trabalho em andamento; a carteira segue na empresa do link.
  const leave = page.getByRole('button', { name: /^(Descartar|Sair|Fechar sem)/ });
  if (await leave.count()) await leave.first().click();
  const focus = page.getByLabel('Entidade em foco');
  await expect(focus).toHaveValue(NEW);
  await expect(page.getByText('Nenhuma operação nesta entidade')).toBeVisible();
  await page.locator('.operations-card').getByRole('button', { name: 'Registrar operação' }).click();
  await expect(page.locator('#facility-form [name="legal_entity_id"]')).toHaveValue(NEW);
  await page.keyboard.press('Escape');
  // A escolha feita no seletor vale mais que o link, inclusive ao recarregar.
  await focus.selectOption(ENT);
  await expect(page).not.toHaveURL(/entidade=/);
  await expect(page.locator('.operations-card').getByText('Capital de giro').first()).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Entidade em foco')).toHaveValue(ENT);
});

test('carteira aberta por link numa empresa diz que há operação do grupo fora do recorte e deixa ver todas', async ({ page }) => {
  const op = (n, name, entity, status = 'active') => ({ id: id(n), name, provider_id: BANK, provider_name: 'Banco Sintético', legal_entity_id: entity, kind: 'term_loan', currency: 'BRL', status });
  await setup(page, { others: [{ id: id(9), kind: 'legal_entity', parent_id: null, legal_name: 'Vitta Distribuição Ltda.', short_name: null, status: 'active', currency: 'BRL' }], facilities: [op(20, 'Capital de giro', ENT), op(21, 'Linha do grupo', null), op(22, 'Linha antiga do grupo', null, 'closed')] });
  await page.goto(`/finance/portfolio.html?entidade=${ENT}`);
  const note = page.getByTestId('outside-focus');
  await expect(note).toContainText('1 operação ativa no nível do grupo, sem uma empresa específica, fica fora deste recorte.');
  await expect(page.locator('.operations-card')).not.toContainText('Linha do grupo');
  await note.getByRole('button', { name: 'Ver todas as entidades' }).click();
  await expect(page).not.toHaveURL(/entidade=/);
  await expect(page.locator('.operations-card')).toContainText('Linha do grupo');
  await expect(note).toHaveCount(0);
});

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
  await expect(page.getByText('Nenhuma operação registrada')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Importar planilha' })).toHaveCount(0);
});

// A carteira já existe e a planilha do mês volta: com menos colunas, com uma condição diferente e sem uma das operações.
const known = (n, contract, name, over = {}) => ({ id: id(n), provider_id: BANK, name, kind: 'working_capital', legal_entity_id: ENT, currency: 'BRL', status: 'active', contract_id: null, approved_limit: null, principal_amount: '9600000.00',
  indexer: 'cdi', spread_pct_year: '2.35', rate_pct_year: null, amortization: null, starts_on: null, maturity_on: '2028-06-15', source_reference: facilityReference(contract), ...over });
const MONTH = ['Contrato;Operação;Banco;Spread;Vencimento;Saldo devedor;Data do saldo',
  'CCB 10/2026;Capital de giro;Banco Sintético;;;7.500.000,00;15/12/2026',
  'FN-77;Financiamento de máquinas;Banco Sintético;3,10%;15/06/2029;2.900.000,00;15/12/2026',
  'CCB 55;Conta garantida;Banco Sintético;2,35%;15/06/2028;;'].join('\n');
const PORTFOLIO = {
  facilities: [known(201, 'CCB 10/2026', 'Capital de giro'), known(202, 'FN-77', 'Financiamento de máquinas', { principal_amount: '3000000.00' }), known(203, 'CCB 55', 'Conta garantida', { contract_id: id(70), spread_pct_year: '2.00' }), known(204, 'NCE 3', 'Nota de crédito')],
  balances: [{ facility_id: id(201), as_of: '2026-11-30', outstanding_amount: '8000000.50', used_limit_amount: null }]
};

test('planilha do mês seguinte: saldo com a variação, registro contra planilha e escolha por linha', async ({ page }) => {
  const calls = await setup(page, PORTFOLIO);
  await page.goto('/finance/portfolio.html?acao=importar-dividas');
  const dialog = page.getByRole('dialog', { name: 'Importar dívidas de uma planilha' });
  await upload(dialog, MONTH, 'dezembro.csv');
  await dialog.getByRole('button', { name: 'Ler planilha' }).click();
  await dialog.getByRole('button', { name: 'Gerar prévia' }).click();

  const giro = dialog.locator('tr[data-line="2"]');
  await expect(giro).toContainText('Já registrada, saldo novo');
  await expect(giro).toContainText(/Último registrado: R\$\s8\.000\.000,50 em 30 de nov de 2026\. Redução de R\$\s500\.000,50\./);
  await expect(giro).toContainText('CDI + 2,35% a.a.'); // a condição é a do registro, não "não informada"

  const machines = dialog.locator('tr[data-line="3"]');
  await expect(machines).toHaveAttribute('data-state', 'conflicting');
  await expect(machines.getByRole('list', { name: 'Diferenças do registro' })).toContainText('Spread (% a.a.): 2,35% a.a. no registro, 3,1% a.a. na planilha');
  await expect(machines).toContainText('15 de jun de 2028 no registro, 15 de jun de 2029 na planilha');
  await expect(machines).toContainText('Primeiro saldo desta operação.');

  // Condição que vem do contrato vinculado não é corrigida por planilha, e não há saldo a registrar: nenhuma escolha.
  const linked = dialog.locator('tr[data-line="4"]');
  await expect(linked).toContainText('As condições vêm do contrato vinculado');
  await expect(linked.getByRole('combobox')).toHaveCount(0);

  await dialog.getByText('1 operação registrada não veio nesta planilha').click();
  await expect(dialog.getByText('Nota de crédito · Banco Sintético · Vitta')).toBeVisible();

  await expect(dialog.getByRole('status').filter({ hasText: '1 linha selecionada' })).toBeVisible();
  await machines.getByRole('combobox', { name: 'O que fazer com a linha 3' }).selectOption({ label: 'Atualizar o registro com a planilha' });
  await expect(dialog.getByRole('status').filter({ hasText: '2 linhas selecionadas' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Registrar operações' }).click();
  const confirmation = page.getByRole('dialog', { name: /Registrar 2 linhas/ });
  await expect(confirmation).toContainText('1 operação já registrada será atualizada com o que a planilha informa; o valor anterior continua no histórico.');
  await confirmation.getByRole('button', { name: 'Registrar', exact: true }).click();
  await expect(dialog.getByRole('status').filter({ hasText: '1 operação atualizada, 1 saldo novo registrado' })).toBeVisible();
  expect(calls.find((c) => c.path.endsWith('/confirm')).body).toMatchObject({ selected_lines: [2], updates: { 3: 'update' } });
});

test('planilha só com saldo e operação registrada à mão: a única saída é dizer que é a mesma', async ({ page }) => {
  await setup(page, { facilities: [known(201, 'x', 'Capital de giro', { source_reference: 'Cédula do gerente' })] });
  await page.goto('/finance/portfolio.html?acao=importar-dividas');
  const dialog = page.getByRole('dialog', { name: 'Importar dívidas de uma planilha' });
  await upload(dialog, 'Contrato;Operação;Banco;Saldo devedor;Data do saldo\nCCB 10/2026;Capital de giro;Banco Sintético;7.500.000,00;15/12/2026');
  await dialog.getByRole('button', { name: 'Ler planilha' }).click();
  await dialog.getByRole('button', { name: 'Gerar prévia' }).click();
  const row = dialog.locator('tr[data-line="2"]');
  await expect(row).toContainText('Se for outra, inclua na planilha o tipo, a moeda e o principal ou limite.');
  await expect(dialog.getByLabel('Registrar linha 2')).toBeDisabled();
  await row.getByRole('button', { name: 'É a mesma operação' }).click();
  await expect(row).toContainText('Primeiro saldo desta operação.');
  await expect(dialog.getByLabel('Registrar linha 2')).toBeChecked();
});

test('sem escolha, a linha diferente fica como está; operação registrada à mão é ligada ao contrato', async ({ page }) => {
  const calls = await setup(page, { facilities: [known(201, 'CCB 10/2026', 'Capital de giro', { source_reference: null })] });
  await page.goto('/finance/portfolio.html?acao=importar-dividas');
  const dialog = page.getByRole('dialog', { name: 'Importar dívidas de uma planilha' });
  await upload(dialog, FILE.split('\n').slice(0, 2).join('\n').replace('2,35%', '3%'));
  await dialog.getByRole('button', { name: 'Ler planilha' }).click();
  await dialog.getByRole('button', { name: 'Gerar prévia' }).click();
  const row = dialog.locator('tr[data-line="2"]');
  await expect(row).toContainText('Parece a operação "Capital de giro"');
  await expect(dialog.getByRole('button', { name: 'Registrar operações' })).toBeDisabled();
  await row.getByRole('button', { name: 'É a mesma operação' }).click();
  await expect(row).toHaveAttribute('data-state', 'conflicting');
  expect(calls.filter((c) => c.path.endsWith('/preview')).at(-1).body.facility_map).toEqual({ 'banco sintetico|ccb 10/2026': id(201) });
  await expect(dialog.getByRole('button', { name: 'Registrar operações' })).toBeDisabled();
  await row.getByRole('combobox').selectOption({ label: 'Só registrar o saldo novo' });
  await expect(dialog.getByRole('button', { name: 'Registrar operações' })).toBeEnabled();
  await row.getByRole('combobox').selectOption({ label: 'Manter o registro como está' });
  await expect(dialog.getByRole('button', { name: 'Registrar operações' })).toBeDisabled();
});

test('carteira grande já registrada: a planilha completa a amortização e traz as parcelas, e só o que pede conferência aparece', async ({ page }) => {
  const COUNT = 45, number = (n) => `CCB ${500 + n}`;
  const ahead = (months, day = 10) => { const now = new Date(); return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + months, day)).toISOString().slice(0, 10); };
  const sheet = (iso) => iso.split('-').reverse().join('/');
  const facilities = Array.from({ length: COUNT }, (_, n) => ({ id: id(300 + n), organization_id: ORG, legal_entity_id: ENT, provider_id: BANK, contract_id: null, kind: 'term_loan', name: number(n), currency: 'BRL', principal_amount: 1200000, approved_limit: null,
    indexer: 'cdi', spread_pct_year: 2, rate_pct_year: null, amortization: null, starts_on: ahead(-10), maturity_on: ahead(14), status: 'active', source: 'import', source_reference: facilityReference(number(n)), schedule_version: 0 }));
  const balances = facilities.map((one) => ({ facility_id: one.id, as_of: ahead(-1, 1), outstanding_amount: 600000 }));
  const calls = await setup(page, { facilities, balances });
  await page.goto('/finance/portfolio.html?acao=importar-dividas');
  const dialog = page.getByRole('dialog', { name: 'Importar dívidas de uma planilha' });
  const rows = facilities.map((one, n) => `${number(n)};${one.name};Banco Sintético;Empréstimo;1.200.000,00;CDI;2%;${sheet(ahead(-10))};${sheet(ahead(14))};600.000,00;${sheet(ahead(-1, 1))};${n === 44 ? 'PRICE' : 'SAC'};${n === 43 ? '' : sheet(ahead(2))};Mensal;13`);
  await upload(dialog, ['Contrato;Operação;Banco;Tipo;Principal;Indexador;Spread;Início;Vencimento;Saldo devedor;Data do saldo;Amortização;Próxima parcela;Periodicidade;Parcelas restantes', ...rows].join('\n'), 'carteira.csv');
  await dialog.getByRole('button', { name: 'Ler planilha' }).click();
  await dialog.getByRole('button', { name: 'Gerar prévia' }).click();
  const completes = dialog.getByTestId('import-completes');
  await expect(completes).toBeVisible();
  // Nada entra sem a pessoa: completar é um clique dela.
  await expect(dialog.getByRole('button', { name: 'Registrar operações' })).toBeDisabled();
  await completes.getByRole('button', { name: `Completar ${COUNT} registros` }).click();
  await expect(dialog.getByTestId('import-schedules')).toContainText('43 operações vêm com as parcelas; 2 sem, com o motivo na linha.');
  await expect(dialog.getByLabel('Registrar linha 45')).toBeChecked();
  // A prévia abre só nas linhas a conferir, e diz o porquê de cada uma.
  await expect(dialog.locator('tr[data-line]')).toHaveCount(2);
  await expect(dialog.locator('tr[data-line="45"]')).toContainText('Sem cronograma: falta a próxima parcela.');
  await expect(dialog.locator('tr[data-line="46"]')).toContainText('Sem cronograma: na Price com taxa variável, o principal de cada parcela muda com o índice.');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/import-muitas-${test.info().project.name}.png` });
  await dialog.getByRole('button', { name: `Ver todas as ${COUNT} linhas` }).click();
  await expect(dialog.locator('tr[data-line]')).toHaveCount(COUNT);
  await expect(dialog.locator('tr[data-line="2"]')).toContainText('13 parcelas');
  await dialog.getByRole('button', { name: 'Registrar operações' }).click();
  await page.getByRole('dialog', { name: `Registrar ${COUNT} linhas?` }).getByRole('button', { name: 'Registrar', exact: true }).click();
  await expect(dialog.getByRole('status')).toContainText('43 cronogramas registrados');
  const sent = calls.find((call) => call.path === 'facility-imports/confirm').body;
  expect(Object.values(sent.updates)).toEqual(Array(COUNT).fill('update'));
});
