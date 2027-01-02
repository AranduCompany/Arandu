import { test, expect } from '@playwright/test';
import { productRegistry } from '../../lib/finance/product-registry.mjs';
// Central de Relacionamentos 2.0 (v3.8): fila de trabalho por instituição a
// partir de contratos, solicitações e tarefas já carregados. Nada inventado:
// responsável ausente aparece ausente; aviso prévio é o registrado.
const ORG = '00000000-0000-4000-8000-0000000000a1';
const P_ATLAS = '00000000-0000-4000-8000-0000000000b1';
const P_NEXO = '00000000-0000-4000-8000-0000000000b2';
const P_NOVO = '00000000-0000-4000-8000-0000000000b3';
const ENTITY = '00000000-0000-4000-8000-0000000000e1';
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const contract = (id, over) => ({ id, organization_id: ORG, status: 'active', origin: 'imported', starts_on: day(-300), renewal_notice_days: 60, current_version: 1, legal_entity_id: null, owner_id: null, ...over });
const OVERVIEW = {
  ok: true, organization: { id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }, profile: [],
  providers: [{ id: P_ATLAS, name: 'Atlas Bank', kind: 'bank', status: 'active' }, { id: P_NEXO, name: 'Nexo Payments', kind: 'acquirer', status: 'active' }, { id: P_NOVO, name: 'Banco Novo', kind: 'bank', status: 'active' }],
  contracts: [
    contract('00000000-0000-4000-8000-0000000000c1', { provider_id: P_ATLAS, provider_name: 'Atlas Bank', product: 'credit', title: 'Capital de giro 2025', ends_on: day(80), owner_id: 'u1' }),
    contract('00000000-0000-4000-8000-0000000000c2', { provider_id: P_NEXO, provider_name: 'Nexo Payments', product: 'acquiring', title: 'Adquirência lojas', ends_on: day(-5), legal_entity_id: ENTITY }),
    contract('00000000-0000-4000-8000-0000000000c3', { provider_id: P_ATLAS, provider_name: 'Atlas Bank', product: 'cash_management', title: 'Pacote de serviços', ends_on: null }),
    contract('00000000-0000-4000-8000-0000000000c4', { provider_id: P_ATLAS, provider_name: 'Atlas Bank', product: 'credit', title: 'Linha longa', ends_on: day(700) })
  ],
  rfqs: [{ id: '00000000-0000-4000-8000-0000000000d1', title: 'Revisão de MDR', product: 'acquiring', status: 'collecting', revision: 2, response_deadline: day(6), owner_id: 'u1', owner_name: 'Paula Nogueira', legal_entity_id: ENTITY,
    invites: [{ provider_id: P_NEXO, provider_name: 'Nexo Payments', status: 'accepted' }], proposals: [] }],
  tasks: [{ id: '00000000-0000-4000-8000-0000000000f1', title: 'Revisar renovação', due_on: day(-2), status: 'open', related_type: 'contract', related_id: '00000000-0000-4000-8000-0000000000c1', assignee_id: null }]
};

async function setup(page, { role = 'admin', overview = OVERVIEW, members = null, entities = null } = {}) {
  const calls = [];
  await page.route('**/api/finance/**', async (route) => {
    const req = route.request(); const u = new URL(req.url()); const path = u.pathname.replace('/api/finance/', '');
    calls.push({ path, method: req.method(), body: req.postData() ? JSON.parse(req.postData()) : null });
    const json = (v, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(v) });
    if (path === 'organizations') return json({ ok: true, rows: [{ id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }] });
    // Arandu 10.1: sem a API renewal-operations (503 = schema não aplicado), o plano cai no modo local degradado que estes testes cobrem.
    if (path === 'renewal-operations') return json({ ok: false, error: 'Indisponível', code: 'schema_incompatible' }, 503);
    if (path === 'overview') return json(overview);
    if (path === 'members') return json({ ok: true, rows: members || [{ user_id: 'u1', role, display_name: 'Paula Nogueira' }], viewer_id: 'u1' });
    if (path === 'entities') return json({ ok: true, rows: entities || [{ id: ENTITY, legal_name: 'Vitta Varejo', kind: 'subsidiary', parent_id: null }], scope: 'group', can_admin: role === 'admin' });
    if (path === 'contract-import') return json({ ok: true, id: '00000000-0000-4000-8000-0000000000c9', next_task: null }, 201);
    return json({ ok: true, rows: [] });
  });
  return calls;
}

test('fila mostra o que pede ação, por urgência, com responsável, origem e destino', async ({ page }) => {
  await setup(page);
  await page.goto('/finance/providers.html');
  const center = page.locator('#relationship-center');
  await expect(center.getByRole('heading', { name: 'O que pede ação nos relacionamentos' })).toBeVisible();
  const items = center.locator('.rel-item');
  // Vencido primeiro; contrato longe do prazo não entra na fila.
  await expect(items.first()).toContainText('Vigência terminou');
  await expect(items.first()).toContainText('Adquirência lojas');
  await expect(center).not.toContainText('Linha longa');
  await expect(center.locator('[data-situation="window"]')).toContainText('aviso prévio de 60 dias registrado no cadastro');
  await expect(center.locator('[data-situation="window"]')).toContainText('Responsável pela relação contratual: Paula Nogueira (você)');
  await expect(center.locator('[data-situation="no_end"]')).toContainText('Responsável não informado no registro');
  await expect(center.locator('[data-situation="task_overdue"]')).toContainText('Revisar renovação');
  await expect(center.locator('[data-situation="negotiation"]')).toContainText('Revisão de MDR');
  await expect(center.locator('[data-situation="window"]')).toContainText('Origem: Contrato registrado pela empresa (carteira existente)');
  await expect(center.locator('[data-situation="window"]').getByRole('link', { name: /Decidir renovação no contrato/ })).toHaveAttribute('href', /contracts\.html\?abrir=contrato#contract-00000000-0000-4000-8000-0000000000c1/);
  for (const banned of [/melhor/i, /recomendad/i, /score/i]) await expect(center.getByText(banned)).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('filtros por instituição, entidade, condição e situação recortam a fila', async ({ page }) => {
  await setup(page);
  await page.goto('/finance/providers.html');
  const center = page.locator('#relationship-center');
  await center.getByLabel('Instituição').selectOption(P_NEXO);
  await expect(center.locator('.rel-item')).toHaveCount(2);
  await expect(center).not.toContainText('Capital de giro 2025');
  await center.getByLabel('Instituição').selectOption('');
  await center.getByLabel('Entidade').selectOption(ENTITY);
  await expect(center.locator('.rel-item')).toHaveCount(2);
  await center.getByLabel('Entidade').selectOption('');
  await center.getByLabel('Condição').selectOption('cash_management');
  await expect(center.locator('.rel-item')).toHaveCount(1);
  await expect(center.locator('.rel-item')).toContainText('Término não informado');
  await center.getByLabel('Condição').selectOption('');
  await center.getByLabel('Situação').selectOption('negotiation');
  await expect(center.locator('.rel-item')).toHaveCount(1);
});

test('instituição sem contrato: registrar o existente já com a instituição e seguir para o contrato', async ({ page }) => {
  const calls = await setup(page);
  await page.goto('/finance/providers.html');
  const center = page.locator('#relationship-center');
  await center.getByText(/1 instituição sem contrato vigente registrado/).click();
  await center.locator('.rel-missing-row', { hasText: 'Banco Novo' }).getByRole('button', { name: 'Registrar contrato existente' }).click();
  const form = page.locator('#contract-import-form');
  await expect(form.getByLabel(/^Instituição financeira/)).toHaveValue(P_NOVO);
  await form.getByLabel(/^Título/).fill('Conta e cobrança');
  await form.getByLabel(/^Início/).fill(day(-30));
  await form.getByLabel(/^Fim/).fill(day(335));
  // Aviso prévio não é presumido: sem valor, o registro não é enviado.
  await page.getByRole('button', { name: 'Revisar registro', exact: true }).click();
  await expect(form.getByText(/Informe o aviso prévio/)).toBeVisible();
  expect(calls.some((c) => c.path === 'contract-import')).toBe(false);
  await form.getByLabel(/^Aviso prévio/).fill('45');
  await page.getByRole('button', { name: 'Revisar registro', exact: true }).click();
  await page.getByRole('button', { name: 'Confirmar registro', exact: true }).click();
  await expect.poll(() => calls.find((c) => c.path === 'contract-import')?.body).toMatchObject({ provider_id: P_NOVO, renewal_notice_days: 45 });
  await expect(page).toHaveURL(/contracts\.html\?abrir=contrato#contract-00000000-0000-4000-8000-0000000000c9/);
});

test('leitor vê a fila sem ação de registro', async ({ page }) => {
  await setup(page, { role: 'viewer' });
  await page.goto('/finance/providers.html');
  const center = page.locator('#relationship-center');
  await expect(center.locator('.rel-item').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Registrar contrato existente' })).toHaveCount(0);
  // O contrato com aviso vencido continua na fila; decidir é de quem gere, abrir é de todos.
  await expect(center.locator('.rel-item', { hasText: 'Adquirência lojas' }).getByRole('link', { name: /^Abrir contrato/ })).toBeVisible();
  await expect(center.getByRole('link', { name: /Decidir renovação|Encerrar contrato/ })).toHaveCount(0);
});

test('workspace da instituição separa término, marco de aviso prévio e tarefa operacional', async ({ page }) => {
  await setup(page);
  await page.route('**/api/finance/provider-relationship**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    ok: true, provider: { id: P_ATLAS, name: 'Atlas Bank' }, neutrality: 'Fatos do histórico da empresa.', contracts: OVERVIEW.contracts.filter((row) => row.provider_id === P_ATLAS),
    tasks: OVERVIEW.tasks, facilities: [], rfqs: [], invites: [], proposals: [], balances: [], contacts: [], issues: [], relationships: [], map: [], timeline: [], reviews: [], templates: [],
    metrics: { invited: 0, responded: 0, response_rate: null, median_response_days: null, active_contracts: 3, open_issues: 0, median_resolution_days: null, definitions: {} } }) }));
  await page.goto(`/finance/providers.html?provider_id=${P_ATLAS}`);
  const attention = page.getByRole('dialog', { name: 'Atlas Bank' }).locator('.rel-attention');
  await expect(attention).toContainText(/Decidir renovação até .*: Capital de giro 2025/);
  await expect(attention).toContainText('60 dias registrados no cadastro; confira no documento');
  await expect(attention).toContainText(/Término contratual em/);
  await expect(attention).toContainText('Tarefa: Revisar renovação');
  await expect(attention).toContainText('responsável não definido');
  // Leva à tarefa específica (a lista de tarefas destaca e rola até ela), não à lista genérica.
  await expect(attention.getByRole('link', { name: 'Abrir tarefa' })).toHaveAttribute('href', /\/finance\/tasks\.html#task-[\w-]+$/);
});

test('marcos em aberto do mesmo plano são uma pendência só, na fila e na instituição, e levam ao plano', async ({ page }) => {
  await setup(page);
  const PLAN = '00000000-0000-4000-8000-0000000000d0';
  const step = (n, title) => ({ id: `00000000-0000-4000-8000-0000000000d${n}`, title: `Implantação: ${title}`, due_on: day(20), status: 'open', related_type: 'contract', related_id: OVERVIEW.contracts.find((row) => row.provider_id === P_ATLAS).id, assignee_id: null,
    source: { kind: 'implementation', id: PLAN, item: `00000000-0000-4000-8000-0000000000e${n}`, position: n } });
  const tasks = [step(6, 'Ativação de preços'), step(4, 'Estabelecimentos'), step(5, 'Homologação')];
  await page.route('**/api/finance/overview**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...OVERVIEW, tasks }) }));
  await page.route('**/api/finance/provider-relationship**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    ok: true, provider: { id: P_ATLAS, name: 'Atlas Bank' }, neutrality: 'Fatos.', contracts: [], tasks, facilities: [], rfqs: [], invites: [], proposals: [], balances: [], contacts: [], issues: [], relationships: [], map: [], timeline: [], reviews: [], templates: [],
    metrics: { invited: 0, responded: 0, response_rate: null, median_response_days: null, active_contracts: 0, open_issues: 0, median_resolution_days: null, definitions: {} } }) }));
  await page.goto('/finance/providers.html');
  const item = page.locator('#relationship-center [data-situation="task"]');
  await expect(item).toHaveCount(1);
  await expect(item).toContainText('Implantação: 3 marcos em aberto');
  await expect(item).toContainText('O próximo é Estabelecimentos.');
  await expect(item.getByRole('link', { name: 'Abrir o plano' })).toHaveAttribute('href', `/finance/implementations.html?id=${PLAN}`);
  await page.goto(`/finance/providers.html?provider_id=${P_ATLAS}`);
  const attention = page.getByRole('dialog', { name: 'Atlas Bank' }).locator('.rel-attention');
  await expect(attention.locator('.milestone-row', { hasText: 'Implantação' })).toHaveCount(1);
  await expect(attention.getByRole('link', { name: 'Abrir o plano' })).toHaveAttribute('href', `/finance/implementations.html?id=${PLAN}`);
});

