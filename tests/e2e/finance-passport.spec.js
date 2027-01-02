import { test, expect } from '@playwright/test';
import { buildPassport } from '../../lib/finance/passport.mjs';

// Financial Passport no build publicado, com a sessão simulada por
// `page.route` (como em finance-procurement.spec.js). Autorização, RLS,
// histórico e snapshot imutável são provados contra Postgres real em
// tests/database/financial-passport.sql; aqui a interface é exercitada:
// leitura, edição, salvamento, recarga, proveniência, frescor, cobertura,
// privacidade de documento, reuso na RFQ, snapshot histórico, negação ao
// provedor, teclado, celular e ausência de overflow horizontal.

const ORG = '00000000-0000-4000-8000-0000000000a1';
const PROVIDER_ORG = '00000000-0000-4000-8000-0000000000c1';
const RFQ = '00000000-0000-4000-8000-0000000000b1';
const DOC = '00000000-0000-4000-8000-0000000000d1';
const ORGANIZATION = { id: ORG, kind: 'BUYER', legal_name: 'Vitta Foods S.A.', tax_identifier: '11222333000181', sector: 'Alimentos', revenue_band: '30m_300m' };
const daysAgo = (days) => new Date(Date.now() - days * 86400000).toISOString();

function initialRows() {
  return [
    { id: 'r1', field_key: 'receita_anual', field_value: '182000000', source: 'documento_interno', updated_at: daysAgo(20), updated_by: 'u1', review_after_days: 365 },
    { id: 'r2', field_key: 'volume_cartoes_mensal', field_value: '12400000', source: 'extrato', updated_at: daysAgo(200), updated_by: 'u2', review_after_days: 90 },
    { id: 'r3', field_key: 'garantias_disponiveis', field_value: 'Recebíveis de cartão e duplicatas', source: 'declarado_pela_empresa', updated_at: daysAgo(10), updated_by: 'u1', review_after_days: 180 },
    { id: 'r4', field_key: 'doc_contrato_social', field_value: 'Consolidação de 2026', source: 'documento_interno', updated_at: daysAgo(10), updated_by: 'u1', review_after_days: 730, document_id: DOC },
    { id: 'r5', field_key: 'colaboradores_texto', field_value: '612 colaboradores em 5 unidades', source: 'declarado_pela_empresa', updated_at: daysAgo(5), updated_by: 'u2' }
  ];
}

