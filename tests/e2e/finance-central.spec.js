import { test, expect } from '@playwright/test';
// Central Financeira 360°: compromissos do CRM e revisões de tarifa entram em
// "Precisa de você", com origem navegável, filtro por origem e modo degradado.
// APIs SIMULADAS: mock com estado que segue financial-crm-v1 e fees/summary.
// Não é validação contra Supabase/RPC reais (pendente no ambiente canônico).
const ORG = '00000000-0000-4000-8000-0000000000a1';
const P_ATLAS = '00000000-0000-4000-8000-0000000000b1';
const C1 = '00000000-0000-4000-8000-0000000000c1';
const A1 = '00000000-0000-4000-8000-0000000000d1';
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const CONTRACT = { id: C1, organization_id: ORG, provider_id: P_ATLAS, provider_name: 'Atlas Bank', product: 'credit', title: 'Capital de giro', status: 'active', origin: 'imported', starts_on: day(-300), ends_on: day(400), renewal_notice_days: 60, current_version: 1, legal_entity_id: null, owner_id: 'u1' };
const OVERVIEW = { ok: true, organization: { id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta', sector: 'industry' }, profile: [], providers: [{ id: P_ATLAS, name: 'Atlas Bank', kind: 'bank', status: 'active' }], contracts: [CONTRACT], rfqs: [], tasks: [] };
const RELATIONSHIP = { ok: true, provider: { id: P_ATLAS, name: 'Atlas Bank' }, neutrality: 'Fatos do histórico da empresa.', contracts: [CONTRACT], tasks: [], facilities: [], rfqs: [], invites: [], proposals: [], balances: [], contacts: [], issues: [], relationships: [], map: [], timeline: [], reviews: [], templates: [],
  metrics: { invited: 0, responded: 0, response_rate: null, median_response_days: null, active_contracts: 1, open_issues: 0, median_resolution_days: null, definitions: {} } };
const SUMMARY = [{ currency: 'BRL', schedules: 4, schedules_observed: 3, observations: 6, verified: 4, above: 2, above_total: 880.4, below: 0, below_total: 0, equal: 1, not_comparable: 1, missing_reference: 0, open_review: 2, under_review: 0, closed_review: 1, contracted_total: 1000, observed_total: 1880.4 }];

async function setup(page, { role = 'admin', crmFails = false, feesStatus = 200, feesCode = null, overview = OVERVIEW, extraActivities = [], missions = [], missionsStatus = 200, attention = null, attentionStatus = 200, entities = [], quiet = false } = {}) {
  const activities = [...extraActivities, { id: A1, organization_id: ORG, version: 1, kind: 'follow_up', subject: 'Retornar sobre tarifa PIX', status: 'planned', due_on: day(-1), owner_id: 'u1', source_reference: 'Reunião de 20/10', related_type: 'provider', related_id: P_ATLAS }];
  if (quiet) activities.length = 0;
  const calls = [];
  await page.route('**/api/finance/**', async (route) => {
    const req = route.request(); const u = new URL(req.url()); const path = u.pathname.replace('/api/finance/', '');
    calls.push({ path, method: req.method(), query: Object.fromEntries(u.searchParams) });
    const json = (v, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(v) });
    if (path === 'organizations') return json({ ok: true, rows: [{ id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }] });
    // Arandu 10.1: sem a API renewal-operations (503 = schema não aplicado), o plano cai no modo local degradado que estes testes cobrem.
    if (path === 'renewal-operations') return json({ ok: false, error: 'Indisponível', code: 'schema_incompatible' }, 503);
    if (path === 'overview') return json(overview);
    if (path === 'contract-detail') return json({ ok: true, contract: CONTRACT, effective: null, versions: [], amendments: [], milestones: [], children: [], documents: [], events: [] });
    if (path === 'members') return json({ ok: true, rows: [{ user_id: 'u1', role, display_name: 'Paula Nogueira' }], viewer_id: 'u1' });
    if (path === 'entities') return json({ ok: true, rows: entities, scope: 'group', can_admin: role === 'admin' });
    if (path === 'provider-relationship') return json(RELATIONSHIP);
    if (path === 'economic-missions' && u.searchParams.get('queue') === 'decisions') return missionsStatus === 200 ? json({ ok: true, rows: missions }) : json({ ok: false, error: 'indisponível' }, missionsStatus);
    if (path === 'attention') return attentionStatus === 200 ? json({ ok: true, as_of: day(0), debt: { endings: [], leftovers: [], missing: [], review: [], due: [], ...attention?.debt }, exceptions: attention?.exceptions ?? [], missions: { groups: { act_now: [], reevaluate: [], comparable: [], review_open: [], ...attention?.missions }, gaps: [] } }) : json({ ok: false, error: 'indisponível' }, attentionStatus);
    if (path === 'fees/summary') return feesStatus === 200 ? json({ ok: true, summary: quiet ? [] : SUMMARY, lines: [] }) : json({ ok: false, error: 'indisponível', ...(feesCode ? { code: feesCode } : {}) }, feesStatus);
    if (path === 'fees' && req.method() === 'GET') return json({ ok: true, cards: [], columns: ['Serviço'], rows: [], next: null, empty: { title: 'Sem cobranças', text: '—' }, options: { review_status: [['new', 'Revisão necessária']], currency: [['BRL', 'BRL']] }, forms: [] });
    if (path.startsWith('crm-')) {
      if (crmFails) return json({ ok: false, error: 'falha' }, 500);
      if (path === 'crm-activities' && req.method() === 'PATCH') {
        const body = JSON.parse(req.postData());
        const row = activities.find((a) => a.id === body.id);
        if (row.version !== body.expected_version) return json({ ok: false, code: 'crm_conflict' }, 409);
        Object.assign(row, body.values, { version: row.version + 1 });
        return json({ ok: true, id: row.id, object_type: 'activity', version: row.version, replayed: false });
      }
      if (path === 'crm-activities') {
        const status = u.searchParams.get('status');
        const before = u.searchParams.get('due_before');
        const related = u.searchParams.get('related_id');
        return json({ ok: true, api_version: 'financial-crm-v1', rows: activities.filter((a) => (!status || a.status === status) && (!before || (a.due_on && a.due_on <= before)) && (!related || a.related_id === related)), next: null });
      }
      return json({ ok: true, api_version: 'financial-crm-v1', rows: [], next: null });
    }
    return json({ ok: true, rows: [] });
  });
  return { calls, activities };
}

test('Painel reúne compromisso do CRM e revisão de tarifas, filtra por origem e leva à evidência', async ({ page }) => {
  const { calls } = await setup(page);
  await page.goto('/finance/dashboard.html');
  const attention = page.locator('#precisa-de-voce');
  await expect(attention.getByRole('link', { name: 'Retornar sobre tarifa PIX · Atlas Bank' })).toBeVisible();
  await expect(attention.getByRole('link', { name: 'Revisar 2 cobranças de tarifa em BRL' })).toBeVisible();
  await expect(attention.getByText(/2 acima da referência contratada/)).toBeVisible();
  await expect(attention.getByText(/não é erro nem economia/).first()).toBeVisible();

  // Consulta usa o contrato canônico: agenda ordenada por prazo, só planejados.
  const crmCall = calls.find((c) => c.path === 'crm-activities');
  expect(crmCall.query).toMatchObject({ organization_id: ORG, status: 'planned', sort: 'due_on.asc.nullslast,id.asc' });
  expect(calls.find((c) => c.path === 'fees/summary').query.organization_id).toBe(ORG);

  // Filtro por origem isola Relacionamentos.
  await attention.getByText('Filtrar', { exact: true }).click();
  const filters = attention.getByRole('group', { name: 'Filtrar pendências por origem' });
  await filters.getByRole('button', { name: /Relacionamentos/ }).click();
  await expect(filters.getByRole('button', { name: /Relacionamentos/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(attention.getByRole('link', { name: 'Revisar 2 cobranças de tarifa em BRL' })).toBeHidden();
  await expect(attention.getByRole('link', { name: 'Retornar sobre tarifa PIX · Atlas Bank' })).toBeVisible();
  await filters.getByRole('button', { name: /Todas/ }).click();

  // Do sinal ao registro que o originou: lista de tarifas já filtrada.
  await attention.getByRole('link', { name: 'Revisar 2 cobranças de tarifa em BRL' }).click();
  await expect(page).toHaveURL(/fees\.html\?.*review_status=new/);
  await expect.poll(() => calls.filter((c) => c.path === 'fees').at(-1)?.query.review_status).toBe('new');
  expect(calls.filter((c) => c.path === 'fees').at(-1).query.currency).toBe('BRL');
});

test('jornada de relacionamento: concluir o follow-up na instituição tira o item do Painel', async ({ page }) => {
  const { activities } = await setup(page);
  await page.goto('/finance/dashboard.html');
  const item = page.locator('#precisa-de-voce').getByRole('link', { name: 'Retornar sobre tarifa PIX · Atlas Bank' });
  await item.click();
  await expect(page).toHaveURL(new RegExp(`providers\\.html\\?provider_id=${P_ATLAS}`));
  const crm = page.getByRole('dialog', { name: 'Atlas Bank' }).locator('.crm-workspace');
  await crm.getByRole('button', { name: 'Marcar como realizada: Retornar sobre tarifa PIX' }).click();
  const form = page.getByRole('dialog', { name: /Registrar realização/ });
  await form.getByLabel(/^Fonte/).fill('Ligação com o gerente em 03/11');
  await form.getByRole('button', { name: 'Gravar' }).click();
  await expect(page.getByText('Atividade registrada como realizada.')).toBeVisible();
  expect(activities[0].status).toBe('recorded');

  await page.goto('/finance/dashboard.html');
  await expect(page.locator('#precisa-de-voce').getByRole('link', { name: 'Revisar 2 cobranças de tarifa em BRL' })).toBeVisible();
  await expect(page.locator('#precisa-de-voce').getByText('Retornar sobre tarifa PIX')).toHaveCount(0);
});

test('fonte que falha vira aviso, nunca "Nenhum passo espera você"; só o que o servidor diz não existir é informado como indisponível no ambiente', async ({ page }) => {
  await setup(page, { crmFails: true, feesStatus: 503, feesCode: 'schema_incompatible' });
  await page.goto('/finance/dashboard.html');
  const attention = page.locator('#precisa-de-voce');
  await expect(attention.getByRole('alert').filter({ hasText: 'Não conseguimos carregar Relacionamentos' })).toBeVisible();
  await expect(attention.getByText('Tarifas: ainda não disponível neste ambiente')).toBeVisible();
  await expect(attention.getByText('Nenhum passo espera você')).toHaveCount(0);
  await expect(attention.getByRole('link', { name: 'Abrir agenda comercial' })).toHaveAttribute('href', /providers\.html#crm-agenda/);
});

test('serviço fora do ar por um momento não vira "não existe neste ambiente", e o rascunho não lido também avisa', async ({ page }) => {
  await setup(page, { feesStatus: 503, attentionStatus: 503, missionsStatus: 503 });
  await page.route('**/api/finance/rfq-editor?**', (route) => route.fulfill({ status: 503, json: { ok: false, error: 'Serviço temporariamente indisponível.' } }));
  await page.goto('/finance/dashboard.html');
  const attention = page.locator('#precisa-de-voce');
  const alert = attention.getByRole('alert').filter({ hasText: 'Não conseguimos carregar' });
  for (const name of ['Tarifas', 'Dívida', 'Missões econômicas', 'o rascunho em edição']) await expect(alert).toContainText(name);
  await expect(alert.getByRole('link', { name: 'Abrir Nova solicitação' })).toBeVisible();
  await expect(attention.getByText('neste ambiente')).toHaveCount(0);
});

test('leitor não recebe revisão de tarifas nem consulta o resumo', async ({ page }) => {
  const { calls } = await setup(page, { role: 'viewer' });
  await page.goto('/finance/dashboard.html');
  await expect(page.locator('#precisa-de-voce').getByRole('link', { name: 'Retornar sobre tarifa PIX · Atlas Bank' })).toBeVisible();
  await expect(page.locator('#precisa-de-voce').getByText(/cobranças de tarifa/)).toHaveCount(0);
  expect(calls.some((c) => c.path === 'fees/summary')).toBe(false);
});

const CONTRACT_FOLLOW_UP = { id: '00000000-0000-4000-8000-0000000000d2', organization_id: ORG, version: 1, kind: 'meeting', subject: 'Reunião de renovação do giro', status: 'planned', due_on: day(10), owner_id: 'u2', source_reference: 'Comitê', related_type: 'contract', related_id: C1 };

test('contrato como ponto de entrada: próximas ações, conciliação de tarifas e volta à instituição', async ({ page }) => {
  const { calls } = await setup(page, { extraActivities: [CONTRACT_FOLLOW_UP] });
  await page.goto(`/finance/contracts.html?abrir=contrato#contract-${C1}`);
  const dialog = page.getByRole('dialog', { name: 'Capital de giro' });
  const next = dialog.locator('[data-scope="contract"]');
  await expect(next.getByRole('heading', { name: 'Próximas ações deste contrato' })).toBeVisible();
  // Só o compromisso vinculado ao contrato (o follow-up da instituição fica fora), com responsável nomeado.
  await expect(next.getByText('Reunião de renovação do giro · Atlas Bank')).toBeVisible();
  // Responsável fora da lista de membros: rótulo legível, nunca o identificador.
  await expect(next.getByText(/Outra pessoa da equipe/)).toBeVisible();
  await expect(next).not.toContainText('u2');
  await expect(next.getByText('Retornar sobre tarifa PIX')).toHaveCount(0);
  await expect(next.getByText('Revisar 2 cobranças de tarifa em BRL')).toBeVisible();
  // Conciliação: fatos do servidor, sem claim de economia.
  await expect(next.getByRole('heading', { name: 'Tarifas: contratado × cobrado' })).toBeVisible();
  await expect(next.getByText('6 cobranças observadas · 2 com diferença frente ao contratado')).toBeVisible();
  await expect(next).not.toContainText(/economia (recuperada|de|gerada)/i);
  expect(calls.find((c) => c.path === 'fees/summary' && c.query.contract_id)?.query.contract_id).toBe(C1);
  expect(calls.find((c) => c.path === 'crm-activities' && c.query.related_id)?.query.related_id).toBe(C1);
  // O compromisso leva ao relacionamento da instituição (o vínculo direto fica em "Trabalho deste contrato").
  await expect(next.getByRole('link', { name: 'Abrir', exact: true })).toHaveAttribute('href', new RegExp(`provider_id=${P_ATLAS}`));
  await next.getByRole('link', { name: 'Revisar 2 pendentes em BRL' }).click();
  await expect(page).toHaveURL(new RegExp(`fees\\.html\\?.*contract_id=${C1}`));
  await expect.poll(() => calls.filter((c) => c.path === 'fees').at(-1)?.query.contract_id).toBe(C1);
  expect(calls.filter((c) => c.path === 'fees').at(-1).query.review_status).toBe('new');
});

test('contrato: tarifas indisponíveis viram aviso e não mostram conciliação vazia', async ({ page }) => {
  await setup(page, { feesStatus: 500 });
  await page.goto(`/finance/contracts.html?abrir=contrato#contract-${C1}`);
  const next = page.getByRole('dialog', { name: 'Capital de giro' }).locator('[data-scope="contract"]');
  await expect(next.getByRole('alert')).toContainText('Não conseguimos carregar Tarifas');
  await expect(next.getByRole('heading', { name: 'Tarifas: contratado × cobrado' })).toHaveCount(0);
});

test('instituição: agenda comercial, revisão de tarifas, conciliação e Copilot no mesmo recorte', async ({ page }) => {
  const { calls } = await setup(page, { extraActivities: [CONTRACT_FOLLOW_UP] });
  await page.goto(`/finance/providers.html?provider_id=${P_ATLAS}`);
  const section = page.getByRole('dialog', { name: 'Atlas Bank' }).locator('[data-scope="provider"]');
  await expect(section.getByRole('heading', { name: 'Agenda comercial e tarifas desta instituição' })).toBeVisible();
  // Vínculo direto com a instituição e via contrato entram; a equipe inteira, não só quem lê.
  await expect(section.getByText('Retornar sobre tarifa PIX · Atlas Bank')).toBeVisible();
  await expect(section.getByText('Reunião de renovação do giro · Atlas Bank')).toBeVisible();
  await expect(section.getByRole('button', { name: 'Ver no registro comercial' }).first()).toBeVisible();
  await expect(section.getByRole('link', { name: 'Revisar tarifas' })).toHaveAttribute('href', new RegExp(`provider_id=${P_ATLAS}.*|review_status=new`));
  expect(calls.find((c) => c.path === 'fees/summary' && c.query.provider_id)?.query.provider_id).toBe(P_ATLAS);
  await expect(section.getByRole('group', { name: 'Perguntar ao Copilot sobre Atlas Bank' }).getByRole('button', { name: 'Resumir relacionamento' })).toBeVisible();
});

test('Painel: "Aguardando instituições" mostra convites sem resposta e leva à solicitação', async ({ page }) => {
  const RFQ = '00000000-0000-4000-8000-0000000000e1';
  await setup(page, { overview: { ...OVERVIEW, rfqs: [{ id: RFQ, title: 'Capital de giro 2027', status: 'collecting', product: 'credit', response_deadline: day(4), invites: [{ provider_id: P_ATLAS, status: 'accepted' }, { provider_id: 'x', status: 'invited' }], proposals: [], revision: 1 }] } });
  await page.goto('/finance/dashboard.html');
  await page.getByRole('tab', { name: 'Aguardando outros 1' }).click();
  const card = page.locator('#aguardando-terceiros');
  await expect(card.getByRole('link', { name: 'Capital de giro 2027' })).toHaveAttribute('href', new RegExp(`rfq\\.html\\?id=${RFQ}`));
  await expect(card).toContainText('Aguardando 2 de 2 instituições');
});

// Arandu 9.1 — a pendência da Caixa de Trabalho leva ao Contract 360 aberto,
// não apenas a uma linha destacada na lista de contratos.
test('Caixa de Trabalho: pendência de contrato abre o Contract 360 do contrato vinculado', async ({ page }) => {
  const task = { id: '00000000-0000-4000-8000-0000000000e1', organization_id: ORG, title: 'Enviar comprovante de garantia', status: 'open', due_on: day(5), assignee_id: 'u1', related_type: 'contract', related_id: C1 };
  await setup(page, { overview: { ...OVERVIEW, tasks: [task] } });
  await page.route('**/api/finance/tasks?*', (route) => route.fulfill({ json: { ok: true, rows: [task], page: { limit: 25, has_more: false, next_cursor: null } } }));
  await page.goto('/finance/tasks.html');
  const link = page.getByRole('link', { name: 'Atlas Bank · Capital de giro' });
  await expect(link).toHaveAttribute('href', `/finance/contracts.html?abrir=contrato#contract-${C1}`);
  await link.click();
  await expect(page.getByRole('dialog', { name: 'Capital de giro' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

// Arandu 9.1 — Caixa de Trabalho recortada por contrato: o recorte vai ao
// servidor (contract_id) e combina com responsável; volta ao contrato e sai do recorte.
test('Caixa de Trabalho por contrato: contract_id no servidor, combinado com sem responsável, com volta ao contrato', async ({ page }) => {
  const task = { id: '00000000-0000-4000-8000-0000000000e2', organization_id: ORG, title: 'Renovar seguro da garantia', status: 'open', due_on: null, assignee_id: null, related_type: 'contract', related_id: C1 };
  await setup(page);
  const seen = [];
  await page.route('**/api/finance/tasks?*', (route) => { const u = new URL(route.request().url()); seen.push(u.searchParams); return route.fulfill({ json: { ok: true, rows: u.searchParams.get('contract_id') ? [task] : [], page: { limit: 50, has_more: false, next_cursor: null } } }); });
  await page.goto(`/finance/tasks.html?contrato=${C1}`);
  await expect(page.getByText('Somente tarefas do contrato Atlas Bank · Capital de giro')).toBeVisible();
  await expect(page.getByText('Renovar seguro da garantia')).toBeVisible();
  expect(seen.at(-1).get('contract_id')).toBe(C1);
  await page.getByLabel('Mostrar tarefas').selectOption('sem-responsavel');
  await expect.poll(() => seen.at(-1).get('unassigned')).toBe('true');
  expect(seen.at(-1).get('contract_id')).toBe(C1);
  await expect(page.getByRole('link', { name: 'Abrir contrato' })).toHaveAttribute('href', `/finance/contracts.html?abrir=contrato#contract-${C1}`);
  await page.getByRole('button', { name: 'Ver todas as tarefas' }).click();
  await expect.poll(() => seen.at(-1).get('contract_id')).toBeNull();
  await expect(page).not.toHaveURL(/contrato=/);
  await expect(page.getByText(/Somente tarefas do contrato/)).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('Contract 360 leva às tarefas do contrato na Caixa de Trabalho', async ({ page }) => {
  await setup(page);
  await page.goto(`/finance/contracts.html?abrir=contrato#contract-${C1}`);
  const dialog = page.getByRole('dialog', { name: 'Capital de giro' });
  await expect(dialog.getByRole('link', { name: 'Tarefas deste contrato na Caixa de Trabalho' })).toHaveAttribute('href', `/finance/tasks.html?contrato=${C1}`);
});

test('Contract 360: índice leva à seção sem trocar o endereço do contrato', async ({ page }) => {
  await setup(page);
  await page.goto(`/finance/contracts.html?abrir=contrato#contract-${C1}`);
  const dialog = page.getByRole('dialog', { name: 'Capital de giro' });
  const index = dialog.getByRole('navigation', { name: 'Seções deste contrato' });
  await expect(index.getByRole('button', { name: 'Aditivos' })).toBeVisible();
  await expect(index.getByRole('button', { name: /^Termos vigentes/ })).toBeVisible();
  await expect(index.getByRole('button', { name: 'Trabalho deste contrato' })).toBeVisible();
  await index.getByRole('button', { name: 'Marcos e obrigações' }).click();
  await expect(dialog.getByRole('heading', { name: 'Marcos e obrigações' })).toBeFocused();
  await expect(page).toHaveURL(new RegExp(`abrir=contrato#contract-${C1}$`));
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('Caixa de Trabalho: tarefa de contrato volta ao relacionamento; vazio no recorte não fala da empresa toda', async ({ page }) => {
  const task = { id: '00000000-0000-4000-8000-0000000000e3', organization_id: ORG, title: 'Conferir aviso prévio', status: 'open', due_on: day(3), assignee_id: 'u1', related_type: 'contract', related_id: C1 };
  await setup(page, { role: 'viewer' });
  let rows = [task];
  await page.route('**/api/finance/tasks?*', (route) => route.fulfill({ json: { ok: true, rows, page: { limit: 50, has_more: false, next_cursor: null } } }));
  await page.goto('/finance/tasks.html');
  await expect(page.getByRole('link', { name: 'Relacionamento com Atlas Bank' })).toHaveAttribute('href', `/finance/providers.html?provider_id=${P_ATLAS}`);
  rows = [];
  await page.goto(`/finance/tasks.html?contrato=${C1}`);
  await expect(page.getByText('Nenhuma tarefa aberta neste contrato')).toBeVisible();
});

// Plano de renovações (contratos): grupos pelo prazo do aviso prévio, tarefas
// abertas, renovação em andamento e ações reais. API SIMULADA.
const RW = (n) => `00000000-0000-4000-8000-0000000007${String(n).padStart(2, '0')}`;
const RENEWALS = [
  { ...CONTRACT, id: RW(1), title: 'Giro sazonal', ends_on: day(70), renewal_notice_days: 60, owner_id: 'u1' },
  { ...CONTRACT, id: RW(2), title: 'Fiança aduaneira', product: 'acquiring', ends_on: day(30), renewal_notice_days: 60, owner_id: null },
  { ...CONTRACT, id: RW(3), title: 'Conta garantida', ends_on: null, owner_id: 'u1' },
  { ...CONTRACT, id: RW(4), title: 'Antecipação', status: 'renewing', ends_on: day(150), renewal_notice_days: 60, owner_id: 'u1' },
  { ...CONTRACT, id: RW(5), title: 'Longo prazo', ends_on: day(900), renewal_notice_days: 60, owner_id: 'u1' }
];

test('plano de renovações agrupa pelo prazo do aviso, mostra tarefas e quem responde, sem tratar falta de data como tranquilo', async ({ page }) => {
  const tasks = [{ id: '00000000-0000-4000-8000-0000000008a1', title: 'Pedir minuta', due_on: day(5), status: 'open', related_type: 'contract', related_id: RW(1), assignee_id: 'u1' }];
  await setup(page, { overview: { ...OVERVIEW, contracts: RENEWALS, tasks } });
  await page.goto('/finance/contracts.html');
  await page.locator('#plano-renovacoes-toggle > summary').click();
  const plan = page.locator('#plano-renovacoes');
  await expect(plan.locator('.renewal-past_notice [data-contract]')).toHaveCount(1);
  await expect(plan.locator(`.renewal-past_notice [data-contract="${RW(2)}"]`)).toContainText('Sem responsável');
  await expect(plan.locator(`.renewal-soon [data-contract="${RW(1)}"]`)).toContainText('1 tarefa aberta');
  await expect(plan.locator(`.renewal-soon [data-contract="${RW(1)}"]`).getByRole('link', { name: '1 tarefa aberta' })).toHaveAttribute('href', `/finance/tasks.html?contrato=${RW(1)}`);
  await expect(plan.locator(`.renewal-undated [data-contract="${RW(3)}"]`)).toContainText('Fim de vigência não cadastrado');
  await expect(plan.locator(`.renewal-upcoming [data-contract="${RW(4)}"]`)).toContainText('Renovação iniciada');
  await expect(plan).toContainText('Iniciar uma concorrência não renova o contrato');
  await expect(plan).toContainText('1 contrato vigente tem aviso prévio depois de 6 meses');
  await expect(plan.locator(`[data-contract="${RW(1)}"]`).getByRole('link', { name: /Atlas Bank · Giro sazonal/ })).toHaveAttribute('href', `/finance/contracts.html?abrir=contrato#contract-${RW(1)}`);
  await plan.getByLabel('Plano de renovações: estado').selectOption('renewing');
  await expect(plan.locator('[data-contract]')).toHaveCount(1);
  await expect(plan.locator(`[data-contract="${RW(4)}"]`)).toBeVisible();
  await plan.getByLabel('Plano de renovações: estado').selectOption('');
  await plan.getByLabel('Plano de renovações: buscar instituição ou contrato').fill('fiança');
  await expect(plan.locator('[data-contract]')).toHaveCount(1);
  await plan.getByLabel('Plano de renovações: buscar instituição ou contrato').fill('');
  await plan.getByLabel('Plano de renovações: responsável').selectOption('none');
  await expect(plan.locator('[data-contract]')).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('plano de renovações registra tarefa de preparação; resposta incerta reenvia a mesma chave sem duplicar', async ({ page }) => {
  await setup(page, { overview: { ...OVERVIEW, contracts: RENEWALS, tasks: [] } });
  const posts = [];
  await page.route('**/api/finance/tasks', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    posts.push(route.request().postDataJSON());
    return posts.length === 1 ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'Indisponível' }) })
      : route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ok: true, row: { id: '00000000-0000-4000-8000-0000000008b1' } }) });
  });
  await page.goto('/finance/contracts.html#plano-renovacoes');
  const row = page.locator(`#plano-renovacoes [data-contract="${RW(1)}"]`);
  await row.getByRole('button', { name: 'Registrar tarefa de preparação' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Registrar tarefa' }).click();
  await expect(row.getByRole('button', { name: 'Conferir registro' })).toBeVisible();
  await row.getByRole('button', { name: 'Conferir registro' }).click();
  await expect(row).toContainText('1 tarefa aberta (1 registrada agora)');
  expect(posts).toHaveLength(2);
  expect(posts[1].idempotency_key).toBe(posts[0].idempotency_key);
  expect(posts[0]).toMatchObject({ related_type: 'contract', related_id: RW(1), organization_id: ORG });
  expect(posts[0].due_on).toBe(day(10));
});

test('plano de renovações: leitor vê o plano sem ações de escrita', async ({ page }) => {
  await setup(page, { role: 'viewer', overview: { ...OVERVIEW, contracts: RENEWALS, tasks: [] } });
  await page.goto('/finance/contracts.html');
  await page.locator('#plano-renovacoes-toggle > summary').click();
  const plan = page.locator('#plano-renovacoes');
  await expect(plan.locator('[data-contract]').first()).toBeVisible();
  await expect(plan.getByRole('button', { name: /Registrar tarefa|Iniciar nova concorrência|Abrir concorrência/ })).toHaveCount(0);
});

test('plano de renovações: com 100 tarefas abertas na leitura, não afirma ausência de tarefas', async ({ page }) => {
  const tasks = Array.from({ length: 100 }, (_, i) => ({ id: `00000000-0000-4000-8000-0000000090${String(i).padStart(2, '0')}`, title: `T${i}`, status: 'open', related_type: 'contract', related_id: RW(5), assignee_id: null, due_on: null }));
  await setup(page, { overview: { ...OVERVIEW, contracts: RENEWALS, tasks } });
  await page.goto('/finance/contracts.html?plano=renovacoes');
  const row = page.locator(`#plano-renovacoes [data-contract="${RW(1)}"]`);
  await expect(row).toContainText('Tarefas do contrato (leitura parcial)');
  await expect(row).not.toContainText('Nenhuma tarefa aberta');
  await expect(page.locator('#plano-renovacoes')).toContainText('Contagem de tarefas a partir das 100 tarefas abertas');
});

// Central de ações (Painel · "Precisa de você"): ação no próprio item, com
// confirmação lida do servidor; triagem de sem-responsável; atalho ao plano. API SIMULADA.
const T_LATE = '00000000-0000-4000-8000-0000000009a1';
const ACTION_TASKS = [
  { id: T_LATE, title: 'Enviar balancete ao banco', status: 'open', due_on: day(-1), assignee_id: 'u1', related_type: 'contract', related_id: C1 },
  { id: '00000000-0000-4000-8000-0000000009a2', title: 'Conferir garantia', status: 'open', due_on: null, assignee_id: null, related_type: 'contract', related_id: C1 },
  { id: '00000000-0000-4000-8000-0000000009a3', title: 'Atualizar cadastro', status: 'open', due_on: day(20), assignee_id: null, related_type: null, related_id: null }
];
async function actionCenter(page, { role = 'admin', patch = 200, readBack = 'done' } = {}) {
  await setup(page, { role, overview: { ...OVERVIEW, tasks: ACTION_TASKS } });
  const calls = [];
  await page.route('**/api/finance/tasks*', (route) => {
    const req = route.request(); const u = new URL(req.url());
    calls.push(`${req.method()} ${u.searchParams.get('task_id') || ''}`);
    if (req.method() === 'PATCH') return route.fulfill({ status: patch, contentType: 'application/json', body: JSON.stringify(patch === 200 ? { ok: true } : { ok: false, error: 'Indisponível' }) });
    return route.fulfill({ json: { ok: true, rows: [{ ...ACTION_TASKS[0], status: readBack }], page: { limit: 1, has_more: false, next_cursor: null } } });
  });
  await page.goto('/finance/dashboard.html');
  return { attention: page.locator('#precisa-de-voce'), calls };
}

test('central de ações: concluir tarefa vencida no próprio item só após confirmação do servidor', async ({ page }) => {
  const { attention, calls } = await actionCenter(page);
  const row = attention.locator('.action-row', { hasText: 'Enviar balancete ao banco' });
  await row.getByRole('button', { name: 'Concluir tarefa: Enviar balancete ao banco' }).click();
  await expect(row).toContainText('Concluída · confirmada pelo servidor.');
  await expect(row).toHaveClass(/action-done/);
  expect(calls).toEqual(['PATCH ', `GET ${T_LATE}`]);
  await expect(row.getByRole('link', { name: 'Enviar balancete ao banco' })).toHaveAttribute('href', `/finance/tasks.html#task-${T_LATE}`);
});

test('central de ações: falha na conclusão não some com a pendência nem afirma sucesso', async ({ page }) => {
  const { attention } = await actionCenter(page, { patch: 503 });
  const row = attention.locator('.action-row', { hasText: 'Enviar balancete ao banco' });
  await row.getByRole('button', { name: /Concluir tarefa/ }).click();
  await expect(row).toContainText('Não confirmamos a conclusão');
  await expect(row).not.toHaveClass(/action-done/);
  await expect(row.getByRole('button', { name: /Concluir tarefa/ })).toBeDisabled();
});

test('central de ações: servidor não confirma o estado → item continua pendente', async ({ page }) => {
  const { attention } = await actionCenter(page, { readBack: 'open' });
  const row = attention.locator('.action-row', { hasText: 'Enviar balancete ao banco' });
  await row.getByRole('button', { name: /Concluir tarefa/ }).click();
  await expect(row).toContainText('Não confirmamos a conclusão');
  await expect(row).not.toHaveClass(/action-done/);
});

test('central de ações: tarefas sem responsável (com e sem prazo) viram triagem para o filtro da Caixa', async ({ page }) => {
  const { attention } = await actionCenter(page);
  // A sem prazo e a de prazo distante; nenhuma vence em até 2 dias (essas já aparecem uma a uma).
  const item = attention.getByRole('link', { name: '2 tarefas abertas sem responsável' });
  await expect(item).toHaveAttribute('href', '/finance/tasks.html?filtro=sem-responsavel');
});

test('central de ações: leitor vê as pendências sem ação de escrita nem triagem de atribuição', async ({ page }) => {
  const { attention } = await actionCenter(page, { role: 'viewer' });
  await expect(attention.getByRole('button', { name: /Concluir tarefa/ })).toHaveCount(0);
  await expect(attention.getByRole('link', { name: /sem responsável/ })).toHaveCount(0);
});

test('central de ações: renovação leva ao contrato e ao plano de renovações', async ({ page }) => {
  const soon = { ...CONTRACT, ends_on: day(70), renewal_notice_days: 60 };
  await setup(page, { overview: { ...OVERVIEW, contracts: [soon], tasks: [] } });
  await page.goto('/finance/dashboard.html');
  const row = page.locator('#precisa-de-voce .action-row', { hasText: 'Decidir renovação' });
  await expect(row.getByRole('link', { name: /Decidir renovação/ })).toHaveAttribute('href', `/finance/contracts.html?abrir=contrato#contract-${C1}`);
  await row.getByRole('link', { name: 'Plano de renovações' }).click();
  await expect(page.locator(`#plano-renovacoes [data-contract="${C1}"]`)).toBeVisible();
});

// Arandu 10 — Action Center: motivo da prioridade, filtro por tipo e "Assumir"
// confirmado por releitura. API SIMULADA (não é validação hospedada).
test('central de ações: explica a prioridade, filtra por tipo e assume tarefa sem responsável só após releitura', async ({ page }) => {
  const T_FREE = '00000000-0000-4000-8000-0000000009b1';
  const soon = { ...CONTRACT, ends_on: day(70), renewal_notice_days: 60 };
  const tasks = [{ id: T_FREE, title: 'Coletar certidões', status: 'open', due_on: day(1), assignee_id: null, related_type: null, related_id: null }];
  await setup(page, { overview: { ...OVERVIEW, contracts: [soon], tasks } });
  const patches = [];
  let assignee = null;
  await page.route('**/api/finance/tasks*', (route) => {
    const req = route.request();
    if (req.method() === 'PATCH') { const body = req.postDataJSON(); patches.push(body); assignee = body.assignee_id; return route.fulfill({ json: { ok: true } }); }
    return route.fulfill({ json: { ok: true, rows: [{ ...tasks[0], assignee_id: assignee }], page: { limit: 1, has_more: false, next_cursor: null } } });
  });
  await page.goto('/finance/dashboard.html');
  const attention = page.locator('#precisa-de-voce');
  const taskRow = attention.locator('.action-row', { hasText: 'Coletar certidões' });
  await expect(taskRow).toContainText('Por que aqui: Prazo em 1 dia');
  await expect(attention.locator('.action-row', { hasText: 'Decidir renovação' })).toContainText('Por que aqui: Prazo em');
  await attention.getByText('Filtrar', { exact: true }).click();
  const kinds = attention.getByRole('group', { name: 'Filtrar pendências por tipo' });
  await kinds.getByRole('button', { name: /Contratos e renovações/ }).click();
  await expect(attention.locator('.action-row:visible', { hasText: 'Coletar certidões' })).toHaveCount(0);
  await expect(attention.locator('.action-row:visible', { hasText: 'Decidir renovação' })).toHaveCount(1);
  await kinds.getByRole('button', { name: /Todos os tipos/ }).click();
  await taskRow.getByRole('button', { name: 'Assumir tarefa: Coletar certidões' }).click();
  await expect(taskRow).toContainText('Atribuída a você · confirmada pelo servidor.');
  expect(patches).toEqual([{ organization_id: ORG, task_id: T_FREE, assignee_id: 'u1' }]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('central de ações: leitor não recebe "Assumir"', async ({ page }) => {
  const tasks = [{ id: '00000000-0000-4000-8000-0000000009b2', title: 'Revisar extrato', status: 'open', due_on: day(1), assignee_id: 'u1' }];
  await setup(page, { role: 'viewer', overview: { ...OVERVIEW, tasks } });
  await page.goto('/finance/dashboard.html');
  await expect(page.locator('#precisa-de-voce')).toContainText('Revisar extrato');
  await expect(page.getByRole('button', { name: /Assumir tarefa/ })).toHaveCount(0);
});

// Arandu 10 — Renewal Workbench 2.0: entidade jurídica, busca, cobertura
// incompleta e 320 px. API SIMULADA.
const ENT = '00000000-0000-4000-8000-0000000000e9';
test('plano de renovações filtra por entidade jurídica e busca, e avisa cobertura incompleta em 320 px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  const filler = Array.from({ length: 196 }, (_, i) => ({ ...CONTRACT, id: `00000000-0000-4000-8000-0000001${String(i).padStart(5, '0')}`, title: `Longo ${i}`, ends_on: day(900) }));
  const contracts = [...RENEWALS.slice(0, 4).map((row, i) => (i === 1 ? { ...row, legal_entity_id: ENT } : row)), ...filler];
  await setup(page, { overview: { ...OVERVIEW, contracts, tasks: [] } });
  await page.route('**/api/finance/entities*', (route) => route.fulfill({ json: { ok: true, rows: [{ id: ENT, legal_name: 'Vitta Varejo Ltda', short_name: 'Vitta Varejo', kind: 'subsidiary', parent_id: null, status: 'active' }], scope: 'group', can_admin: true } }));
  await page.route('**/api/finance/contracts?*', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'falha' }) }));
  // The partial-coverage fallback is only rendered after renewal-operations
  // responds. Synchronize with that request rather than timing the assertion
  // from navigation (WebKit may still be rendering the 200-contract fixture).
  const renewalResponse = page.waitForResponse((response) =>
    new URL(response.url()).pathname === '/api/finance/renewal-operations'
      && response.request().method() === 'GET');
  await page.goto('/finance/contracts.html#plano-renovacoes');
  expect((await renewalResponse).status()).toBe(503);
  const plan = page.locator('#plano-renovacoes');
  await expect(plan).toContainText('a carteira completa não foi lida');
  await plan.getByLabel('Plano de renovações: entidade jurídica').selectOption(ENT);
  await expect(plan.locator('[data-contract]')).toHaveCount(1);
  await expect(plan.locator(`[data-contract="${RW(2)}"]`)).toContainText('Entidade: Vitta Varejo');
  await plan.getByLabel('Plano de renovações: entidade jurídica').selectOption('group');
  await expect(plan.locator(`[data-contract="${RW(2)}"]`)).toHaveCount(0);
  await plan.getByLabel('Plano de renovações: buscar instituição ou contrato').fill('giro sazonal');
  await expect(plan.locator('[data-contract]')).toHaveCount(1);
  await plan.getByLabel('Plano de renovações: buscar instituição ou contrato').fill('nada-encontrado');
  await expect(plan).toContainText('Nenhum contrato vigente neste recorte.');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

// Arandu 11.2 — Financial Workspace. API SIMULADA (não é validação hospedada).
test('11.2 painel: aviso prévio não registrado não vira prazo presumido; lacunas levam ao Contract 360', async ({ page }) => {
  const C2 = '00000000-0000-4000-8000-0000000000c2';
  const noNotice = { ...CONTRACT, ends_on: day(40), renewal_notice_days: null };
  const noEnd = { ...CONTRACT, id: C2, provider_name: 'Banco Sul', ends_on: null, owner_id: null };
  await setup(page, { overview: { ...OVERVIEW, contracts: [noNotice, noEnd], tasks: [] } });
  await page.goto('/finance/dashboard.html');
  const attention = page.locator('#precisa-de-voce');
  const row = attention.locator('.action-row', { hasText: 'Confirmar aviso prévio: Atlas Bank' });
  await expect(row).toContainText('aviso prévio não registrado');
  await expect(attention).not.toContainText('Decidir renovação: Atlas Bank');
  await expect(row.getByRole('link', { name: /Confirmar aviso prévio/ })).toHaveAttribute('href', `/finance/contracts.html?abrir=contrato#contract-${C1}`);
  const gap = attention.locator('.action-row', { hasText: 'Completar contrato: Banco Sul' });
  await expect(gap).toContainText('sem fim de vigência, sem responsável');
  await expect(gap).toContainText('Por que aqui: Falta informação para acompanhar prazos');
  await attention.getByText('Filtrar', { exact: true }).click();
  await attention.getByRole('group', { name: 'Filtrar pendências por tipo' }).getByRole('button', { name: /Dados incompletos/ }).click();
  await expect(attention.locator('.action-row:visible')).toHaveCount(1);
});

test('11.2 painel: leitor não recebe pendências de dados incompletos', async ({ page }) => {
  await setup(page, { role: 'viewer', overview: { ...OVERVIEW, contracts: [{ ...CONTRACT, ends_on: null }], tasks: [] } });
  await page.goto('/finance/dashboard.html');
  await expect(page.locator('#precisa-de-voce')).not.toContainText('Completar contrato');
});

test('11.2 painel: "Aguardando outras pessoas" diz com quem está a aprovação', async ({ page }) => {
  const RFQ = '00000000-0000-4000-8000-0000000000e2';
  await setup(page, { overview: { ...OVERVIEW, rfqs: [{ id: RFQ, title: 'Antecipação 2027', status: 'comparing', product: 'credit', invites: [], proposals: [], revision: 1 }] } });
  await page.route('**/api/finance/members*', (route) => route.fulfill({ json: { ok: true, rows: [{ user_id: 'u1', role: 'admin', display_name: 'Paula Nogueira' }, { user_id: 'u2', role: 'approver', display_name: 'Carlos Lima' }], viewer_id: 'u1' } }));
  await page.route('**/api/finance/approvals*', (route) => route.fulfill({ json: { ok: true, rows: [{ id: 'ap1', rfq_id: RFQ, status: 'pending', requested_by: 'u1', requested_at: new Date().toISOString(),
    steps: [{ position: 1, approver_id: 'u2', status: 'pending' }] }] } }));
  await page.goto('/finance/dashboard.html#aguardando');
  const card = page.locator('#aguardando-terceiros');
  await expect(card).toContainText('Aguardando outras pessoas');
  await expect(card.locator('[data-waiting="approval"]')).toContainText('com Carlos Lima');
  await expect(card.getByRole('link', { name: 'Antecipação 2027' })).toHaveAttribute('href', '/finance/approvals.html#request-ap1');
  await expect(page.locator('#precisa-de-voce')).not.toContainText('Aprovar: Antecipação 2027');
});

test('11.2 painel: objetivos continuam disponíveis depois da primeira solicitação, recolhidos', async ({ page }) => {
  const RFQ = '00000000-0000-4000-8000-0000000000e3';
  await setup(page, { overview: { ...OVERVIEW, rfqs: [{ id: RFQ, title: 'Crédito 2027', status: 'draft', product: 'credit', invites: [], proposals: [], revision: 1 }] } });
  await page.goto('/finance/dashboard.html');
  await expect(page.locator('#buyer-onboarding')).toHaveCount(0);
  const goals = page.locator('#objetivos');
  await expect(goals).not.toHaveAttribute('open', '');
  await goals.locator('summary').click();
  await expect(goals.getByRole('radiogroup', { name: 'O que você quer conseguir primeiro?' })).toBeVisible();
  await page.reload();
  await expect(page.locator('#objetivos')).toHaveAttribute('open', '');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

// Arandu 11.3 — semântica canônica do aviso prévio (renewalStage): nulo é
// desconhecido, nunca 0; 0 explícito é válido (data-limite = término). API SIMULADA.
test('11.3 plano de renovações: aviso 0 explícito tem data-limite; aviso nulo não ganha prazo nem "decidir em 30 dias"', async ({ page }) => {
  const Z = '00000000-0000-4000-8000-0000000007a1';
  const N = '00000000-0000-4000-8000-0000000007a2';
  const contracts = [
    { ...CONTRACT, id: Z, provider_name: 'Banco Zero', title: 'Fiança zero', ends_on: day(20), renewal_notice_days: 0 },
    { ...CONTRACT, id: N, provider_name: 'Banco Nulo', title: 'Giro nulo', ends_on: day(20), renewal_notice_days: null }
  ];
  await setup(page, { overview: { ...OVERVIEW, contracts, tasks: [] } });
  await page.goto('/finance/contracts.html');
  await page.locator('#plano-renovacoes-toggle > summary').click();
  const plan = page.locator('#plano-renovacoes');
  const zero = plan.locator(`[data-contract="${Z}"]`);
  await expect(zero).toContainText('Aviso prévio até');
  await expect(zero).not.toContainText('Aviso prévio não cadastrado');
  await expect(plan.locator(`.renewal-soon [data-contract="${Z}"]`)).toHaveCount(1);
  const unknown = plan.locator(`.renewal-window [data-contract="${N}"]`);
  await expect(unknown).toContainText('Data-limite do aviso desconhecida');
  await expect(unknown).toContainText('Aviso prévio não cadastrado');
  await expect(plan.locator(`.renewal-past_notice [data-contract="${N}"], .renewal-soon [data-contract="${N}"]`)).toHaveCount(0);
});

test('11.3 painel: aviso prévio ausente da resposta também é desconhecido; 0 explícito segue como prazo', async ({ page }) => {
  const Z = '00000000-0000-4000-8000-0000000007b1';
  const { renewal_notice_days, ...absent } = { ...CONTRACT, ends_on: day(40) };
  const zero = { ...CONTRACT, id: Z, provider_name: 'Banco Zero', ends_on: day(10), renewal_notice_days: 0 };
  await setup(page, { overview: { ...OVERVIEW, contracts: [absent, zero], tasks: [] } });
  await page.goto('/finance/dashboard.html');
  const attention = page.locator('#precisa-de-voce');
  await expect(attention).toContainText('Confirmar aviso prévio: Atlas Bank');
  await expect(attention).not.toContainText('Decidir renovação: Atlas Bank');
  await expect(attention).toContainText('Decidir renovação: Banco Zero');
  await expect(attention).not.toContainText('Invalid');
  await expect(attention).not.toContainText('undefined');
});

// Missões econômicas no Painel da equipe: a fila de decisões da API entra em "Precisa de você" só para quem pode
// decidir (papel de aprovação e não ter proposto), leva à missão com a entidade e tem filtro próprio.
const M_ENT = '00000000-0000-4000-8000-0000000000e1';
const MISSION = { id: '00000000-0000-4000-8000-0000000000f1', legal_entity_id: M_ENT, state: 'proposed', objective: 'Revisar a dívida indexada ao CDI diante de aumento de 2 p.p.',
  proposed_by: 'u2', proposed_by_job: null, as_of: '2026-12-18', priority: { tier: 'alta', materiality_multiple: '12' } };

test('Painel traz a missão econômica que espera a decisão de quem lê, com link para a missão e filtro próprio', async ({ page }) => {
  const { calls } = await setup(page, { role: 'finance_manager', missions: [MISSION] });
  await page.goto('/finance/dashboard.html');
  const attention = page.locator('#precisa-de-voce');
  const link = attention.getByRole('link', { name: `Decidir missão: ${MISSION.objective}` });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('href', `/finance/missions.html?entidade=${M_ENT}&missao=${MISSION.id}`);
  await expect(attention.getByText(/Prioridade alta · leitura com corte em 18\/12\/2026/)).toBeVisible();
  await expect(attention.getByText(/nada é executado fora do Arandu/)).toBeVisible();
  expect(calls.find((c) => c.path === 'economic-missions').query).toMatchObject({ organization_id: ORG, queue: 'decisions' });
  await attention.getByText('Filtrar', { exact: true }).click();
  const filters = attention.getByRole('group', { name: 'Filtrar pendências por origem' });
  await filters.getByRole('button', { name: /Missões econômicas/ }).click();
  await expect(link).toBeVisible();
  await expect(attention.getByRole('link', { name: 'Retornar sobre tarifa PIX · Atlas Bank' })).toBeHidden();
});

test('Painel não pede decisão de missão a quem a propôs nem a quem não aprova, e não consulta a fila sem papel de aprovação', async ({ page }) => {
  const { calls } = await setup(page, { role: 'analyst', missions: [MISSION] });
  await page.goto('/finance/dashboard.html');
  await expect(page.locator('#precisa-de-voce').getByRole('heading', { name: 'Precisa de você' })).toBeVisible();
  await expect(page.getByText(/Decidir missão/)).toHaveCount(0);
  expect(calls.some((c) => c.path === 'economic-missions')).toBe(false);
});

// O Painel é a primeira tela de quem entra: o que a dívida pede não pode depender de a pessoa abrir a Central (ARA-58).
const D_ENT = '00000000-0000-4000-8000-0000000000e1', F1 = '00000000-0000-4000-8000-0000000000f7', F2 = '00000000-0000-4000-8000-0000000000f8', F3 = '00000000-0000-4000-8000-0000000000f9';
const endsIn = (id, operation, days, more = {}) => ({ facility_id: id, operation, legal_entity_id: null, contract_id: null, currency: 'BRL', maturity_on: day(days), days, outstanding: '4200000.00', balance_state: 'known', balance_as_of: day(-2), last_principal: '4200000.00', used: null, limit: null, state: 'none', ...more });
const ATTENTION = { debt: { endings: [endsIn(F1, 'Ponte IPCA', 19, { contract_id: '00000000-0000-4000-8000-0000000000c9' }), endsIn(F2, 'Linha vigente', 80, { contract_id: C1 })],
  leftovers: [{ facility_id: F3, operation: 'Equipamentos', legal_entity_id: null, contract_id: null, reason: 'matured', since: day(-12), maturity_on: day(-12), currency: 'BRL', outstanding: '900.00', balance_state: 'known', balance_as_of: day(-20), successor: null, shared: false }],
  missing: [{ facility_id: F1, operation: 'Ponte IPCA', legal_entity_id: null, count: 2, since: day(-40) }], review: [{ facility_id: F1, operation: 'Ponte IPCA', legal_entity_id: null, count: 3 }] },
missions: { act_now: [{ mission_id: F1, legal_entity_id: D_ENT, reason: 'approved_not_executed', objective: 'Revisar a dívida em CDI.' }] } };

test('Painel traz a dívida que pede alguém e a missão parada, cada uma com o passo que resolve, sem repetir a renovação', async ({ page }) => {
  const renewing = { ...CONTRACT, ends_on: day(80), renewal_notice_days: 60 };
  const { calls } = await setup(page, { role: 'finance_manager', attention: ATTENTION, overview: { ...OVERVIEW, contracts: [renewing] } });
  await page.goto('/finance/dashboard.html');
  const box = page.locator('#precisa-de-voce'), row = (title) => box.locator('.action-row', { has: page.getByRole('link', { name: title, exact: true }) }).filter({ visible: true });
  await box.getByText(/^Mostrar mais/).click();
  await expect(row('Vencida e ainda ativa: Equipamentos').getByRole('link').first()).toHaveAttribute('href', `/finance/portfolio.html?acao=encerrar-operacao#facility-${F3}`);
  await expect(row('Vencida e ainda ativa: Equipamentos')).toContainText('Confirme se foi quitada');
  const bridge = row('Termina sem substituição registrada: Ponte IPCA');
  await expect(bridge).toContainText(/O saldo inteiro, R\$\s4\.200\.000,00, vence em/);
  await expect(bridge).toContainText('Prazo em 19 dias');
  await expect(bridge.getByRole('link').first()).toHaveAttribute('href', `/finance/new-rfq.html?refinance=${F1}`);
  await expect(row('Executar: Revisar a dívida em CDI.')).toContainText('Aprovada, falta executar');
  await expect(row('Conferir 3 pagamentos lançados por outra pessoa').getByRole('link').first()).toHaveAttribute('href', '/finance/portfolio.html?acao=conferir-pagamentos');
  await expect(row('Registrar 2 parcelas vencidas sem pagamento lançado')).toContainText('falta de registro não prova que a parcela não foi paga');
  // A operação cujo contrato já pede a decisão entra na linha dele, com o valor.
  await expect(row('Decidir renovação: Atlas Bank')).toContainText(/Linha vigente: o saldo inteiro, R\$\s4\.200\.000,00/);
  await expect(box.getByText('Termina sem substituição registrada: Linha vigente')).toHaveCount(0);
  await expect(page.locator('[data-signals="failed"]')).toHaveCount(0);
  expect(calls.filter((c) => c.path === 'attention')).toHaveLength(1);
  await box.getByText('Filtrar', { exact: true }).click();
  await box.getByRole('group', { name: 'Filtrar pendências por origem' }).getByRole('button', { name: /^Dívida/ }).click();
  await expect(box.locator('.action-row').filter({ visible: true })).toHaveCount(4);
});

test('Painel: solicitação com o prazo encerrado, aviso prévio vencido e proposta vencida do mesmo contrato são uma linha só', async ({ page }) => {
  const R1 = '00000000-0000-4000-8000-0000000000a1', R2 = '00000000-0000-4000-8000-0000000000a2', title = 'Refinanciamento — empréstimo a prazo';
  const contract = { ...CONTRACT, status: 'renewing', ends_on: day(24), renewal_notice_days: 30 };
  const rfq = (id, more = {}) => ({ id, title, product: 'credit', status: 'collecting', revision: 1, owner_id: 'u1', legal_entity_id: D_ENT, response_deadline: day(-50), demand: {}, invites: [{ status: 'accepted' }], proposals: [], ...more });
  const stuck = endsIn(F2, 'Giro percentual', 24, { contract_id: C1, legal_entity_id: D_ENT, state: 'request',
    request: { id: R1, title, status: 'collecting', response: { state: 'passed', deadline: day(-50) }, offers: { received: 1, reviewing: 0, late: [], unknown: 0, expired: 1, standing: 0, choice: null } } });
  await setup(page, { role: 'finance_manager', attention: { debt: { endings: [stuck] } }, entities: [{ id: D_ENT, legal_name: 'Distribuição Teste Ltda', kind: 'legal_entity', status: 'active' }],
    overview: { ...OVERVIEW, contracts: [contract], rfqs: [rfq(R1), rfq(R2, { status: 'draft', response_deadline: day(20) })], tasks: [] } });
  await page.goto('/finance/dashboard.html');
  const box = page.locator('#precisa-de-voce'), row = box.locator('.action-row', { hasText: 'Validade da proposta venceu: Giro percentual' });
  await expect(row).toContainText('Prazo de resposta terminou há 50 dias');
  await expect(row).toContainText('O aviso prévio do contrato com Atlas Bank venceu em');
  await expect(row.getByRole('link').first()).toHaveAttribute('href', `/finance/rfq.html?id=${R1}#comparacao`);
  await expect(box.getByText(/^Prazo encerrado|^Aviso prévio vencido|Negocie ou prepare a substituição/)).toHaveCount(0);
  // Duas solicitações com o mesmo título: a linha diz de qual empresa é.
  await expect(box.locator('.action-row', { hasText: `Revisar e abrir: ${title}` })).toContainText('Distribuição Teste Ltda · Rascunho ainda não enviado');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('Painel: parcelas da semana e exceção à espera da decisão entram na fila; sem nada, ela aponta a Central', async ({ page }) => {
  const installment = (id, operation, days, more = {}) => ({ facility_id: id, operation, legal_entity_id: D_ENT, currency: 'BRL', due_on: day(days), principal: '250000.00', last: false, ...more });
  const period = '00000000-0000-4000-8000-0000000000d1', entities = [{ id: D_ENT, legal_name: 'Distribuição Teste Ltda', kind: 'legal_entity', status: 'active' }];
  await setup(page, { role: 'finance_manager', entities, attention: { debt: { due: [installment(F1, 'Capital de giro', 3), installment(F2, 'Linha externa', 5, { currency: 'USD' })] }, exceptions: [{ id: period, title: 'Dívida líquida / EBITDA', legal_entity_id: D_ENT, contract_id: C1, task_id: null }] } });
  await page.goto('/finance/dashboard.html');
  const box = page.locator('#precisa-de-voce'), row = (title) => box.locator('.action-row', { hasText: title });
  await expect(row('Decidir a exceção: Dívida líquida / EBITDA')).toContainText('Espera a sua decisão');
  await expect(row('Decidir a exceção: Dívida líquida / EBITDA').getByRole('link').first()).toHaveAttribute('href', `/finance/covenants.html?id=${period}`);
  await expect(row('2 parcelas a pagar em 7 dias')).toContainText(/Distribuição Teste Ltda · Capital de giro, R\$\s250\.000,00 de principal em .*; Linha externa, US\$\s250\.000,00/);
  await expect(row('2 parcelas a pagar em 7 dias')).toContainText('Prazo em 3 dias');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  // Nada com a pessoa não quer dizer dívida em dia: a lista vazia leva a quem mostra o resto.
  await page.unrouteAll();
  await setup(page, { role: 'finance_manager', entities, quiet: true, overview: { ...OVERVIEW, contracts: [{ ...CONTRACT, ends_on: day(900), renewal_notice_days: 30 }] } });
  await page.goto('/finance/dashboard.html');
  await expect(box.getByText('Nenhum passo espera você')).toBeVisible();
  await expect(box.getByRole('link', { name: 'Abrir a Central' })).toHaveAttribute('href', '/finance/economic-center.html');
  await expect(box.getByText('Tudo em dia')).toHaveCount(0);
});

test('Painel avisa quando a dívida não carrega, com o caminho de cada parte; quem só consulta não recebe cobrança nem a leitura', async ({ page }) => {
  await setup(page, { role: 'admin', attentionStatus: 500 });
  await page.goto('/finance/dashboard.html');
  const warning = page.locator('[data-signals="failed"]');
  await expect(warning).toContainText('Não conseguimos carregar Dívida, Missões em andamento e Exceções de covenant agora');
  await expect(warning.getByRole('link', { name: 'Abrir Carteira' })).toHaveAttribute('href', '/finance/portfolio.html');
  await expect(warning.getByRole('link', { name: 'Abrir Missões' })).toHaveAttribute('href', '/finance/missions.html');
  await page.unrouteAll();
  const { calls } = await setup(page, { role: 'viewer', attention: ATTENTION });
  await page.goto('/finance/dashboard.html');
  await expect(page.locator('#precisa-de-voce').getByRole('heading', { name: 'Precisa de você' })).toBeVisible();
  await expect(page.getByText(/Termina sem substituição|Vencida e ainda ativa/)).toHaveCount(0);
  expect(calls.some((c) => c.path === 'attention')).toBe(false);
});

test('Painel avisa quando a fila de missões não carrega, em vez de dizer que nada espera decisão', async ({ page }) => {
  await setup(page, { role: 'admin', missionsStatus: 500 });
  await page.goto('/finance/dashboard.html');
  const warning = page.locator('[data-signals="failed"]');
  await expect(warning).toContainText('Missões econômicas');
  await expect(warning.getByRole('link', { name: 'Abrir Missões' })).toHaveAttribute('href', '/finance/missions.html');
});

// Aprovações reúne tudo que espera decisão: solicitações e missões, com a mesma regra de quem decide. A decisão continua na missão.
const PLAN = { estimates: { delta_installments: '75264.92', horizon_months: 12 }, materiality: { threshold_amount: '10000.00', currency: 'BRL' } };

test('Aprovações mostra a missão que espera a pessoa, com o impacto e o caminho para decidir', async ({ page }) => {
  const { calls } = await setup(page, { role: 'finance_manager', missions: [{ ...MISSION, plan: PLAN, proposed_at: `${day(-1)}T10:00:00Z` }, { ...MISSION, id: MISSION.id.replace(/f1$/, 'f2'), proposed_by: 'u1', objective: 'Missão que eu propus' }] });
  await page.goto('/finance/approvals.html');
  await expect(page.getByRole('tab', { name: /Aguardando você 1/ })).toHaveAttribute('aria-selected', 'true');
  // A aba que não está aberta continua montada, escondida.
  const row = page.getByTestId('mission-decision').filter({ visible: true });
  await expect(row).toHaveCount(1);
  await expect(row.getByRole('heading', { name: MISSION.objective })).toBeVisible();
  await expect(row).toContainText(/\+R\$\s75\.264,92/);
  await expect(row).toContainText('Aprovar autoriza só a tarefa interna do plano.');
  await expect(row).toContainText('Aguardando você');
  await expect(row.getByRole('link', { name: 'Revisar e decidir' })).toHaveAttribute('href', `/finance/missions.html?entidade=${M_ENT}&missao=${MISSION.id}`);
  // Aprovar uma missão exige ver as premissas: a lista não tem esse botão.
  await expect(row.getByRole('button', { name: 'Aprovar' })).toHaveCount(0);
  expect(calls.find((c) => c.path === 'economic-missions').query).toMatchObject({ organization_id: ORG, queue: 'decisions' });
  // O que a própria pessoa propôs fica com ela, à espera de outra.
  await page.getByRole('tab', { name: /Solicitadas por você 1/ }).click();
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Missão que eu propus');
  await expect(row).toContainText('Outra pessoa decide');
  await expect(row.getByRole('link', { name: 'Revisar e decidir' })).toHaveCount(0);
  await page.getByRole('searchbox', { name: /Buscar/ }).fill('nada com este nome');
  await expect(row).toHaveCount(0);
});

test('Aprovações avisa quando as missões não puderam ser lidas; sem acesso a missões, não acusa falha', async ({ page }) => {
  await setup(page, { missionsStatus: 500 });
  await page.goto('/finance/approvals.html');
  await expect(page.getByText('As missões que esperam decisão não puderam ser lidas')).toBeVisible();
  await page.unroute('**/api/finance/**');
  await setup(page, { missionsStatus: 403 });
  await page.reload();
  await expect(page.getByText('Nenhuma decisão esperando por você')).toBeVisible();
  await expect(page.getByText('As missões que esperam decisão não puderam ser lidas')).toHaveCount(0);
});