const atlasRelationship = () => (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
  ok: true, provider: { id: P_ATLAS, name: 'Atlas Bank' }, neutrality: 'Fatos do histórico da empresa.', contracts: OVERVIEW.contracts.filter((row) => row.provider_id === P_ATLAS),
  tasks: [], facilities: [], rfqs: [], invites: [], proposals: [], balances: [], contacts: [], issues: [], relationships: [], map: [], timeline: [], reviews: [], templates: [],
  metrics: { invited: 0, responded: 0, response_rate: null, median_response_days: null, active_contracts: 3, open_issues: 0, median_resolution_days: null, definitions: {} } }) });

test('relacionamento da instituição: prazo de renovação inicia a renegociação sem sair do contexto', async ({ page }) => {
  const RENEWAL = '00000000-0000-4000-8000-0000000000da';
  await setup(page);
  const posted = [];
  await page.route('**/api/finance/provider-relationship**', atlasRelationship());
  await page.route('**/api/finance/contract-renewal-rfq', (route) => { posted.push(route.request().postDataJSON()); return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ok: true, id: RENEWAL }) }); });
  await page.goto(`/finance/providers.html?provider_id=${P_ATLAS}`);
  const attention = page.getByRole('dialog', { name: 'Atlas Bank' }).locator('.rel-attention');
  const row = attention.locator('.milestone-row', { hasText: 'Capital de giro 2025' });
  await expect(row.getByRole('link', { name: 'Abrir contrato' })).toBeVisible();
  // Só o contrato de crédito com prazo ganha a ação; "término não informado" (pacote de serviços) não.
  await expect(attention.getByRole('button', { name: /renegociação/ })).toHaveCount(1);
  await row.getByRole('button', { name: /Iniciar renegociação: Capital de giro 2025/ }).click();
  await expect(page.getByRole('dialog', { name: /Iniciar renegociação/ })).toContainText('Nenhuma instituição é convidada automaticamente');
  await page.getByRole('dialog', { name: /Iniciar renegociação/ }).getByRole('button', { name: 'Criar rascunho' }).click();
  await page.waitForURL(new RegExp(`rfq\\.html\\?id=${RENEWAL}&de=relacionamento$`));
  expect(posted).toHaveLength(1);
  expect(posted[0]).toEqual({ organization_id: ORG, contract_id: '00000000-0000-4000-8000-0000000000c1' });
});

test('relacionamento da instituição: leitor vê o prazo sem a ação de renegociar', async ({ page }) => {
  const calls = await setup(page, { role: 'viewer' });
  await page.route('**/api/finance/provider-relationship**', atlasRelationship());
  await page.goto(`/finance/providers.html?provider_id=${P_ATLAS}`);
  const attention = page.getByRole('dialog', { name: 'Atlas Bank' }).locator('.rel-attention');
  await expect(attention).toContainText(/Decidir renovação até .*: Capital de giro 2025/);
  await expect(attention.getByRole('button', { name: /renegociação/ })).toHaveCount(0);
  expect(calls.filter((c) => c.path === 'contract-renewal-rfq')).toHaveLength(0);
});

test('workspace da instituição sem contrato vigente oferece registrar o existente', async ({ page }) => {
  await setup(page);
  await page.route('**/api/finance/provider-relationship**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    ok: true, provider: { id: P_NOVO, name: 'Banco Novo' }, neutrality: 'Fatos.', contracts: [], facilities: [], rfqs: [], invites: [], proposals: [], balances: [], contacts: [], issues: [], relationships: [], map: [], timeline: [], reviews: [], templates: [],
    metrics: { invited: 0, responded: 0, response_rate: null, median_response_days: null, active_contracts: 0, open_issues: 0, median_resolution_days: null, definitions: {} } }) }));
  await page.goto(`/finance/providers.html?provider_id=${P_NOVO}`);
  // Aviso com botão ao lado: em tela estreita o botão desce, e o texto não fica numa coluna de poucas letras.
  const start = page.getByRole('dialog', { name: 'Banco Novo' }).locator('.rel-start'), size = page.viewportSize();
  await page.setViewportSize({ width: 360, height: 800 });
  expect(await start.evaluate((box) => box.querySelector('span').clientWidth || box.children[1].getBoundingClientRect().width)).toBeGreaterThan(180);
  expect(await start.evaluate((box) => { const body = box.closest('.drawer-body'); return body.scrollWidth - body.clientWidth; })).toBeLessThanOrEqual(0);
  await page.setViewportSize(size);
  await start.getByRole('button', { name: 'Registrar contrato existente' }).click();
  await expect(page.locator('#contract-import-form').getByLabel(/^Instituição financeira/)).toHaveValue(P_NOVO);
});

test('uma negociação com várias instituições vira um item só; coleta encerrada não parece prazo perdido', async ({ page }) => {
  const rfq = { id: '00000000-0000-4000-8000-0000000000d2', title: 'Nova linha de R$ 12 milhões', product: 'credit', status: 'comparing', revision: 1, response_deadline: day(-3), owner_name: 'Paula Nogueira',
    invites: [{ provider_id: P_ATLAS, provider_name: 'Atlas Bank', status: 'accepted' }, { provider_id: P_NEXO, provider_name: 'Nexo Payments', status: 'accepted' }, { provider_id: P_NOVO, provider_name: 'Banco Novo', status: 'invited' }], proposals: [] };
  await setup(page);
  await page.route('**/api/finance/overview**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...OVERVIEW, rfqs: [rfq], tasks: [] }) }));
  await page.goto('/finance/providers.html');
  const center = page.locator('#relationship-center');
  const negotiation = center.locator('[data-situation="negotiation"]');
  await expect(negotiation).toHaveCount(1);
  await expect(negotiation).toContainText('Atlas Bank, Nexo Payments, Banco Novo');
  await expect(negotiation).toContainText(/coleta encerrada \(prazo era/);
  await expect(negotiation).toContainText('3 instituições convidadas, 2 com convite aceito');
  await expect(negotiation.getByRole('button', { name: /Relacionamento com/ })).toHaveCount(0);
  await center.getByLabel('Instituição').selectOption(P_NOVO);
  await expect(center.locator('[data-situation="negotiation"]')).toHaveCount(1);
});

test('workspace preserva aviso ausente sem reaproveitar o resumo antigo', async ({ page }) => {
  await setup(page);
  const withoutNotice = OVERVIEW.contracts.filter((row) => row.provider_id === P_ATLAS).map(({ renewal_notice_days, ...row }) => row);
  await page.route('**/api/finance/provider-relationship**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    ok: true, provider: { id: P_ATLAS, name: 'Atlas Bank' }, neutrality: 'Fatos.', contracts: withoutNotice, facilities: [], rfqs: [], invites: [], proposals: [], balances: [], contacts: [], issues: [], relationships: [], map: [], timeline: [], reviews: [], templates: [],
    metrics: { invited: 0, responded: 0, response_rate: null, median_response_days: null, active_contracts: 3, open_issues: 0, median_resolution_days: null, definitions: {} } }) }));
  await page.goto(`/finance/providers.html?provider_id=${P_ATLAS}`);
  const attention = page.getByRole('dialog', { name: 'Atlas Bank' }).locator('.rel-attention');
  await expect(attention).not.toContainText('60 dias registrados no cadastro');
  await expect(attention).toContainText('Aviso prévio não informado');
});