/** Sessão simulada com Passport de estado: o que é salvo volta na recarga. */
async function mockPassport(page, { role = 'finance_manager', kind = 'BUYER', snapshot = [], entities = [], graph = null } = {}) {
  const state = { rows: initialRows(), writes: [], confirms: [], creates: [], forbidden: [] };
  const members = { u1: 'Helena Duarte', u2: 'Rafael Menezes' };
  const documents = [{ id: DOC, title: 'Contrato social consolidado', current_version: 2 }];
  await page.route('**/api/finance/**', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace('/api/finance/', '');
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    const organization = kind === 'BUYER' ? ORGANIZATION : { id: PROVIDER_ORG, kind: 'PROVIDER', legal_name: 'Atlas Bank' };
    if (path === 'graph/organization' && graph) return json(graph(url));
    if (path === 'entities') return json({ok:true,rows:entities,scope:'group'});
    if (path === 'organizations') return json({ ok: true, rows: [organization] });
    if (path === 'members') return json({ ok: true, rows: [{ user_id: 'u1', role, display_name: 'Helena Duarte', title: 'CFO' }], viewer_id: 'u1' });
    if (path === 'overview') return json({ ok: true, organization, profile: state.rows, providers: [], contracts: [], tasks: [], rfqs: kind === 'BUYER' ? [{ id: RFQ, title: 'Capital de giro', product: 'credit', status: 'draft', revision: 1, demand: { amount: 500000, purpose: 'capital_de_giro', term_months: 24, annual_revenue: 182000000 }, invites: [], proposals: [], created_at: daysAgo(3) }] : [] });
    if (path === 'profile' && request.method() === 'GET') {
      // A API real recusa organização de provedor (organization_kind).
      if (kind !== 'BUYER') { state.forbidden.push(path); return json({ ok: false, error: 'Tipo de organização incompatível com a operação.' }, 400); }
      return json({ ok: true, rows: state.rows, documents, passport: buildPassport({ organization: ORGANIZATION, rows: state.rows, documents, members: new Map(Object.entries(members)), legalEntityId:url.searchParams.get('legal_entity_id'), entity:entities.find(row=>row.id===url.searchParams.get('legal_entity_id')) }) });
    }
    if (path === 'profile' && request.method() === 'POST') {
      const body = request.postDataJSON();
      state.writes.push(body);
      const row = state.rows.find((item) => item.field_key === body.field_key);
      const next = { field_key: body.field_key, field_value: String(body.field_value).replace(',', '.'), source: body.source, document_id: body.document_id, valid_until: body.valid_until, review_after_days: body.review_after_days, updated_at: new Date().toISOString(), updated_by: 'u1', verified_at: null };
      if (row) Object.assign(row, next); else state.rows.push({ id: `n${state.rows.length}`, ...next });
      return json({ ok: true, id: 'x' }, 201);
    }
    if (path === 'profile/confirm') {
      const body = request.postDataJSON();
      state.confirms.push(body.field_key);
      Object.assign(state.rows.find((item) => item.field_key === body.field_key), { verified_at: new Date().toISOString() });
      return json({ ok: true });
    }
    if (path === 'profile/history') return json({ ok: true, rows: [
      { change_type: 'updated', previous_value: '170000000', new_value: '182000000', previous_source: 'declarado_pela_empresa', new_source: 'documento_interno', changed_at: daysAgo(20), changed_by_name: 'Helena Duarte' },
      { change_type: 'created', previous_value: null, new_value: '170000000', new_source: 'declarado_pela_empresa', changed_at: daysAgo(400), changed_by_name: 'Rafael Menezes' }
    ] });
    if (path === 'rfq-passport') return json({ ok: true, rows: snapshot });
    if (path === 'rfqs' && request.method() === 'POST') { state.creates.push(request.postDataJSON()); return json({ ok: true, id: RFQ, warnings: [] }, 201); }
    if (path === 'rfq-editor' && request.method() === 'GET') return json({ ok: true, draft: null });
    if (path === 'rfq-editor') return json({ ok: true, revision: 1, updated_at: new Date().toISOString() });
    if (path.startsWith('private-documents')) return json({ ok: true, rows: documents.map((doc) => ({ ...doc, entity_type: 'profile', visibility: 'internal', versions: [] })) });
    if (['approvals', 'notifications', 'decisions', 'events', 'comments', 'rfq-revisions', 'tasks'].includes(path)) return json({ ok: true, rows: [] });
    if (path === 'approval-policy') return json({ ok: true, required_for_decision: false });
    if (path === 'signals' || path === 'search') return json({ ok: true, rows: [] });
    return json({ ok: false }, 404);
  });
  return state;
}

async function noOverflow(page, label) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, `overflow horizontal em ${label}`).toBeLessThanOrEqual(1);
}