// Resposta sintética da API: valida a interface, não substitui prova de RLS real.
test('workspace consulta tarefas próprias, expande a fila e atualiza sem o cache global', async ({ page }, testInfo) => {
  await setup(page);
  let reads = 0;
  await page.route('**/api/finance/provider-relationship**', route => {
    reads++;
    if (reads > 2) return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'Relacionamento indisponível' }) });
    const tasks = reads === 1 ? Array.from({ length: 8 }, (_, i) => ({ id: `fresh-${i}`, title: `Pendência atual ${i}`, status: 'open', due_on: day(-10 + i), related_type: 'contract', related_id: OVERVIEW.contracts[0].id, assignee_name: 'Ana', assignee_id: 'u2' })) : [];
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      ok: true, provider: { id: P_ATLAS, name: 'Atlas Bank' }, neutrality: 'Fatos.', contracts: OVERVIEW.contracts.filter(row => row.provider_id === P_ATLAS), tasks,
      facilities: [], rfqs: [], invites: [], proposals: [], balances: [], contacts: [], issues: [], relationships: [], map: [], timeline: [], reviews: [], templates: [], coverage: { tasks_truncated: false },
      metrics: { invited: 0, responded: 0, response_rate: null, median_response_days: null, active_contracts: 3, open_issues: 0, median_resolution_days: null, definitions: {} }
    }) });
  });
  await page.goto(`/finance/providers.html?provider_id=${P_ATLAS}`);
  const dialog = page.getByRole('dialog', { name: 'Atlas Bank' });
  await expect(dialog.locator('.rel-attention')).toBeVisible();
  if (process.env.RELATIONSHIP_CAPTURE) await page.screenshot({ path: `reports/relationship-${process.env.RELATIONSHIP_CAPTURE}-${testInfo.project.name}.png`, fullPage: true });
  await expect(dialog).toContainText('Tarefa: Pendência atual 0');
  await expect(dialog).not.toContainText('Tarefa: Revisar renovação');
  await dialog.getByText(/Ver mais .* pendências deste recorte/).click();
  await expect(dialog).toContainText('Tarefa: Pendência atual 7');
  await expect(dialog.locator('.rel-attention').getByRole('link', { name: 'Abrir tarefa' })).toHaveCount(8);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await dialog.getByRole('button', { name: 'Atualizar relacionamento' }).click();
  await expect.poll(() => reads).toBe(2);
  await expect(dialog).not.toContainText('Tarefa: Pendência atual');
  await expect(dialog).not.toContainText('Tarefa: Revisar renovação');
  await dialog.getByRole('button', { name: 'Atualizar relacionamento' }).click();
  await expect.poll(() => reads).toBe(3);
  await expect(dialog).toContainText('Relacionamento indisponível');
  await expect(dialog.locator('.rel-attention')).toHaveCount(0);
});

function pagedRelationship(extra = {}) {
  return { ok:true, provider:{id:P_ATLAS,name:'Atlas Bank'}, neutrality:'Fatos.',
    contracts:OVERVIEW.contracts.filter(row=>row.provider_id===P_ATLAS), tasks:[],
    facilities:[],rfqs:[],invites:[],proposals:[],balances:[],contacts:[],issues:[],relationships:[],map:[],timeline:[],reviews:[],templates:[],
    metrics:{invited:0,responded:0,response_rate:null,median_response_days:null,active_contracts:3,open_issues:0,median_resolution_days:null,definitions:{}}, ...extra };
}

test('relacionamento continua contratos e tarefas; erro parcial preserva o que já foi consultado', async ({page}, testInfo) => {
  await setup(page, {role:'viewer'});
  let taskPages=0;
  const task={id:'page-task-1',title:'Revisar obrigação antiga',status:'open',due_on:day(-10),related_type:'contract',related_id:'outside-contract',assignee_name:null};
  await page.route('**/api/finance/provider-relationship**', route=>{
    const section=new URL(route.request().url()).searchParams.get('section');
    const reply=body=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(body)});
    if(section==='tasks') {
      taskPages++;
      if(taskPages===1)return reply({rows:null,page:{has_more:false}});
      return reply({rows:[task,{...task,id:'page-task-2',title:'Conferir documento',due_on:null,assignee_name:'Ana'}],page:{limit:50,has_more:false,next_cursor:null}});
    }
    if(section==='contracts')return reply({rows:[{...OVERVIEW.contracts[0],id:'outside-contract',title:'Contrato anterior recuperado'}],page:{limit:50,has_more:false,next_cursor:null}});
    return reply(pagedRelationship({tasks:[task],pages:{tasks:{limit:200,has_more:true,next_cursor:'task-next'},contracts:{limit:200,has_more:true,next_cursor:'contract-next'}}}));
  });
  await page.goto(`/finance/providers.html?provider_id=${P_ATLAS}`);
  const dialog=page.getByRole('dialog',{name:'Atlas Bank'});
  await expect(dialog.getByText('Tarefa: Revisar obrigação antiga',{exact:true})).toBeVisible();
  if(process.env.CONTINUITY_CAPTURE)await page.screenshot({path:`reports/continuity-${process.env.CONTINUITY_CAPTURE}-${testInfo.project.name}.png`});
  await dialog.getByRole('button',{name:'Carregar mais tarefas',exact:true}).click();
  await expect(dialog.locator('.rel-page-error')).toContainText('Não conseguimos carregar a continuação');
  await expect(dialog.getByText('Tarefa: Revisar obrigação antiga',{exact:true})).toBeVisible();
  await dialog.getByRole('button',{name:'Carregar mais tarefas',exact:true}).click();
  await expect(dialog).toContainText('Tarefa: Conferir documento');
  await expect(dialog).toContainText('Sem prazo definido · responsável Ana');
  await expect(dialog.getByText('Tarefa: Revisar obrigação antiga',{exact:true})).toHaveCount(1);
  await expect(dialog.locator('.rel-tasks-pages')).toContainText('2 tarefas abertas carregadas');
  await dialog.getByRole('button',{name:'Carregar mais contratos',exact:true}).focus();
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('link',{name:'Contrato anterior recuperado'})).toHaveAttribute('href',/contract-outside-contract$/);
  await expect(dialog.locator('.rel-contracts-pages')).toContainText('4 contratos carregados');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
  await expect(dialog.getByRole('button',{name:'Registrar contrato existente'})).toHaveCount(0);
});

test('atualizar descarta página atrasada e reconsulta tarefas concluídas', async ({page}) => {
  await setup(page);
  let reads=0, pendingRoute;
  await page.route('**/api/finance/provider-relationship**',route=>{
    if(new URL(route.request().url()).searchParams.has('section')){ pendingRoute=route; return; }
    reads++;
    return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(pagedRelationship({tasks:reads===1?[{id:'old-task',title:'Tarefa a concluir',status:'open',due_on:day(-1)}]:[],pages:{tasks:{limit:200,has_more:reads===1,next_cursor:reads===1?'next':null},contracts:{limit:200,has_more:false,next_cursor:null}}}))});
  });
  await page.goto(`/finance/providers.html?provider_id=${P_ATLAS}`);
  const dialog=page.getByRole('dialog',{name:'Atlas Bank'});
  await dialog.getByRole('button',{name:'Carregar mais tarefas',exact:true}).click();
  await expect.poll(()=>Boolean(pendingRoute)).toBe(true);
  await dialog.getByRole('button',{name:'Atualizar relacionamento'}).click();
  await expect.poll(()=>reads).toBe(2);
  await expect(dialog).not.toContainText('Tarefa a concluir');
  await pendingRoute.fulfill({status:200,contentType:'application/json',body:JSON.stringify({rows:[{id:'late-task',title:'Resposta obsoleta',status:'open',due_on:day(-3)}],page:{limit:50,has_more:false,next_cursor:null}})});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await expect(dialog).not.toContainText('Resposta obsoleta');
  await expect(dialog.locator('.rel-tasks-pages')).toContainText('0 tarefas abertas carregadas');
});

// ---------------------------------------------------------- Central 3.0
const UNIT = '00000000-0000-4000-8000-0000000000e2';
const OUTSIDE = '00000000-0000-4000-8000-0000000000c8';

test('central 3.0: responsável por tipo, "você", pessoa sem acesso e tarefa sem responsável não se confundem', async ({ page }) => {
  const overview = structuredClone(OVERVIEW);
  overview.contracts[0].owner_id = 'u9';
  overview.tasks.push({ id: '00000000-0000-4000-8000-0000000000f2', title: 'Coletar aditivo', due_on: null, status: 'open', related_type: 'contract', related_id: overview.contracts[2].id, assignee_id: 'u2' });
  await setup(page, { overview, members: [{ user_id: 'u1', role: 'admin', display_name: 'Paula Nogueira' }, { user_id: 'u2', role: 'analyst', display_name: 'Rui Tavares' }] });
  await page.goto('/finance/providers.html');
  const center = page.locator('#relationship-center');
  await expect(center.locator('[data-situation="window"]')).toContainText('Responsável pela relação contratual: pessoa sem acesso atual à organização');
  await expect(center.locator('[data-situation="window"]')).not.toContainText(/Responsável[^.]*: Membro\b/);
  await expect(center.locator('[data-situation="task_overdue"]')).toContainText('Tarefa sem responsável');
  const own = center.locator('.rel-item', { hasText: 'Coletar aditivo' });
  await expect(own).toContainText('Responsável pela tarefa: Rui Tavares');
  await expect(own).toContainText('Sem prazo definido (não é atraso).');
  await expect(own).toHaveAttribute('data-situation', 'task');
  await expect(own).toContainText('Você pode agir neste item.');
});