test('Perfil mostra cobertura, proveniência e frescor sem virar nota', async ({ page }) => {
  await mockPassport(page);
  await page.goto('/finance/passport.html');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Perfil financeiro');
  const coverage = page.getByRole('list', { name: 'Cobertura do perfil por contexto' });
  // Empresa: razão social, CNPJ, setor, faixa de faturamento e faturamento anual.
  await expect(coverage.getByRole('link', { name: /^Empresa:/ })).toContainText('5/10');
  await expect(coverage.getByRole('link', { name: /^Documentação:/ })).toContainText('1/4');
  await expect(coverage.getByRole('link', { name: /^Adquirência:/ })).toContainText('1 desatualizado');
  await expect(page.locator('.passport-notice')).toContainText('Não é nota de risco');

  const revenue = page.locator('#field-receita_anual');
  await expect(revenue).toContainText('R$ 182.000.000');
  await expect(revenue).toContainText('Documento interno');
  await expect(revenue).toContainText('Helena Duarte');
  await expect(revenue.locator('[data-freshness]')).toHaveAttribute('data-freshness', 'current');
  const volume = page.locator('#field-volume_cartoes_mensal');
  await expect(volume.locator('[data-freshness]')).toHaveAttribute('data-freshness', 'stale');
  await expect(volume).toContainText('Extrato');
  await expect(page.getByRole('status').filter({ hasText: 'pede revisão' })).toContainText('Volume mensal em cartões');
  // Cadastro da organização aparece com origem própria, formatado.
  await expect(page.locator('#field-tax_identifier')).toContainText('11.222.333/0001-81');
  await expect(page.locator('#field-tax_identifier')).toContainText('Cadastro da organização');
  // Campo livre antigo aparece fora da cobertura.
  await expect(page.locator('#passport-outros')).toContainText('612 colaboradores');
  const body = (await page.locator('main').innerText()).toLowerCase();
  expect(body).not.toMatch(/score|rating|melhor (banco|proposta)|recomendad/);
  await noOverflow(page, 'Perfil');
});

test('Perfil: o que a carteira já tem é oferecido no campo, e só entra quando a pessoa usa e salva', async ({ page }) => {
  const state = await mockPassport(page), row = (operation, institution, maturity_on) => ({ operation, institution, maturity_on });
  let answer = { status: 200, body: { ok: true, structure: { status: 'available', as_of: new Date().toISOString().slice(0, 10), group_level: null, unit_level: null, operations: [row('Giro', 'Banco Beta', '2099-06-10'), row('CCB', 'Banco Alfa', '2098-11-30')] } } };
  await page.route('**/api/finance/economic-twin/structure**', (route) => route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(answer.body) }));
  await page.route('**/api/finance/registered-debt**', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, registry: { scope: 'group', on: '2026-12-01', status: 'complete', movements_read: true, oldest: '2026-12-01', newest: '2026-12-01', missing: [], guarantees: [{ operation: 'Fiança' }], group_level: 0,
    currencies: [{ currency: 'BRL', total: '7750000.00', operations: 1 }], operations: [{ facility_id: 'f1', operation: 'Giro', legal_entity_id: null, currency: 'BRL', amount: '7750000.00', balance_as_of: '2026-12-01' }] } }) }));
  await page.goto('/finance/passport.html');
  await page.locator('#field-bancos_relacionamento').getByRole('button', { name: 'Preencher Bancos de relacionamento' }).click();
  const banks = page.getByRole('dialog', { name: 'Bancos de relacionamento' });
  await expect(banks.getByTestId('profile-from-debt')).toContainText('Na carteira: Banco Alfa e Banco Beta');
  await expect(banks.getByLabel('Valor')).toHaveValue('');
  await noOverflow(page, 'Perfil com a carteira');
  await banks.getByRole('button', { name: 'Usar este texto' }).click();
  await expect(banks.getByLabel('Valor')).toHaveValue('Banco Alfa e Banco Beta');
  await banks.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.locator('#field-bancos_relacionamento')).toContainText('Banco Alfa e Banco Beta');
  expect(state.writes.map((body) => [body.field_key, body.field_value, body.source])).toEqual([['bancos_relacionamento', 'Banco Alfa e Banco Beta', 'declarado_pela_empresa']]);
  // O valor da dívida vem da soma dos saldos, sem falar de cláusula.
  await page.getByRole('button', { name: 'Preencher Endividamento bancário declarado (R$)' }).click();
  const debt = page.getByRole('dialog', { name: 'Endividamento bancário declarado (R$)' });
  await debt.getByRole('button', { name: /^Ver a dívida registrada em/ }).click();
  await expect(debt).toContainText(/R\$\s7\.750\.000,00 em 1 operação na carteira/);
  await expect(debt).not.toContainText(/cláusula/i);
  await debt.getByRole('button', { name: 'Usar esta dívida' }).click();
  await expect(debt.getByLabel('Valor')).toHaveValue('7.750.000,00');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Descartar/ }).click();
  // Leitura que falha é dita, e o campo continua editável.
  answer = { status: 503, body: { ok: false } };
  await page.getByRole('button', { name: 'Preencher Calendário de vencimentos' }).click();
  const dates = page.getByRole('dialog', { name: 'Calendário de vencimentos' });
  await expect(dates.getByRole('alert').filter({ hasText: 'Não foi possível ler a carteira agora.' })).toBeVisible();
  await expect(dates.getByLabel('Valor')).toBeEditable();
});