test('central 3.0: tarefa de contrato fora do recorte aparece com link ao contrato, sem instituição inventada', async ({ page }) => {
  const overview = structuredClone(OVERVIEW);
  overview.tasks.push({ id: '00000000-0000-4000-8000-0000000000f3', title: 'Enviar balanço ao banco', due_on: day(3), status: 'open', related_type: 'contract', related_id: OUTSIDE, assignee_id: null });
  await setup(page, { overview });
  await page.goto('/finance/providers.html');
  const item = page.locator('#relationship-center .rel-item', { hasText: 'Enviar balanço ao banco' });
  await expect(item).toContainText('Instituição do contrato não carregada');
  await expect(item).toContainText('Entidade não carregada');
  await expect(item).toContainText('contrato fora dos contratos carregados');
  await expect(item.getByRole('link', { name: 'Contrato', exact: true })).toHaveAttribute('href', new RegExp(`contracts\\.html\\?abrir=contrato#contract-${OUTSIDE}$`));
  await expect(item.getByRole('button', { name: /Relacionamento/ })).toHaveCount(0);
});

test('central 3.0: entidade em cada item; filtro pela entidade-mãe inclui a unidade', async ({ page }) => {
  const overview = structuredClone(OVERVIEW);
  overview.contracts[0].legal_entity_id = UNIT;
  await setup(page, { overview, entities: [{ id: ENTITY, legal_name: 'Vitta Varejo', kind: 'subsidiary', parent_id: null, status: 'active' }, { id: UNIT, legal_name: 'Loja Centro', kind: 'business_unit', parent_id: ENTITY, status: 'active' }] });
  await page.goto('/finance/providers.html');
  const center = page.locator('#relationship-center');
  await expect(center.locator('[data-situation="expired"]')).toContainText('Vitta Varejo');
  await center.getByLabel('Entidade').selectOption(ENTITY);
  await expect(center.locator('[data-situation="window"]', { hasText: 'Capital de giro 2025' })).toContainText('Loja Centro');
  await expect(center.locator('.rel-item', { hasText: 'Pacote de serviços' })).toHaveCount(0);
});

test('central 3.0: recorte no limite do resumo é declarado; "nada pendente" não vira garantia', async ({ page }) => {
  const overview = structuredClone(OVERVIEW);
  overview.rfqs = []; overview.tasks = [];
  overview.contracts = Array.from({ length: 200 }, (_, i) => contract(`00000000-0000-4000-8000-${String(100000000000 + i)}`, { provider_id: P_ATLAS, provider_name: 'Atlas Bank', product: 'credit', title: `Linha ${i}`, ends_on: day(900) }));
  await setup(page, { overview });
  await page.goto('/finance/providers.html');
  const center = page.locator('#relationship-center');
  await expect(center.locator('#rel-center-scope')).toContainText('chegou ao limite em contratos');
  await expect(center).toContainText('pode haver pendências fora dele');
});

test('central 3.0: leitor vê quem pode agir sem receber a ação como sua', async ({ page }) => {
  await setup(page, { role: 'viewer' });
  await page.goto('/finance/providers.html');
  const item = page.locator('#relationship-center [data-situation="window"]');
  await expect(item).toContainText('Pode agir: administração e gestão financeira; seu papel acompanha.');
  await expect(page.locator('#relationship-center [data-situation="task_overdue"]')).toContainText('Pode agir: administração, gestão financeira e análise');
});

test('central 3.0: celular 390px e teclado percorrem a fila sem overflow', async ({ page }) => {
  await setup(page);
  // Resposta do Radar atrasada: o redesenho acontece com o foco já no link (corrida vista no WebKit).
  let release; const gate = new Promise((resolve) => { release = resolve; });
  await page.route('**/api/finance/opportunities?*', async (route) => { await gate; await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, rows: [], next: null, summary: [] }) }); });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/finance/providers.html');
  const first = page.locator('#relationship-center .rel-item').first().getByRole('link').first();
  await first.focus();
  await expect(first).toBeFocused();
  // Sinais do Radar chegam depois e redesenham a fila: o foco do teclado continua no mesmo link.
  release();
  await expect(page.locator('#rel-radar-note')).toContainText('Nenhum sinal ativo');
  await expect(first).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

// Radar: sinais do Opportunity Engine entram na mesma fila, com motivo, estado,
// origem (regra da empresa) e destino ao detalhe persistido. Sem decisão automática.
test('radar traz sinais das regras da empresa para a fila, por instituição, com destino ao detalhe', async ({ page }) => {
  const OPP = '00000000-0000-4000-8000-0000000000a9';
  const opportunityCalls = [];
  await setup(page);
  await page.route('**/api/finance/opportunities?*', async (route) => {
    const u = new URL(route.request().url()); opportunityCalls.push(Object.fromEntries(u.searchParams));
    const rows = u.searchParams.get('status') === 'open'
      ? [{ id: OPP, cells: ['Diferença de tarifa aguardando revisão', 'Diferença de tarifa (comparável) em TED, 01/09/2026 – 30/09/2026, sem revisão iniciada.', '10/10/2026 (vencido)', 'Revisar tarifa', 'Aberta'], context: { status: 'open', deadline: '2026-10-10', overdue: true, provider_id: P_NEXO, legal_entity_id: ENTITY, source_object_type: 'fee_variance', source_href: '/finance/fees.html?id=v1', linked_rfq_id: null } }] : [];
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, rows, next: null, summary: [] }) });
  });
  await page.goto('/finance/providers.html');
  const center = page.locator('#relationship-center');
  const signal = center.locator('[data-situation="signal_overdue"]');
  await expect(signal).toContainText('Diferença de tarifa aguardando revisão');
  await expect(signal).toContainText('Regra de oportunidade configurada pela sua empresa · estado: Aberta');
  await expect(signal.getByRole('link', { name: /Ver sinal: revisar tarifa/ })).toHaveAttribute('href', new RegExp(`opportunities\\.html\\?id=${OPP}`));
  await expect(center.locator('#rel-radar-note')).toContainText('1 sinal ativo');
  await expect(signal).toContainText('Nexo Payments');
  await expect(signal).toContainText('Vitta Varejo');
  await expect(signal.getByRole('link', { name: 'Origem do sinal' })).toHaveAttribute('href', /fees\.html\?id=v1/);
  expect(new Set(opportunityCalls.map((c) => c.status))).toEqual(new Set(['open', 'acknowledged', 'under_review']));
  await center.getByLabel('Instituição').selectOption(P_ATLAS);
  await expect(center.locator('#rel-radar-note')).toContainText('ligados a Atlas Bank');
  expect(opportunityCalls.some((c) => c.provider_id === P_ATLAS)).toBe(true);
  for (const banned of [/melhor/i, /recomendad/i, /score/i]) await expect(center.getByText(banned)).toHaveCount(0);
});

test('o mesmo prazo aparece uma vez: tarefa de renovação no contrato, sinal dentro do item que o resolve', async ({ page }) => {
  const [C1, PERIOD] = [OVERVIEW.contracts[0].id, '00000000-0000-4000-8000-0000000000ab'];
  const task = (n, title, source, extra) => ({ id: `00000000-0000-4000-8000-0000000000f${n}`, title, due_on: day(-2), status: 'open', related_type: 'contract', related_id: C1, assignee_id: null, record_owner_id: 'u1', source, ...extra });
  await setup(page, { overview: { ...OVERVIEW, tasks: [task(1, 'Revisar renovação do contrato antes do aviso prévio', { kind: 'renewal', id: C1 }), task(2, 'Obrigação: Dívida líquida / EBITDA', { kind: 'covenant', id: PERIOD }),
    task(3, 'Revisar renovação do contrato antes do aviso prévio', { kind: 'renewal', id: OVERVIEW.contracts[3].id }, { related_id: OVERVIEW.contracts[3].id, due_on: day(640) })] } });
  const signal = (n, type, label, source_href) => ({ id: `00000000-0000-4000-8000-0000000000d${n}`, cells: [label, 'Fato da regra', '', 'Avaliar', 'Aberta'],
    context: { status: 'open', opportunity_type: type, deadline: null, overdue: false, provider_id: P_ATLAS, legal_entity_id: null, source_href } });
  await page.route('**/api/finance/opportunities?*', (route) => route.fulfill({ json: { ok: true, next: null, summary: [], rows: new URL(route.request().url()).searchParams.get('status') !== 'open' ? [] : [
    signal(1, 'covenant_awaiting_data', 'Covenant aguardando dados', `/finance/covenants.html?id=${PERIOD}`),
    signal(2, 'contract_renewal', 'Renovação de contrato se aproxima', `/finance/contracts.html?abrir=contrato#contract-${C1}`),
    signal(3, 'contract_without_sourcing', 'Contrato sem cotação', `/finance/contracts.html?abrir=contrato#contract-${C1}`)] } }));
  await page.goto('/finance/providers.html');
  const center = page.locator('#relationship-center');
  await expect(center.locator('#rel-radar-note')).toContainText('3 sinais ativos');
  const all = center.getByRole('button', { name: 'Mostrar todos' }); if (await all.isVisible()) await all.click();
  // A renovação que o contrato já pede não volta como tarefa; a do contrato longe do prazo continua, com quem responde por ele.
  const renewals = center.locator('.rel-item', { hasText: 'Revisar renovação do contrato' });
  await expect(renewals).toHaveCount(1);
  await expect(renewals).toContainText('Paula Nogueira (você)');
  await expect(renewals.getByRole('link', { name: 'Decidir a renovação' })).toHaveAttribute('href', new RegExp(`#contract-${OVERVIEW.contracts[3].id}$`));
  // Sinal do mesmo período e da mesma renovação vira um caminho no item. O que trata de outro assunto segue à parte.
  const links = (item) => item.getByRole('link', { name: 'Sinal da regra da empresa' });
  await expect(links(center.locator('.rel-item', { hasText: 'Dívida líquida / EBITDA' }))).toHaveAttribute('href', /opportunities\.html\?id=.*d1$/);
  await expect(links(center.locator('[data-situation="window"]'))).toHaveAttribute('href', /opportunities\.html\?id=.*d2$/);
  await expect(center.locator('[data-situation="signal"]')).toHaveCount(1);
  await expect(center.locator('[data-situation="signal"]')).toContainText('Contrato sem cotação');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});

test('radar indisponível não esconde a fila e diz o que aconteceu', async ({ page }) => {
  await setup(page);
  await page.route('**/api/finance/opportunities?*', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'falha' }) }));
  await page.goto('/finance/providers.html');
  const center = page.locator('#relationship-center');
  await expect(center.locator('#rel-radar-note')).toContainText('Sinais das regras da empresa indisponíveis agora');
  await expect(center.locator('[data-situation="expired"]')).toContainText('Adquirência lojas');
});