test('Perfil: situação e busca recortam os campos juntas e o cartão vazio sai da tela', async ({ page }) => {
  await mockPassport(page);
  await page.goto('/finance/passport.html');
  const show = page.getByRole('group', { name: 'Mostrar campos' });
  const visible = page.locator('.passport-field:visible');
  await expect(page.locator('#field-receita_anual')).toBeVisible();
  const total = await visible.count();
  await show.getByRole('button', { name: /^Pedem revisão · / }).click();
  await expect(show.getByRole('button', { name: /^Pedem revisão/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#field-volume_cartoes_mensal')).toBeVisible();
  await expect(page.locator('#field-receita_anual')).toBeHidden();
  await expect(page.locator('#passport-documentacao')).toBeHidden();
  await show.getByRole('button', { name: /^Não informados · / }).click();
  for (const text of await visible.locator('.passport-value').allInnerTexts()) expect(text).toBe('Não informado');
  await page.getByRole('searchbox', { name: 'Buscar campos no perfil' }).fill('nada com este nome');
  await expect(page.getByText('Nenhum campo com esse filtro.')).toBeVisible();
  await page.getByRole('searchbox', { name: 'Buscar campos no perfil' }).fill('');
  await show.getByRole('button', { name: /^Todos · / }).click();
  await expect(visible).toHaveCount(total);
  await noOverflow(page, 'Perfil com filtros');
});

test('Perfil edita, salva, recarrega e confirma com origem declarada', async ({ page }) => {
  const state = await mockPassport(page);
  await page.goto('/finance/passport.html');
  await page.getByRole('button', { name: 'Editar Faturamento anual (R$)' }).click();
  const drawer = page.getByRole('dialog');
  await expect(drawer.getByRole('heading', { name: 'Faturamento anual (R$)' })).toBeVisible();
  await drawer.getByLabel('Valor').fill('190000000');
  await drawer.getByLabel('Origem do dado').selectOption('contrato_vigente');
  await drawer.getByLabel('Revisar a cada (dias)').fill('180');
  await drawer.getByRole('button', { name: 'Salvar' }).click();
  await expect(drawer).toBeHidden();
  expect(state.writes.at(-1)).toMatchObject({ organization_id: ORG, field_key: 'receita_anual', field_value: '190000000', source: 'contrato_vigente', review_after_days: 180 });
  // Recarga real da página: o valor salvo volta do servidor simulado.
  await page.reload();
  await expect(page.locator('#field-receita_anual')).toContainText('R$ 190.000.000');
  await expect(page.locator('#field-receita_anual')).toContainText('Contrato vigente');
  await expect(page.locator('#field-receita_anual')).toContainText('revisão a cada 180 dias');

  await page.getByRole('button', { name: 'Confirmar como atual: Volume mensal em cartões e PIX (R$)' }).click();
  await expect(page.locator('#field-volume_cartoes_mensal [data-freshness]')).toHaveAttribute('data-freshness', 'current');
  expect(state.confirms).toEqual(['volume_cartoes_mensal']);

  await page.getByRole('button', { name: 'Histórico de Faturamento anual (R$)' }).click();
  await expect(page.getByRole('dialog')).toContainText('Alterado');
  await expect(page.getByRole('dialog')).toContainText('R$ 170.000.000 → R$ 182.000.000');
  await expect(page.getByRole('dialog')).toContainText('Cada alteração vira uma linha nova; nenhuma é editada ou apagada.');
});

test('documento do perfil só aparece por referência privada, sem URL guardada', async ({ page }) => {
  await mockPassport(page);
  await page.goto('/finance/passport.html');
  const doc = page.locator('#field-doc_contrato_social');
  await expect(doc).toContainText('Contrato social consolidado · v2');
  await expect(page.locator('#passport-documentacao')).toContainText('armazenamento privado');
  const html = await page.locator('main').innerHTML();
  expect(html).not.toMatch(/supabase\.co|storage\/v1|token=|sign\//);
  // Campo de documento exige arquivo vinculado.
  await page.getByRole('button', { name: 'Preencher Certidões negativas' }).click();
  await expect(page.getByRole('dialog').getByLabel('Arquivo vinculado')).toHaveAttribute('required', '');
});

test('Perfil preenche a RFQ de forma visível, sinaliza desatualizado e envia o snapshot', async ({ page }) => {
  const state = await mockPassport(page);
  await page.goto('/finance/new-rfq.html');
  const form = page.locator('#rfq-form');
  await form.getByLabel('Título da solicitação').fill('Capital de giro com Passport');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(page.locator('.passport-callout')).toContainText('vieram do perfil financeiro');
  await expect(form.getByLabel('Faturamento anual (R$)')).toHaveValue('182000000');
  await expect(form.getByLabel('Setor')).toHaveValue('Alimentos');
  await expect(form.locator('.field-passport').filter({ hasText: 'Faturamento anual' })).toContainText('Do perfil financeiro (Documento interno');
  await form.getByLabel('Valor desejado (R$)').fill('500000');
  await form.getByLabel('Finalidade').selectOption('capital_de_giro');
  await form.getByLabel('Prazo desejado (meses)').fill('24');
  await page.getByRole('button', { name: 'Continuar' }).click();
  // A pessoa revisa e altera um campo antes de criar.
  await expect(form.getByLabel('Garantias disponíveis')).toHaveValue('Recebíveis de cartão e duplicatas');
  await form.getByLabel('Garantias disponíveis').fill('Somente recebíveis de cartão');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(page.locator('.passport-review')).toContainText('Faturamento anual (R$): mantido como no perfil');
  await expect(page.locator('.passport-review')).toContainText('Garantias disponíveis: alterado nesta solicitação');
  await page.getByRole('button', { name: 'Criar solicitação' }).click();
  await expect.poll(() => state.creates.length).toBe(1);
  expect(state.creates[0].passport_fields).toEqual([
    { demand_key: 'annual_revenue', field_key: 'receita_anual' },
    { demand_key: 'sector', field_key: 'sector' },
    { demand_key: 'collateral', field_key: 'garantias_disponiveis' }
  ]);
  expect(state.creates[0].demand.collateral).toBe('Somente recebíveis de cartão');
});

test('adquirência sinaliza campo desatualizado vindo do perfil', async ({ page }) => {
  await mockPassport(page);
  await page.goto('/finance/new-rfq.html');
  const form = page.locator('#rfq-form');
  await form.getByText('Adquirência e meios de pagamento').click();
  await form.getByLabel('Título da solicitação').fill('Adquirência com Passport');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(page.locator('.passport-callout')).toContainText('desatualizado no perfil');
  await expect(form.locator('.field-passport[data-freshness="stale"]')).toContainText('confirme o valor antes de enviar');
  await noOverflow(page, 'assistente com Passport');
});

test('RFQ mostra a fotografia do perfil usada na criação', async ({ page }) => {
  await mockPassport(page, { snapshot: [
    { field_key: 'receita_anual', demand_key: 'annual_revenue', field_value: '182000000', source: 'documento_interno', profile_updated_at: daysAgo(20), freshness: 'current', used_as_is: true, captured_at: daysAgo(3) },
    { field_key: 'garantias_disponiveis', demand_key: 'collateral', field_value: 'Recebíveis de cartão', source: 'declarado_pela_empresa', profile_updated_at: daysAgo(300), freshness: 'stale', used_as_is: false, captured_at: daysAgo(3) }
  ] });
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  const card = page.locator('#passport');
  await expect(card).toContainText('Mudanças posteriores no perfil não alteram este processo');
  await expect(card).toContainText('R$ 182.000.000');
  await expect(card).toContainText('usado sem alteração');
  await expect(card).toContainText('desatualizado na criação · alterado na solicitação');
});

test('viewer lê o perfil, mas não edita', async ({ page }) => {
  await mockPassport(page, { role: 'viewer' });
  await page.goto('/finance/passport.html');
  await expect(page.locator('#field-receita_anual')).toContainText('R$ 182.000.000');
  await expect(page.getByRole('button', { name: /^(Editar|Preencher|Confirmar)/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Histórico de/ }).first()).toBeVisible();
});

test('organização de provedor não recebe o perfil', async ({ page }) => {
  const state = await mockPassport(page, { kind: 'PROVIDER' });
  await page.goto('/provider/index.html');
  await expect(page.getByRole('navigation', { name: 'Navegacao do portal' }).getByRole('link', { name: 'Perfil' })).toHaveCount(0);
  await page.goto('/finance/passport.html');
  await expect(page.locator('#view')).not.toContainText('Faturamento anual');
  expect(state.writes).toEqual([]);
});

test('Perfil por teclado: cobertura leva ao contexto e edição abre e fecha com foco de volta', async ({ page }) => {
  await mockPassport(page);
  await page.goto('/finance/passport.html');
  const edit = page.getByRole('button', { name: 'Editar Faturamento anual (R$)' });
  await edit.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('dialog').getByLabel('Valor')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(edit).toBeFocused();
  await page.getByRole('link', { name: /Documentação: 1 de 4/ }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#passport-documentacao$/);
});

for (const width of [320, 360, 375, 390, 768, 1024, 1440]) {
  test(`Perfil cabe em ${width}px sem overflow horizontal`, async ({ page }, testInfo) => {
    // Larguras de celular nos projetos móveis; as demais no desktop.
    const mobileProject = /mobile/.test(testInfo.project.name);
    test.skip(mobileProject !== (width < 600), 'largura coberta pelo outro tipo de projeto');
    await page.setViewportSize({ width, height: 860 });
    await mockPassport(page);
    await page.goto('/finance/passport.html');
    await expect(page.locator('#field-receita_anual')).toBeVisible();
    await noOverflow(page, `Perfil ${width}px`);
    await page.getByRole('button', { name: 'Editar Faturamento anual (R$)' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await noOverflow(page, `edição do perfil ${width}px`);
  });
}

test('Perfil mantém identidade e saldos no escopo da entidade selecionada', async ({page}) => {
 const A='00000000-0000-4000-8000-000000000e01',B='00000000-0000-4000-8000-000000000e02';
 const state=await mockPassport(page,{entities:[{id:A,legal_name:'Entity A',kind:'legal_entity',status:'active'},{id:B,legal_name:'Entity B',kind:'legal_entity',status:'active'}]});
 state.rows.push({field_key:'receita_anual',field_value:'100',legal_entity_id:A,source:'extrato',updated_at:daysAgo(1)},{field_key:'receita_anual',field_value:'200',legal_entity_id:B,source:'extrato',updated_at:daysAgo(1)});
 await page.goto(`/finance/passport.html?legal_entity_id=${A}`);
 await expect(page.getByRole('combobox',{name:'Escopo do perfil'})).toHaveValue(A);
 await expect(page.locator('#field-legal_name')).toContainText('Entity A');
 await expect(page.locator('#field-receita_anual .passport-value')).toContainText('100');
 await expect(page.locator('#field-receita_anual')).toContainText('Entidade legal');
 await page.getByRole('combobox',{name:'Escopo do perfil'}).selectOption(B);
 await expect(page.locator('#field-legal_name')).toContainText('Entity B');
 await expect(page.locator('#field-receita_anual .passport-value')).toContainText('200');
 await noOverflow(page,'Perfil entity scope');
});


test('Perfil consulta snapshots autorizados no Graph com paginação e filtro', async ({ page }) => {
  const queries=[];
  await mockPassport(page,{graph:url=>{
    queries.push(Object.fromEntries(url.searchParams));
    if(url.searchParams.get('kind') !== 'passport_snapshot') return {ok:true,rows:[],has_more:false};
    const next=url.searchParams.get('offset')==='20';
    return {ok:true,rows:[{object_type:'passport_snapshot',object_id:next?'snap2':'snap1',rfq_id:RFQ,title:next?'Capital de giro 2':'Capital de giro 1',facts:{value:'100',source:'extrato',original_scope:'entity',vintage:'2026-10-03'}}],has_more:!next,next_offset:next?null:20};
  }});
  await page.goto('/finance/passport.html');
  await page.getByRole('button',{name:'Ver relações financeiras'}).click();
  await expect(page.getByRole('link',{name:'Capital de giro 1',exact:true})).toHaveAttribute('href',`/finance/rfq.html?id=${RFQ}`);
  await expect(page.locator('.graph-list')).toContainText('100 · origem: extrato · escopo: entity');
  await page.getByRole('button',{name:'Próximas relações'}).click();
  await expect(page.getByRole('link',{name:'Capital de giro 2',exact:true})).toBeVisible();
  await page.getByRole('combobox',{name:'Tipo de relação financeira'}).selectOption('contract');
  await expect(page.getByText('Nenhuma relação neste filtro')).toBeVisible();
  expect(queries.map(q=>q.offset)).toEqual(['0','20','0']);
  expect(queries.every(q=>q.organization_id===ORG)).toBeTruthy();
  await noOverflow(page,'Graph context');
});

test('Graph mantém filtro da entidade e mostra estado vazio factual', async ({page})=>{
  const A='00000000-0000-4000-8000-000000000e01';
  const queries=[];
  await mockPassport(page,{entities:[{id:A,legal_name:'Entity A',kind:'legal_entity',status:'active'}],graph:url=>{queries.push(Object.fromEntries(url.searchParams));return {ok:true,rows:[],has_more:false};}});
  await page.goto(`/finance/passport.html?legal_entity_id=${A}`);
  await page.getByRole('button',{name:'Ver relações financeiras'}).click();
  await expect(page.getByText('Nenhuma relação neste filtro')).toBeVisible();
  expect(queries[0].legal_entity_id).toBe(A);
  await noOverflow(page,'Graph entity');
});

// Enterprise Intake: prontidão da demanda e sugestões do Passport recusáveis.
// API SIMULADA (mesma criação canônica POST rfqs do teste anterior).
async function fillCreditNeed(page) {
  const form = page.locator('#rfq-form');
  await form.getByLabel('Valor desejado (R$)').fill('500000');
  await form.getByLabel('Finalidade').selectOption('capital_de_giro');
  await form.getByLabel('Prazo desejado (meses)').fill('24');
}

test('intake: prontidão separa obrigatórios, origem a confirmar, divergência e opcionais, sem virar nota', async ({ page }) => {
  const state = await mockPassport(page);
  state.rows[0].updated_at = daysAgo(400); // faturamento: revisão do perfil vencida
  await page.goto('/finance/new-rfq.html?product=credit');
  const form = page.locator('#rfq-form');
  await form.getByLabel('Título da solicitação').fill('Capital de giro planejado');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await fillCreditNeed(page);
  await page.getByRole('button', { name: 'Continuar' }).click();
  await form.getByLabel('Garantias disponíveis').fill('Somente recebíveis de cartão');
  await page.getByRole('button', { name: 'Continuar' }).click();
  const ready = page.locator('#rfq-readiness');
  await expect(ready).toHaveAttribute('data-readiness', 'confirm');
  await expect(ready).toContainText('Pronta para revisão, com dados a confirmar');
  await expect(ready).toContainText(/Obrigatórios preenchidos: (\d+) de \1\./);
  await expect(ready).toContainText('Confirmar origem: Faturamento anual (R$) (desatualizado no perfil)');
  await expect(ready).toContainText('Divergente do perfil — Garantias disponíveis: você informou Somente recebíveis de cartão; o perfil tem Recebíveis de cartão e duplicatas. Vale o que você informou.');
  await expect(ready).toContainText('Não é aprovação, conformidade nem análise de crédito');
  await expect(ready).not.toContainText(/%|nota|score/i);
  await page.getByRole('button', { name: 'Criar solicitação' }).click();
  await expect.poll(() => state.creates.length).toBe(1);
});

test('intake: sugestão recusada do perfil não volta ao redesenhar e pode ser aceita de novo', async ({ page }) => {
  const state = await mockPassport(page);
  await page.goto('/finance/new-rfq.html?product=credit');
  const form = page.locator('#rfq-form');
  await form.getByLabel('Título da solicitação').fill('Capital de giro sem setor');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await fillCreditNeed(page);
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(form.getByLabel('Setor')).toHaveValue('Alimentos');
  await form.locator('[data-passport-decline="sector"]').click();
  await expect(form.getByLabel('Setor')).toHaveValue('');
  // Redesenho da tela (troca de produto ida e volta) não reaplica a sugestão recusada.
  await page.getByRole('button', { name: 'Voltar' }).click();
  await page.getByRole('button', { name: 'Voltar' }).click();
  await page.locator('label[for="product-acquiring"]').click();
  await page.locator('label[for="product-credit"]').click();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await fillCreditNeed(page);
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(form.getByLabel('Setor')).toHaveValue('');
  await expect(form.locator('[data-passport-accept="sector"]')).toBeVisible();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(page.locator('#rfq-readiness')).toContainText('Sugestões do perfil não usadas: Setor.');
  await page.getByRole('button', { name: 'Criar solicitação' }).click();
  await expect.poll(() => state.creates.length).toBe(1);
  expect(state.creates[0].demand.sector).toBeUndefined();
  expect(state.creates[0].passport_fields.map((f) => f.demand_key)).not.toContain('sector');
});

test('intake: aceitar de novo a sugestão recusada volta o valor e a origem', async ({ page }) => {
  await mockPassport(page);
  await page.goto('/finance/new-rfq.html?product=credit');
  const form = page.locator('#rfq-form');
  await form.getByLabel('Título da solicitação').fill('Capital de giro');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await fillCreditNeed(page);
  await page.getByRole('button', { name: 'Continuar' }).click();
  await form.locator('[data-passport-decline="annual_revenue"]').click();
  await expect(form.getByLabel('Faturamento anual (R$)')).toHaveValue('');
  await form.locator('[data-passport-accept="annual_revenue"]').click();
  await expect(form.getByLabel('Faturamento anual (R$)')).toHaveValue('182000000');
  await expect(form.locator('.field-passport').filter({ hasText: 'Faturamento anual' })).toContainText('Do perfil financeiro');
});

// Arandu 10 — Intake: pendências ao vivo no resumo levam ao campo; Passport
// aparece como sugestão mantida/alterada. API SIMULADA.
test('intake: resumo lista obrigatórios em branco, leva ao campo e conta sugestões do perfil', async ({ page }) => {
  await mockPassport(page);
  await page.goto('/finance/new-rfq.html?product=credit');
  const pending = page.locator('.wizard-summary .summary-pending');
  const mobile = page.locator('.wizard-summary-mobile > summary');
  if ((page.viewportSize()?.width ?? 1280) < 960) { await expect(mobile).toContainText('obrigatórios em branco'); await mobile.click(); }
  await expect(pending).toContainText('Impede a criação');
  await expect(pending.locator('[data-goto="title"]')).toBeVisible();
  await pending.locator('[data-goto="amount"]').click();
  await expect(page.locator('#rfq-form').getByLabel('Valor desejado (R$)')).toBeFocused();
  await fillCreditNeed(page);
  await pending.locator('[data-goto="title"]').click();
  await expect(page.locator('#rfq-form').getByLabel('Título da solicitação')).toBeFocused();
  await page.locator('#rfq-form').getByLabel('Título da solicitação').fill('Capital de giro com pendências');
  await expect(pending).toHaveAttribute('data-pending', '0');
  await expect(pending).toContainText(/Perfil: \d+ sugest/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});