// Negotiation Studio: da fila ao rascunho ligado ao contrato, com origem,
// condições registradas, jornada e retorno — sem convidar instituição.
test('renegociação: fila inicia pelo contrato e a solicitação mostra origem, condições, jornada e retorno', async ({ page }) => {
  const RENEWAL = '00000000-0000-4000-8000-0000000000d9';
  const C1 = '00000000-0000-4000-8000-0000000000c1';
  const overview = { ...OVERVIEW, contracts: OVERVIEW.contracts.map((row) => row.id === C1 ? { ...row, main_conditions: 'CDI + 1,9% a.a.', cost_summary: null } : row),
    rfqs: [...OVERVIEW.rfqs, { id: RENEWAL, organization_id: ORG, title: 'Renovação: Capital de giro 2025', product: 'credit', status: 'draft', revision: 1, owner_id: 'u1', invites: [], proposals: [] }] };
  const renewal = overview.rfqs.at(-1);
  const calls = await setup(page, { overview });
  await page.route('**/api/finance/contract-renewal-rfq', (route) => route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ok: true, id: RENEWAL }) }));
  await page.route('**/api/finance/events?*', (route) => {
    const u = new URL(route.request().url());
    const rows = u.searchParams.get('entity_id') === RENEWAL ? [{ id: 'e1', entity_type: 'rfq', entity_id: RENEWAL, event_type: 'rfq_created_from_contract', happened_at: '2026-10-30T10:00:00Z', metadata: { contract_id: C1 } }] : [];
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, rows }) });
  });
  await page.goto('/finance/providers.html');
  const item = page.locator('#relationship-center [data-situation="window"]');
  // Adquirência/crédito em janela: iniciar; tarefa e negociação não ganham o botão.
  await expect(page.locator('#relationship-center [data-situation="negotiation"]').getByRole('button', { name: /renegociação/ })).toHaveCount(0);
  await item.getByRole('button', { name: /Iniciar renegociação/ }).click();
  await expect(page.getByRole('dialog')).toContainText('Nenhuma instituição é convidada automaticamente');
  await page.getByRole('dialog').getByRole('button', { name: 'Criar rascunho' }).click();
  await page.waitForURL(new RegExp(`rfq\\.html\\?id=${RENEWAL}&de=relacionamentos`));
  const origin = page.locator('#negotiation-origin');
  await expect(origin.getByRole('heading', { name: 'Renegociação de contrato existente' })).toBeVisible();
  // A origem cabe em uma linha; condições e etapas abrem a pedido e a falta de registro é contada no próprio título.
  await expect(origin.locator('.card-subtitle')).toContainText('Atlas Bank');
  await expect(origin.locator('[data-step="origin"]')).toBeHidden();
  await origin.getByText('Condições em vigor e etapas · 2 condições sem registro').click();
  await expect(origin.locator('[data-step="origin"]')).toBeVisible();
  await expect(origin).toContainText('CDI + 1,9% a.a.');
  await expect(origin).toContainText('60 dias (confira no documento)');
  // Custo e versão de referência (sem leitura de continuidade no mock) ficam ausentes, nunca inventados.
  await expect(origin.locator('dd.missing').filter({ hasText: 'Não informado' })).toHaveCount(2);
  await expect(origin.locator('[data-step="origin"]')).toHaveAttribute('data-state', 'done');
  await expect(origin.locator('[data-step="request"]')).toHaveAttribute('data-state', 'current');
  await expect(origin.locator('[data-step="proposals"]')).toContainText('sem convidar a instituição');
  await expect(origin.locator('[data-step="decision"]')).toHaveAttribute('data-state', 'todo');
  await expect(origin.locator('[data-step="contract"]')).toContainText('Depois da decisão');
  await expect(origin.getByRole('link', { name: 'Contrato de origem' })).toHaveAttribute('href', new RegExp(`contract-${C1}`));
  await expect(origin.getByRole('link', { name: 'Relacionamento com Atlas Bank' })).toHaveAttribute('href', new RegExp(`provider_id=${P_ATLAS}`));
  await expect(origin.getByRole('link', { name: 'Voltar à Central de Relacionamentos' })).toBeVisible();
  for (const banned of [/melhor/i, /recomendad/i, /vencedor sugerido/i]) await expect(origin.getByText(banned)).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  expect(calls.filter((c) => c.path === 'contract-renewal-rfq')).toHaveLength(0); // rota dedicada acima atendeu a chamada
  // Histórico que não pôde ser lido não entra na conta de condições sem registro.
  await page.route('**/api/finance/contract-negotiations?*', (route) => route.fulfill({ status: 503, json: { ok: false, error: 'Serviço temporariamente indisponível.' } }));
  await page.reload();
  await expect(origin).toContainText('não pôde ser consultado agora');
  await origin.getByText('Condições em vigor e etapas · 1 condição sem registro').click();
  await expect(origin.locator('.deflist-row').filter({ hasText: 'Versão de referência da renegociação' })).toContainText('Não pôde ser lida agora');
  // Proposta que a instituição enviou aparece nas etapas e no convite dela.
  Object.assign(renewal, { status: 'collecting', invites: [{ provider_id: P_ATLAS, provider_name: 'Atlas Bank', status: 'accepted' }], proposals: [{ id: 'p1', provider_id: P_ATLAS, provider_name: 'Atlas Bank', version: 1, status: 'submitted', terms: {} }] });
  await page.reload();
  await expect(origin.locator('.incumbent-onboarding')).toContainText('Já há proposta enviada por ela.');
  await origin.getByText('Condições em vigor e etapas · 1 condição sem registro').click();
  await expect(origin.locator('[data-step="proposals"]')).toHaveAttribute('data-state', 'done');
  await expect(origin.locator('[data-step="proposals"]')).toContainText('1 enviada pela instituição no portal');
});

test('renegociação: falha ao iniciar mantém o item e avisa que repetir não duplica', async ({ page }) => {
  await setup(page);
  await page.route('**/api/finance/contract-renewal-rfq', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'Serviço indisponível.' }) }));
  await page.goto('/finance/providers.html');
  const item = page.locator('#relationship-center [data-situation="window"]');
  await item.getByRole('button', { name: /Iniciar renegociação/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Criar rascunho' }).click();
  await expect(page.getByText(/Tentar de novo não cria duplicata/)).toBeVisible();
  await expect(item.getByRole('button', { name: /Iniciar renegociação/ })).toBeEnabled();
  await expect(page).toHaveURL(/providers\.html/);
});

test('renegociação: leitor vê a janela de renovação sem a ação de iniciar', async ({ page }) => {
  await setup(page, { role: 'viewer' });
  await page.goto('/finance/providers.html');
  await expect(page.locator('#relationship-center [data-situation="window"]')).toBeVisible();
  await expect(page.locator('#relationship-center').getByRole('button', { name: /renegociação/ })).toHaveCount(0);
});

test('renegociação: solicitação sem contrato de origem não ganha cartão; falha na origem é declarada', async ({ page }) => {
  await setup(page);
  let fail = false;
  await page.route('**/api/finance/events?*', (route) => fail ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"ok":false}' }) : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, rows: [] }) }));
  await page.goto('/finance/rfq.html?id=00000000-0000-4000-8000-0000000000d1');
  await expect(page.getByRole('heading', { name: 'Revisão de MDR' }).first()).toBeVisible();
  await expect(page.locator('#negotiation-origin')).toBeHidden();
  fail = true;
  await page.reload();
  await expect(page.locator('#negotiation-origin')).toContainText('Não foi possível consultar a origem');
});

// Economics Experience (Bloco A): o número vem do backend; a tela valida o
// que foi digitado, não normaliza o mix e não chama o resultado de economia.
const C_ACQ = '00000000-0000-4000-8000-0000000000c2';
const R_ACQ = '00000000-0000-4000-8000-0000000000d8';
const PROP = '00000000-0000-4000-8000-0000000000e9';
const ANALYSIS = (over = {}) => ({ valid: true, methodology: 'acquiring-processing-cost-v2', result_type: 'estimated_processing_charges', persistence: 'not_persisted',
  profile: { period_start: '2026-09-01', period_end: '2026-09-30', currency: 'BRL', monthly_volume: 100000, share_debit: 40, share_credit_cash: 30, share_credit_installment: 20, share_pix: 10, terminals: 2, source_reference: 'Extrato setembro' },
  sources: { contract: { id: C_ACQ, version: 3, effective_from: '2026-01-01', href: `/finance/contracts.html?abrir=contrato#contract-${C_ACQ}` }, proposal: { id: PROP, version: 2, rfq_id: R_ACQ, submitted_at: '2026-10-20T12:00:00Z', href: `/finance/rfq.html?id=${R_ACQ}` } },
  components: [
    { key: 'debit', unit: 'percent_of_volume', volume: 40000, share_pct: 40, contract_rate: 1.2, proposal_rate: 0.9, comparable: true, reasons: [], contract_cost: 480, proposal_cost: 360, difference: 120 },
    { key: 'credit_cash', unit: 'percent_of_volume', volume: 30000, share_pct: 30, contract_rate: 2.5, proposal_rate: 2.3, comparable: true, reasons: [], contract_cost: 750, proposal_cost: 690, difference: 60 },
    { key: 'credit_installment', unit: 'percent_of_volume', volume: 20000, share_pct: 20, contract_rate: 3, proposal_rate: 3.1, comparable: true, reasons: [], contract_cost: 600, proposal_cost: 620, difference: -20 },
    { key: 'pix', unit: 'percent_of_volume', volume: 10000, share_pct: 10, contract_rate: 0.5, proposal_rate: 0.4, comparable: true, reasons: [], contract_cost: 50, proposal_cost: 40, difference: 10 },
    { key: 'fixed_fees', unit: 'per_month', comparable: true, reasons: [], contract_cost: 100, proposal_cost: 130, difference: -30 }],
  comparable: true, reasons: [], totals: { currency: 'BRL', unit: 'period_total', contract_cost: 1980, proposal_cost: 1840, estimated_difference: 140 },
  conditions: { contract_settlement_days: 30, proposal_settlement_days: 2, contract_anticipation_pct_month: null, proposal_anticipation_pct_month: 1.5 },
  limitations: ['anticipation_not_modeled', 'taxes_not_modeled', 'contract_transition_costs_not_modeled'], ...over });

async function economicsSetup(page, { analysis = ANALYSIS(), proposals = null, external = [], economicsStatus = 200 } = {}) {
  const overview = { ...OVERVIEW, rfqs: [...OVERVIEW.rfqs, { id: R_ACQ, organization_id: ORG, title: 'Renovação: Adquirência lojas', product: 'acquiring', status: 'comparing', revision: 1, owner_id: 'u1',
    invites: [{ provider_id: P_NEXO, provider_name: 'Nexo Payments', status: 'accepted' }], proposals: [] }] };
  await setup(page, { overview });
  const posts = [];
  await page.route('**/api/finance/events?*', (route) => route.fulfill({ json: { ok: true, rows: new URL(route.request().url()).searchParams.get('entity_id') === R_ACQ
    ? [{ id: 'e1', entity_type: 'rfq', entity_id: R_ACQ, event_type: 'rfq_created_from_contract', happened_at: '2026-10-01T10:00:00Z', metadata: { contract_id: C_ACQ, contract_version: 3 } }] : [] } }));
  await page.route('**/api/finance/contract-negotiations?*', (route) => route.fulfill({ json: { ok: true, contract: { id: C_ACQ }, processes: [{ rfq: { id: R_ACQ, product: 'acquiring' }, origin: { contract_version: 3, version_recorded: true },
    proposals: proposals ?? [{ id: PROP, rfq_id: R_ACQ, provider_id: P_NEXO, status: 'submitted', current_version: 2, origin: 'institution_authenticated', versions: [{ version: 1, submitted_at: '2026-10-10T12:00:00Z' }, { version: 2, submitted_at: '2026-10-20T12:00:00Z' }] }],
    external_proposals: external, approvals: [], decisions: [], resulting_contracts: [], missing: ['human_decision_not_recorded', 'resulting_contract_not_recorded'] }] } }));
  await page.route('**/api/finance/acquiring-economics', async (route) => { posts.push(route.request().postDataJSON());
    await route.fulfill(economicsStatus === 200 ? { json: { ok: true, analysis } } : { status: economicsStatus, json: { ok: false, error: 'Serviço indisponível.' } }); });
  await page.goto(`/finance/rfq.html?id=${R_ACQ}`);
  return posts;
}
async function fillProfile(panel, { pix = '10' } = {}) {
  await panel.getByLabel('Proposta e versão analisada').selectOption({ index: 1 });
  await panel.getByLabel('Mês analisado').fill('2026-09');
  await panel.getByLabel('Moeda do volume').selectOption('BRL');
  await panel.getByLabel('Volume financeiro mensal (cartões e PIX)').fill('100000');
  await panel.getByLabel('Débito (% do volume)').fill('40');
  await panel.getByLabel('Crédito à vista (% do volume)').fill('30');
  await panel.getByLabel('Crédito parcelado (% do volume)').fill('20');
  await panel.getByLabel('PIX (% do volume)').fill(pix);
  await panel.getByLabel('Quantidade de terminais').fill('2');
  await panel.getByLabel('Fonte dos volumes').fill('Extrato setembro');
}

test('economics: versão de origem, mix validado sem correção e resultado do backend explicado', async ({ page }) => {
  const posts = await economicsSetup(page);
  const origin = page.locator('#negotiation-origin');
  await expect(origin).toContainText('Versão 3 (vigente quando a renegociação começou)');
  const panel = page.locator('#acquiring-economics');
  await expect(panel.getByLabel('Moeda do volume')).toHaveValue('');
  await fillProfile(panel, { pix: '5' });
  await panel.getByRole('button', { name: 'Calcular estimativa' }).click();
  await expect(panel.getByRole('alert').first()).toContainText('O mix soma 95%');
  expect(posts).toHaveLength(0);
  await panel.getByLabel('PIX (% do volume)').fill('10');
  await panel.getByRole('button', { name: 'Calcular estimativa' }).click();
  await expect(panel.locator('[data-totals="comparable"]')).toContainText('a proposta custaria R$ 140,00 a menos no mês');
  expect(posts[0]).toEqual({ organization_id: ORG, contract_id: C_ACQ, proposal_id: PROP, proposal_version: 2,
    profile: { period_start: '2026-09-01', period_end: '2026-09-30', currency: 'BRL', monthly_volume: 100000, share_debit: 40, share_credit_cash: 30, share_credit_installment: 20, share_pix: 10, terminals: 2, source_reference: 'Extrato setembro' } });
  await expect(panel.locator('[data-component="credit_installment"]')).toContainText('-R$ 20,00');
  await expect(panel).toContainText('Antecipação de recebíveis não está no cálculo.');
  await expect(panel).toContainText('Liquidação na proposta');
  await expect(panel.locator('dd.missing')).toContainText(['Não informada']);
  await expect(panel).toContainText('Nada foi gravado.');
  for (const banned of [/economia realizada:/i, /melhor proposta/i, /recomendad/i]) await expect(panel.getByText(banned)).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('economics: componente não comparável não vira total nem economia', async ({ page }) => {
  const analysis = ANALYSIS({ comparable: false, reasons: ['contract_fixed_fees_not_declared'], totals: { currency: 'BRL', unit: 'period_total', contract_cost: null, proposal_cost: null, estimated_difference: null },
    components: [...ANALYSIS().components.slice(0, 4), { key: 'fixed_fees', unit: 'per_month', comparable: false, reasons: ['contract_fixed_fees_not_declared'], contract_cost: null, proposal_cost: null, difference: null }] });
  await economicsSetup(page, { analysis });
  const panel = page.locator('#acquiring-economics');
  await fillProfile(panel);
  await panel.getByRole('button', { name: 'Calcular estimativa' }).click();
  await expect(panel.locator('[data-totals="not-comparable"]')).toContainText('Sem total');
  await expect(panel.getByText('Diferença estimada')).toHaveCount(0);
  await expect(panel.locator('[data-component="fixed_fees"]')).toContainText('ausência não é tarifa zero');
  await expect(panel.locator('[data-component="debit"]')).toContainText('R$ 120,00');
});

test('economics: erro de API preserva o formulário e permite repetir', async ({ page }) => {
  await economicsSetup(page, { economicsStatus: 503 });
  const panel = page.locator('#acquiring-economics');
  await fillProfile(panel);
  await panel.getByRole('button', { name: 'Calcular estimativa' }).click();
  await expect(panel.locator('.callout-danger')).toContainText('tentar de novo não grava nada');
  await expect(panel.getByLabel('Volume financeiro mensal (cartões e PIX)')).toHaveValue('100000');
  await expect(panel.getByRole('button', { name: 'Calcular estimativa' })).toBeEnabled();
});

test('economics: só proposta externa → sem cálculo e com explicação', async ({ page }) => {
  await economicsSetup(page, { proposals: [], external: [{ id: 'x1', origin: 'buyer_recorded_external', versions: [{ version: 1 }] }] });
  const panel = page.locator('#acquiring-economics');
  await expect(panel).toContainText('Ainda não há proposta enviada pela instituição no portal');
  await expect(panel).toContainText('canal externo');
  await expect(panel.getByRole('button', { name: 'Calcular estimativa' })).toHaveCount(0);
});

// Relationship 360°: situação "propostas aguardando análise" leva direto à
// comparação; sinal ligado a uma negociação abre a negociação.
test('360: coleta encerrada com proposta vira trabalho de comparação; sinal mostra a negociação ligada', async ({ page }) => {
  const R2 = '00000000-0000-4000-8000-0000000000d2', R3 = '00000000-0000-4000-8000-0000000000d3';
  // Mesmo formato do servidor: só vem proposta enviada, com `version` (loadProposalsWithTerms).
  const overview = { ...OVERVIEW, rfqs: [...OVERVIEW.rfqs, { id: R2, title: 'Capital de giro 2026', product: 'credit', status: 'comparing', revision: 1, response_deadline: day(-3), owner_id: 'u1',
    invites: [{ provider_id: P_ATLAS, provider_name: 'Atlas Bank', status: 'accepted' }], proposals: [{ id: 'p1', provider_id: P_ATLAS, version: 1, status: 'submitted' }] },
    { id: R3, title: 'Linha com aprovação pedida', product: 'credit', status: 'comparing', revision: 1, response_deadline: day(-3), owner_id: 'u1', pending_approval: true,
      invites: [{ provider_id: P_ATLAS, provider_name: 'Atlas Bank', status: 'accepted' }], proposals: [{ id: 'p2', provider_id: P_ATLAS, version: 2, status: 'revised' }, { id: 'p3', provider_id: P_NEXO, version: 1, status: 'submitted' }] }] };
  await setup(page, { overview });
  await page.route('**/api/finance/opportunities?*', (route) => route.fulfill({ json: { ok: true, next: null, summary: [], rows: new URL(route.request().url()).searchParams.get('status') === 'under_review'
    ? [{ id: 'o1', cells: ['Renovação de contrato se aproxima', 'Aviso prévio próximo.', '—', 'Avaliar abrir processo de cotação', 'Em revisão'], context: { status: 'under_review', deadline: null, overdue: false, provider_id: P_ATLAS, legal_entity_id: null, source_object_type: 'contract', source_href: '/finance/contracts.html', linked_rfq_id: R2 } }] : [] } }));
  await page.goto('/finance/providers.html');
  const waiting = page.locator('#relationship-center [data-situation="proposals_waiting"]');
  await expect(waiting).toContainText('Capital de giro 2026');
  await expect(waiting.getByRole('link', { name: /Comparar 1 proposta/ })).toHaveAttribute('href', new RegExp(`rfq\\.html\\?id=${R2}#comparacao`));
  // Com a aprovação pedida, a vez é de quem aprova: a fila leva à aprovação, não a outra comparação.
  const approving = page.locator('#relationship-center [data-situation="approval_running"]');
  await expect(approving).toContainText('Linha com aprovação pedida');
  await expect(approving.getByRole('link', { name: /Acompanhar aprovação/ })).toHaveAttribute('href', new RegExp(`rfq\\.html\\?id=${R3}#aprovacoes`));
  // Coleta aberta sem proposta continua "em andamento".
  await expect(page.locator('#relationship-center [data-situation="negotiation"]')).toContainText('Revisão de MDR');
  // A fila abre com os primeiros itens; o sinal em revisão vem depois da aprovação em andamento.
  await page.locator('#relationship-center').getByRole('button', { name: /Mostrar todos/ }).click();
  const signal = page.locator('#relationship-center [data-situation="signal_review"]');
  await expect(signal).toContainText('Atlas Bank');
  await expect(signal.getByRole('link', { name: 'Negociação ligada' })).toHaveAttribute('href', new RegExp(`rfq\\.html\\?id=${R2}`));
  await expect(signal).toContainText('Sem prazo registrado');
  await page.getByRole('button', { name: 'Consultas' }).click();
  const queries = page.getByRole('dialog', { name: 'Consultas do Arandu' });
  await queries.getByRole('button', { name: 'Quais negociações aguardam decisão?' }).click();
  const rows = queries.locator('.guided-rows li');
  await expect(rows.filter({ hasText: 'Capital de giro 2026' })).toContainText('Em avaliação · 1 proposta enviada pelo portal.');
  await expect(rows.filter({ hasText: 'Linha com aprovação pedida' })).toContainText('Aprovação em andamento · 2 propostas enviadas pelo portal.');
  await expect(rows.getByRole('link', { name: 'Linha com aprovação pedida' })).toHaveAttribute('href', new RegExp(`${R3}#aprovacoes`));
});

// Catálogo de produtos: suporte declarado vem do código (negociação só onde há
// formulário e motor); modalidade sem negociação oferece registrar o contrato.
const serveRegistry = (page, body = { ok: true, ...productRegistry() }, status = 200) => page.route('**/api/finance/product-registry', (route) => route.fulfill({ status, json: body }));
test('catálogo: busca, família, suporte real e ação apropriada por modalidade', async ({ page }) => {
  await setup(page);
  await serveRegistry(page);
  await page.goto('/finance/providers.html');
  await page.getByRole('button', { name: 'Catálogo de produtos' }).click();
  const drawerNode = page.getByRole('dialog', { name: 'Catálogo de produtos financeiros' });
  await expect(drawerNode.locator('.catalog-item').first()).toBeVisible();
  // Tela estreita: a etiqueta mais longa quebra a linha, e o botão de fechar não encolhe ao lado do subtítulo.
  const size = page.viewportSize();
  await page.setViewportSize({ width: 360, height: 800 });
  expect(await drawerNode.locator('.catalog-item').evaluateAll((items) => Math.max(...items.map((item) => item.scrollWidth - item.clientWidth)))).toBeLessThanOrEqual(0);
  expect(await drawerNode.locator('.drawer-body').evaluate((body) => body.getBoundingClientRect().right - Math.max(...[...body.querySelectorAll('.catalog-item')].map((item) => item.getBoundingClientRect().right)))).toBeGreaterThanOrEqual(16);
  expect((await drawerNode.getByRole('button', { name: 'Fechar painel' }).boundingBox()).width).toBeGreaterThanOrEqual(36);
  await page.setViewportSize(size);
  await drawerNode.getByLabel('Buscar produto financeiro').fill('fianca');
  const fianca = drawerNode.locator('.catalog-item').filter({ hasText: 'Fiança bancária' });
  await expect(fianca).toContainText('Registrar contrato com condições estruturadas');
  await expect(fianca).toContainText('Sem cálculo econômico');
  await expect(fianca.getByRole('link', { name: 'Iniciar negociação' })).toHaveCount(0);
  await expect(fianca.getByRole('link', { name: 'Registrar contrato existente' })).toHaveAttribute('href', /contracts\.html\?acao=registrar-contrato/);
  await drawerNode.getByLabel('Buscar produto financeiro').fill('');
  await drawerNode.getByLabel('Família').selectOption('acquiring');
  const acq = drawerNode.locator('.catalog-item').filter({ hasText: 'Adquirência de cartões' });
  await expect(acq).toContainText('Comparação econômica disponível');
  await expect(acq.getByRole('link', { name: 'Iniciar negociação' })).toHaveAttribute('href', /new-rfq\.html\?product=acquiring/);
  await drawerNode.getByLabel('Buscar produto financeiro').fill('xyz inexistente');
  await expect(drawerNode.getByRole('status')).toContainText('Outro produto financeiro');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('catálogo: as 30 modalidades e 10 famílias vêm da API; falha e versão inesperada são declaradas', async ({ page }) => {
  await setup(page);
  let mode = 'fail';
  await page.route('**/api/finance/product-registry', (route) => mode === 'fail' ? route.fulfill({ status: 500, json: { ok: false } })
    : route.fulfill({ json: { ok: true, ...productRegistry(), version: 'financial-product-registry-9' } }));
  await page.goto('/finance/providers.html');
  await page.getByRole('button', { name: 'Catálogo de produtos' }).click();
  const d = page.getByRole('dialog', { name: 'Catálogo de produtos financeiros' });
  await expect(d.getByRole('alert')).toContainText('Nenhuma modalidade foi presumida');
  mode = 'v9';
  await d.getByRole('button', { name: 'Tentar de novo' }).click();
  await expect(d).toContainText('versão que esta tela ainda não conhece');
  await expect(d.locator('.catalog-item')).toHaveCount(30);
  await expect(d.getByLabel('Família').locator('option')).toHaveCount(11);
  await expect(d.locator('.catalog-item[data-negotiable="true"]')).toHaveCount(8);
  for (const banned of [/CATALOG_ONLY|RFQ_ENABLED|ECONOMICS_ENABLED/]) await expect(d.getByText(banned)).toHaveCount(0);
});

test('catálogo: leitor vê o suporte sem ações de escrita', async ({ page }) => {
  await setup(page, { role: 'viewer' });
  await serveRegistry(page);
  await page.goto('/finance/providers.html');
  await page.getByRole('button', { name: 'Catálogo de produtos' }).click();
  await expect(page.locator('.catalog-item').first()).toBeVisible();
  await expect(page.locator('.catalog-item').getByRole('link')).toHaveCount(0);
});

// Consultas guiadas: sem modelo de IA, a tela diz isso; cada resposta lista registros com fonte.
test('consultas: respostas determinísticas com fonte e links; falha não inventa resposta', async ({ page }) => {
  await setup(page);
  let fail = false;
  await page.route('**/api/finance/opportunities?*', (route) => fail ? route.fulfill({ status: 500, json: { ok: false } })
    : route.fulfill({ json: { ok: true, next: null, summary: [], rows: [{ id: 'o1', cells: ['Diferença de tarifa aguardando revisão', 'TED acima do contratado.', '10/11/2026', 'Revisar tarifa', 'Em revisão'] }] } }));
  await page.goto('/finance/providers.html');
  await page.getByRole('button', { name: 'Consultas' }).click();
  const d = page.getByRole('dialog', { name: 'Consultas do Arandu' });
  await expect(d).toContainText('sem modelo de IA: nenhum texto é gerado');
  await d.getByRole('button', { name: 'Quais contratos precisam de atenção?' }).click();
  await expect(d.locator('.guided-answer')).toContainText('Adquirência lojas');
  await expect(d.locator('.guided-answer').getByRole('link', { name: /Capital de giro 2025/ })).toHaveAttribute('href', /contract-00000000-0000-4000-8000-0000000000c1/);
  await expect(d.locator('.guided-source')).toContainText('Fonte: Contratos vigentes carregados');
  await expect(d.locator('.guided-answer')).not.toContainText('Linha longa');
  await d.getByRole('button', { name: 'Quais instituições têm negociações em andamento?' }).click();
  await expect(d.locator('.guided-answer').getByRole('link', { name: 'Nexo Payments' })).toHaveAttribute('href', /provider_id=/);
  await d.getByRole('button', { name: 'Quais sinais do Radar estão em revisão?' }).click();
  await expect(d.locator('.guided-answer').getByRole('link', { name: 'Diferença de tarifa aguardando revisão' })).toHaveAttribute('href', /opportunities\.html\?id=o1/);
  fail = true;
  await d.getByRole('button', { name: 'Quais sinais do Radar estão em revisão?' }).click();
  await expect(d.getByRole('alert')).toContainText('Nenhuma resposta foi inventada');
});

// Linha do tempo do relacionamento: só eventos devolvidos pelo servidor, com
// origem, agrupados por mês, filtráveis e com link para a tela canônica. API SIMULADA.
test('histórico da instituição mostra origem, filtra por tipo e leva ao registro de origem', async ({ page }) => {
  await setup(page);
  const C1 = '00000000-0000-4000-8000-0000000000c1';
  const RFQ = '00000000-0000-4000-8000-0000000000d1';
  const timeline = [
    { at: '2026-10-02T14:00:00Z', kind: 'invite', text: 'Convidado para uma solicitação', ref: RFQ },
    { at: '2026-09-15T10:00:00Z', kind: 'issue', text: 'Pendência aberta: Tarifa divergente', ref: '00000000-0000-4000-8000-0000000000e9' },
    { at: '2026-09-20T10:00:00Z', kind: 'issue_closed', text: 'Pendência resolvida: Tarifa divergente', ref: '00000000-0000-4000-8000-0000000000e9' },
    { at: '2025-01-10', kind: 'contract', text: 'Contrato Capital de giro 2025 iniciado', ref: C1 },
    { at: '2026-08-01T10:00:00Z', kind: 'unknown_kind', text: 'Não deve aparecer', ref: null }
  ];
  await page.route('**/api/finance/provider-relationship**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    ok: true, provider: { id: P_ATLAS, name: 'Atlas Bank' }, neutrality: 'Fatos.', contracts: [], facilities: [], rfqs: [], invites: [], proposals: [], balances: [], contacts: [], issues: [], relationships: [], map: [], timeline, reviews: [], templates: [],
    metrics: { invited: 1, responded: 0, response_rate: 0, median_response_days: null, active_contracts: 0, open_issues: 0, median_resolution_days: null, definitions: {} } }) }));
  await page.goto(`/finance/providers.html?provider_id=${P_ATLAS}`);
  const history = page.getByRole('dialog', { name: 'Atlas Bank' }).locator('#rel-historico');
  await history.locator('summary').click();
  const items = history.locator('.rel-timeline-item');
  await expect(items).toHaveCount(4);
  await expect(history).not.toContainText('Não deve aparecer');
  await expect(history).toContainText('Origem: Convite para solicitação');
  await expect(history).toContainText('4 eventos');
  await expect(history.getByRole('link', { name: 'Convidado para uma solicitação' })).toHaveAttribute('href', `/finance/rfq.html?id=${RFQ}`);
  await expect(history.getByRole('link', { name: 'Contrato Capital de giro 2025 iniciado' })).toHaveAttribute('href', `/finance/contracts.html?abrir=contrato#contract-${C1}`);
  // Questão não tem tela própria: texto, sem link inventado.
  await expect(history.getByRole('link', { name: /Tarifa divergente/ })).toHaveCount(0);
  // Filtro agrupa questão aberta e encerrada e anuncia o recorte.
  const filter = history.getByRole('group', { name: 'Filtrar histórico por origem' });
  await expect(filter.getByRole('button', { name: 'Avaliações' })).toHaveCount(0);
  await filter.getByRole('button', { name: 'Questões' }).click();
  await expect(filter.getByRole('button', { name: 'Questões' })).toHaveAttribute('aria-pressed', 'true');
  await expect(items).toHaveCount(2);
  await expect(history.getByRole('status')).toContainText('2 eventos neste filtro');
  await filter.getByRole('button', { name: 'Tudo' }).click();
  await expect(items).toHaveCount(4);
});

test('histórico vazio diz que não há registro, sem filtros', async ({ page }) => {
  await setup(page);
  await page.route('**/api/finance/provider-relationship**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    ok: true, provider: { id: P_NOVO, name: 'Banco Novo' }, neutrality: 'Fatos.', contracts: [], facilities: [], rfqs: [], invites: [], proposals: [], balances: [], contacts: [], issues: [], relationships: [], map: [], timeline: [], reviews: [], templates: [],
    metrics: { invited: 0, responded: 0, response_rate: null, median_response_days: null, active_contracts: 0, open_issues: 0, median_resolution_days: null, definitions: {} } }) }));
  await page.goto(`/finance/providers.html?provider_id=${P_NOVO}`);
  const history = page.getByRole('dialog', { name: 'Banco Novo' }).locator('#rel-historico');
  await history.locator('summary').click();
  await expect(history).toContainText('Nenhum evento registrado com esta instituição no Arandu.');
  await expect(history.getByRole('group')).toHaveCount(0);
});

// Onboarding da instituição pelo contrato existente: na renegociação, a empresa
// convida a instituição que já presta o serviço para responder pelo portal.
// Convite simulado (invites/send): não prova envio de e-mail nem aceite real.
async function incumbentSetup(page, { invites = [], role = 'admin', status = 'draft' } = {}) {
  const RENEWAL = '00000000-0000-4000-8000-0000000000d9';
  const C1 = '00000000-0000-4000-8000-0000000000c1';
  const overview = { ...OVERVIEW, rfqs: [...OVERVIEW.rfqs, { id: RENEWAL, organization_id: ORG, title: 'Renovação: Capital de giro 2025', product: 'credit', status, revision: 1, owner_id: 'u1', invites, proposals: [] }] };
  await setup(page, { overview, role });
  const sent = [];
  await page.route('**/api/finance/events?*', (route) => route.fulfill({ json: { ok: true, rows: new URL(route.request().url()).searchParams.get('entity_id') === RENEWAL
    ? [{ id: 'e1', entity_type: 'rfq', entity_id: RENEWAL, event_type: 'rfq_created_from_contract', happened_at: '2026-10-30T10:00:00Z', metadata: { contract_id: C1 } }] : [] } }));
  await page.route('**/api/finance/invites/send', (route) => { sent.push(route.request().postDataJSON()); return route.fulfill({ status: 201, json: { ok: true, invitationToken: 'tok_abcdefghijklmnopqrstuvwxyz012345', recipient_mode: 'exact_email' } }); });
  await page.goto(`/finance/rfq.html?id=${RENEWAL}`);
  return { sent, RENEWAL, block: page.locator('#negotiation-origin .incumbent-onboarding') };
}

test('renegociação: convida a instituição do contrato para o portal e entrega o link de uso único', async ({ page }) => {
  const { sent, RENEWAL, block } = await incumbentSetup(page);
  await expect(block).toHaveAttribute('data-state', 'none');
  await expect(block).toContainText('Instituição do contrato: Atlas Bank');
  await expect(block).toContainText('Não convidada');
  await expect(block).toContainText('não exclui outras');
  await block.getByRole('button', { name: 'Convidar Atlas Bank para o portal' }).click();
  const dialog = page.getByRole('dialog', { name: 'Convite criado' });
  await expect(dialog.getByLabel('Link de convite')).toHaveValue(/\/provider\/invite\.html#token=tok_/);
  await expect(dialog).toContainText('Só a conta com o e-mail de contato cadastrado');
  expect(sent).toEqual([{ rfq_id: RENEWAL, provider_id: P_ATLAS }]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('renegociação: instituição já no portal não recebe convite repetido; leitura não convida', async ({ page }) => {
  const { block } = await incumbentSetup(page, { status: 'collecting', invites: [{ id: 'i1', provider_id: P_ATLAS, status: 'accepted', accepted_at: '2026-11-01T10:00:00Z', provider_name: 'Atlas Bank' }] });
  await expect(block).toHaveAttribute('data-state', 'accepted');
  await expect(block).toContainText('No portal');
  await expect(block.getByRole('button')).toHaveCount(0);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  const viewer = await incumbentSetup(page, { role: 'viewer' });
  await expect(viewer.block).toHaveAttribute('data-state', 'none');
  await expect(viewer.block.getByRole('button')).toHaveCount(0);
});

// Arandu 10 — Relationship 360: cobertura/origem por fonte e atalho para o plano
// de renovações já filtrado pela instituição. API SIMULADA.
test('relacionamento declara cobertura e origem e leva ao plano de renovações filtrado', async ({ page }) => {
  await setup(page);
  await page.route('**/api/finance/provider-relationship**', (route) => route.fulfill({ json: {
    ok: true, provider: { id: P_ATLAS, name: 'Atlas Bank' }, neutrality: 'Fatos do histórico da empresa.', contracts: OVERVIEW.contracts.filter((row) => row.provider_id === P_ATLAS),
    tasks: OVERVIEW.tasks, facilities: [], rfqs: [], invites: [], proposals: [], balances: [], contacts: [], issues: [], relationships: [], map: [], timeline: [], reviews: [], templates: [],
    pages: { tasks: { limit: 200, has_more: true, next_cursor: 'n' }, contracts: { limit: 200, has_more: false, next_cursor: null } },
    metrics: { invited: 0, responded: 0, response_rate: null, median_response_days: null, active_contracts: 3, open_issues: 0, median_resolution_days: null, definitions: {} } } }));
  await page.goto(`/finance/providers.html?provider_id=${P_ATLAS}`);
  const dialog = page.getByRole('dialog', { name: 'Atlas Bank' });
  const coverage = dialog.locator('#rel-cobertura');
  await expect(coverage.locator('summary')).toContainText('leitura parcial');
  await coverage.locator('summary').click();
  await expect(coverage.locator('[data-coverage="partial"]')).toContainText('Tarefas abertas: 1 carregado');
  await expect(coverage.locator('[data-coverage="complete"]')).toContainText('Contratos: 3 carregados · Registro no Arandu');
  await expect(coverage).toContainText('Saldos e utilização: 0 carregados · Registro com data e origem · nada registrado neste recorte (não é evidência de inexistência)');
  const link = dialog.getByRole('link', { name: 'Ver no plano de renovações' });
  await expect(link).toHaveAttribute('href', '/finance/contracts.html?plano=renovacoes&plano_busca=Atlas%20Bank');
  await link.click();
  await expect(page.getByLabel('Plano de renovações: buscar instituição ou contrato')).toHaveValue('Atlas Bank');
  await expect(page.locator('#plano-renovacoes [data-contract]')).toHaveCount(2);
  await expect(page.locator('#plano-renovacoes')).not.toContainText('Nexo Payments');
});

// Arandu 11.2 — aviso prévio nulo não vira "null dias" nem prazo presumido de 0 dias. API SIMULADA.
test('11.2 central: contrato sem aviso prévio registrado diz que a data-limite é desconhecida', async ({ page }) => {
  const overview = structuredClone(OVERVIEW);
  overview.contracts[0].renewal_notice_days = null;
  await setup(page, { overview });
  await page.goto('/finance/providers.html');
  const item = page.locator('#relationship-center [data-situation="no_notice"]');
  await expect(item).toContainText('Aviso prévio não informado');
  await expect(item).toContainText('a data-limite para avisar a não renovação é desconhecida');
  await expect(page.locator('#relationship-center')).not.toContainText('null dias');
});

// Arandu 11.3 — link de origem vindo da API só vira âncora se for caminho interno. API SIMULADA.
test('11.3 radar: origem do sinal com javascript: ou outro domínio não vira link', async ({ page }) => {
  await setup(page);
  const ctx = (href) => ({ status: 'open', deadline: null, overdue: false, provider_id: P_ATLAS, legal_entity_id: null, source_object_type: 'fee_variance', source_href: href, linked_rfq_id: null });
  await page.route('**/api/finance/opportunities?*', (route) => route.fulfill({ json: { ok: true, next: null, summary: [], rows: new URL(route.request().url()).searchParams.get('status') === 'open'
    ? [{ id: 'o-js', cells: ['Sinal A', 'Fato.', '—', 'Revisar', 'Aberta'], context: ctx('javascript:alert(1)') }, { id: 'o-ext', cells: ['Sinal B', 'Fato.', '—', 'Revisar', 'Aberta'], context: ctx('//evil.example/finance/x') }] : [] } }));
  await page.goto('/finance/providers.html');
  const center = page.locator('#relationship-center');
  await expect(center).toContainText('Sinal A');
  await expect(center).toContainText('Sinal B');
  await expect(center.getByRole('link', { name: 'Origem do sinal' })).toHaveCount(0);
});
