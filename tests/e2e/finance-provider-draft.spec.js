import { test, expect } from '@playwright/test';

// Rascunho da proposta no portal do provedor: nada do que foi digitado se perde
// em silêncio. Sessão simulada por `page.route`; a revisão otimista do rascunho
// e o isolamento por instituição são provados em tests/database.

const PROVIDER = '00000000-0000-4000-8000-0000000000c1';
// O prazo da solicitação sintética tem data fixa: quem lê o texto "no prazo" fixa também o dia da leitura.
const BEFORE_DEADLINE = new Date('2026-12-20T15:00:00Z');
const PROPOSAL = '00000000-0000-4000-8000-0000000000d1';
const ASSIGNMENT = {
  proposal_id: PROPOSAL, rfq_id: '00000000-0000-4000-8000-0000000000b1', title: 'Capital de giro 2027', product: 'credit', rfq_status: 'open',
  rfq_revision: 1, response_deadline: '2027-12-01', buyer_name: 'Empresa compradora', demand: { amount: 1000000, purpose: 'capital_de_giro', term_months: 24 },
  version: null, terms: {}, has_draft: false
};

async function mockProvider(page, { patch = () => 200, assignment = ASSIGNMENT, pendingInvites = null } = {}) {
  const calls = [];
  await page.route('**/api/finance/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace('/api/finance/', '');
    const json = (payload, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
    if (path === 'organizations') return json({ ok: true, rows: [{ id: PROVIDER, kind: 'PROVIDER', legal_name: 'Banco Atlas S.A.' }] });
    if (path === 'assignments') return json({ ok: true, rows: [assignment], ...(pendingInvites ? { pending_invites: pendingInvites } : {}) });
    if (path === 'members') return json({ ok: true, rows: [], viewer_id: 'u1' });
    if (path === 'proposal-draft' && request.method() === 'GET') return json({ ok: true, draft: null });
    if (path === 'proposal-draft' && request.method() === 'PATCH') {
      calls.push(request.postDataJSON());
      const status = patch(calls.length);
      return status === 200 ? json({ ok: true, revision: calls.length, updated_at: new Date().toISOString() }) : json({ ok: false, error: 'Serviço indisponível.' }, status);
    }
    if (['notifications', 'events', 'comments', 'tasks', 'rfq-revisions'].includes(path)) return json({ ok: true, rows: [] });
    if (path === 'signals') return json({ ok: true });
    return json({ ok: false }, 404);
  });
  return calls;
}

test('falha ao salvar o rascunho: a volta da conexão salva de novo, sem a pessoa redigitar', async ({ page }) => {
  let failing = true;
  const calls = await mockProvider(page, { patch: () => (failing ? 503 : 200) });
  await page.goto(`/provider/proposal.html?proposal=${PROPOSAL}`);
  const indicator = page.locator('#proposal-form .save-indicator');
  await page.getByLabel('Valor ofertado (R$)').fill('950000');
  await expect(indicator).toContainText('Falha ao salvar');
  failing = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(indicator).toContainText('Rascunho salvo');
  expect(calls.at(-1).terms.offered_amount).toBe('950000');
});

test('sair com alteração ainda não salva avisa e tenta salvar antes', async ({ page }) => {
  const calls = await mockProvider(page);
  await page.goto(`/provider/proposal.html?proposal=${PROPOSAL}`);
  await page.getByLabel('Valor ofertado (R$)').fill('870000');
  // Antes do salvamento automático (0,9 s): fechar a aba não pode descartar em silêncio.
  const dialog = page.waitForEvent('dialog');
  await page.close({ runBeforeUnload: true });
  const shown = await dialog;
  expect(shown.type()).toBe('beforeunload');
  await shown.dismiss();
  await expect.poll(() => calls.some((call) => call.terms.offered_amount === '870000')).toBe(true);
});

test('aba em segundo plano salva o rascunho na hora; sem alteração, sair não pergunta nada', async ({ page }) => {
  const calls = await mockProvider(page);
  await page.goto(`/provider/proposal.html?proposal=${PROPOSAL}`);
  await page.getByLabel('Valor ofertado (R$)').fill('910000');
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(() => calls.length, { timeout: 500 }).toBe(1);
  await expect(page.locator('#proposal-form .save-indicator')).toContainText('Rascunho salvo');
  let asked = false;
  page.on('dialog', (dialog) => { asked = true; dialog.accept(); });
  await page.close({ runBeforeUnload: true });
  expect(asked).toBe(false);
});

test('prazo de resposta vencido com coleta aberta: o provedor é avisado antes de enviar', async ({ page }) => {
  await mockProvider(page, { assignment: { ...ASSIGNMENT, response_deadline: '2026-01-05' } });
  await page.goto(`/provider/proposal.html?proposal=${PROPOSAL}`);
  await expect(page.locator('.proposal-status')).toContainText('O prazo de resposta já passou.');
  await expect(page.locator('.proposal-status')).toContainText('registrada como enviada após o prazo');
});

test('conflito de rascunho: o aviso com "Recarregar" é anunciado como alerta e não some sozinho', async ({ page }) => {
  await page.clock.install();
  await mockProvider(page, { patch: () => 409 });
  await page.goto(`/provider/proposal.html?proposal=${PROPOSAL}`);
  await page.getByLabel('Valor ofertado (R$)').fill('920000');
  await page.clock.runFor(1500);
  const alert = page.getByRole('alert').filter({ hasText: 'Este rascunho mudou em outra aba' });
  await expect(alert).toBeVisible();
  await expect(alert.getByRole('button', { name: 'Recarregar' })).toBeVisible();
  await page.clock.runFor(30_000);
  await expect(alert.getByRole('button', { name: 'Recarregar' })).toBeVisible();
});

test('histórico do provedor: condições de cada versão enviada, mudanças legíveis e ausência explícita', async ({ page }) => {
  const v1 = { offered_amount: 1000000, interest_rate_month: 1.29, index: 'pre', term_months: 24, collateral_required: 'Aval dos sócios' };
  const v2 = { offered_amount: 1000000, interest_rate_month: 1.24, index: 'cdi', term_months: 24 };
  await mockProvider(page, { assignment: { ...ASSIGNMENT, version: 2, terms: v2, rfq_revision: 2,
    history: [
      { version: 2, submitted_at: '2026-10-10T14:00:00Z', note: 'Ajuste após a revisão 2', rfq_revision: 2, terms: v2 },
      { version: 1, submitted_at: '2026-10-01T14:00:00Z', note: null, rfq_revision: 1, terms: v1 }
    ] } });
  await page.goto(`/provider/proposal.html?proposal=${PROPOSAL}`);
  const history = page.locator('.version-history');
  const latest = history.locator('#versao-2');
  await expect(latest).toContainText('responde à rev. 2');
  await expect(latest).toContainText('Nota: Ajuste após a revisão 2');
  // Diferenças pela regra da comparação, com unidade e indexador por extenso.
  const changes = latest.getByRole('list', { name: 'Mudanças desde a versão 1' });
  await expect(changes).toContainText('Taxa (% a.m.): 1,29% → 1,24%');
  await expect(changes).toContainText('Indexador: Pré-fixado → CDI');
  await expect(changes).toContainText('Garantias exigidas: Aval dos sócios → não informado');
  await expect(changes).not.toContainText('Valor ofertado');
  // Condições daquela versão (snapshot), ausência explícita, sem JSON nem código.
  await history.locator('#versao-1').getByText('Condições desta versão').click();
  const terms = history.locator('#versao-1 .version-terms');
  await expect(terms).toContainText('1,29%');
  await expect(terms).toContainText('Pré-fixado');
  await expect(terms).toContainText('Não informado');
  await expect(history).not.toContainText(/\{|\bpre\b|\bcdi\b|null|undefined|NaN/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

// Envio da proposta pelo portal, no formato real da API (POST proposals → versão).
// Nada aparece como enviado antes da resposta confirmada; a recarga mostra a versão.
async function sendServer(page, { fail = null } = {}) {
  const state = { assignment: { ...ASSIGNMENT, history: [] }, posts: [] };
  await mockProvider(page, { assignment: state.assignment });
  await page.route('**/api/finance/assignments**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, rows: [state.assignment] }) }));
  await page.route('**/api/finance/proposals', async (route) => {
    const body = route.request().postDataJSON();
    state.posts.push(body);
    if (fail) return route.fulfill({ status: fail.status, contentType: 'application/json', body: JSON.stringify({ ok: false, code: fail.code, error: fail.error }) });
    const version = (state.assignment.version || 0) + 1;
    state.assignment = { ...state.assignment, version, terms: body.terms, submitted_rfq_revision: 1,
      history: [{ version, submitted_at: '2026-10-17T15:00:00Z', note: body.note, rfq_revision: 1, terms: body.terms }, ...state.assignment.history] };
    return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ok: true, version }) });
  });
  return state;
}

test('envio da proposta: obrigatórios validados, valor por extenso, resumo antes de enviar e versão após recarregar', async ({ page }) => {
  const server = await sendServer(page);
  await page.goto(`/provider/proposal.html?proposal=${PROPOSAL}`);
  const form = page.locator('#proposal-form');
  await form.getByRole('button', { name: 'Revisar e enviar proposta' }).click();
  await expect(form.getByText('Obrigatório para enviar.').first()).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(server.posts).toHaveLength(0);
  await form.getByLabel('Produto ofertado').fill('Giro safra');
  await form.getByLabel('Valor ofertado (R$)').fill('5000000');
  // Leitura por extenso evita erro de casa decimal; associada ao campo para leitor de tela.
  const amount = form.getByLabel('Valor ofertado (R$)');
  await expect(form.locator('.field-readout').first()).toHaveText('= R$ 5.000.000');
  await expect(amount).toHaveAttribute('aria-describedby', /-readout/);
  await form.getByLabel('Taxa (% a.m.)').fill('1.29');
  await form.getByLabel('Prazo (meses)').fill('12');
  await expect(form.locator('.completion')).toContainText('Campos obrigatórios completos');
  await form.getByRole('button', { name: 'Revisar e enviar proposta' }).click();
  const confirm = page.getByRole('dialog', { name: 'Enviar proposta?' });
  await expect(confirm).toContainText('R$ 5.000.000');
  await expect(confirm).toContainText('1,29%');
  // Cancelar não envia nada.
  await confirm.getByRole('button', { name: 'Cancelar' }).click();
  expect(server.posts).toHaveLength(0);
  await form.getByRole('button', { name: 'Revisar e enviar proposta' }).click();
  await page.getByRole('dialog', { name: 'Enviar proposta?' }).getByRole('button', { name: 'Enviar proposta' }).click();
  await expect(page.getByText('Proposta enviada como versão 1.')).toBeVisible();
  await expect(page.locator('.proposal-status')).toContainText('Proposta enviada · versão 1');
  expect(server.posts).toHaveLength(1);
  expect(server.posts[0]).toMatchObject({ proposal_id: PROPOSAL, terms: { offered_amount: '5000000', interest_rate_month: '1.29', term_months: '12', product_name: 'Giro safra' } });
  await expect(page.locator('#versao-1')).toBeVisible();
});

test('envio com dado que falta para as parcelas: o aviso diz qual, leva ao campo e some depois de preenchido', async ({ page }) => {
  const server = await sendServer(page);
  await page.goto(`/provider/proposal.html?proposal=${PROPOSAL}`);
  const form = page.locator('#proposal-form'), send = form.getByRole('button', { name: 'Revisar e enviar proposta' });
  for (const [label, value] of [['Produto ofertado', 'Giro safra'], ['Valor ofertado (R$)', '5000000'], ['Taxa (% a.m.)', '1.29'], ['Prazo (meses)', '12']]) await form.getByLabel(label).fill(value);
  await send.click();
  const confirm = page.getByRole('dialog', { name: 'Enviar proposta?' });
  await expect(confirm).toContainText('Sem indexador, sistema de amortização e carência, a empresa não consegue calcular as parcelas desta proposta. Se não há carência, informe 0.');
  // O aviso não impede o envio.
  await expect(confirm.getByRole('button', { name: 'Enviar proposta' })).toBeEnabled();
  await confirm.getByRole('button', { name: 'Completar agora' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(form.getByLabel('Indexador', { exact: true })).toBeFocused();
  expect(server.posts).toHaveLength(0);
  await form.getByLabel('Indexador', { exact: true }).selectOption('pre');
  await form.getByLabel('Amortização').selectOption('price');
  await form.getByLabel('Carência (meses)').fill('0');
  await send.click();
  await expect(confirm).toContainText('R$ 5.000.000');
  await expect(confirm.getByRole('button', { name: 'Completar agora' })).toHaveCount(0);
  await confirm.getByRole('button', { name: 'Enviar proposta' }).click();
  await expect.poll(() => server.posts.length).toBe(1);
  expect(server.posts[0].terms).toMatchObject({ index: 'pre', amortization: 'price', grace_months: '0' });
});

test('oferta em CDI: índice e spread estão nas condições principais e a taxa mensal deixa de ser obrigatória', async ({ page }) => {
  const server = await sendServer(page);
  await page.goto(`/provider/proposal.html?proposal=${PROPOSAL}`);
  const form = page.locator('#proposal-form'), send = form.getByRole('button', { name: 'Revisar e enviar proposta' });
  const index = form.getByLabel('Indexador', { exact: true }), rate = form.getByLabel('Taxa (% a.m.)'), spread = form.getByLabel('Spread sobre o indexador (% a.a.)');
  for (const [label, value] of [['Produto ofertado', 'Giro safra'], ['Valor ofertado (R$)', '5000000'], ['Prazo (meses)', '12']]) await form.getByLabel(label).fill(value);
  await expect(form.locator('.completion')).toContainText('falta Taxa');
  await expect(rate).toHaveAttribute('required', '');
  await index.selectOption('cdi');
  await send.click();
  const gap = form.getByText('Informe o percentual do CDI, o spread ou esta taxa.');
  await expect(gap).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await spread.fill('3,2');
  await expect(gap).toBeHidden();
  await expect(form.locator('.completion')).toContainText('Campos obrigatórios completos');
  await expect(rate).not.toHaveAttribute('required', '');
  // Prefixada volta a pedir a taxa; de volta ao CDI, não.
  await index.selectOption('pre');
  await expect(form.locator('.completion')).toContainText('falta Taxa');
  await index.selectOption('cdi');
  await send.click();
  const confirm = page.getByRole('dialog', { name: 'Enviar proposta?' });
  await expect(confirm).toContainText('3,2%');
  await expect(confirm).not.toContainText('Taxa (% a.m.)');
  await confirm.getByRole('button', { name: 'Enviar proposta' }).click();
  await expect.poll(() => server.posts.length).toBe(1);
  expect(server.posts[0].terms).toMatchObject({ index: 'cdi', offered_amount: '5000000', term_months: '12' });
  expect(server.posts[0].terms).not.toHaveProperty('interest_rate_month');
});

test('oferta em percentual do CDI: o campo só existe em CDI, define a taxa sozinho e não segue junto quando o índice muda', async ({ page }) => {
  const server = await sendServer(page);
  await page.goto(`/provider/proposal.html?proposal=${PROPOSAL}`);
  const form = page.locator('#proposal-form'), send = form.getByRole('button', { name: 'Revisar e enviar proposta' });
  const index = form.getByLabel('Indexador', { exact: true }), share = form.getByLabel('Percentual do CDI (%)');
  for (const [label, value] of [['Produto ofertado', 'Giro safra'], ['Valor ofertado (R$)', '5000000'], ['Prazo (meses)', '12']]) await form.getByLabel(label).fill(value);
  await expect(share).toBeHidden();
  await index.selectOption('cdi');
  await share.fill('110');
  await expect(form.locator('.completion')).toContainText('Campos obrigatórios completos');
  // Em IPCA o percentual some da tela e do que é enviado; a taxa volta a faltar.
  await index.selectOption('ipca');
  await expect(share).toBeHidden();
  await send.click();
  await expect(form.getByText('Informe o spread do índice ou esta taxa.')).toBeVisible();
  await index.selectOption('cdi');
  await expect(share).toHaveValue('110');
  await send.click();
  const confirm = page.getByRole('dialog', { name: 'Enviar proposta?' });
  await expect(confirm).toContainText('110%');
  await expect(confirm).toContainText('Sem sistema de amortização e carência, a empresa não consegue calcular');
  await confirm.getByRole('button', { name: 'Enviar proposta' }).click();
  await expect.poll(() => server.posts.length).toBe(1);
  expect(server.posts[0].terms).toMatchObject({ index: 'cdi', index_percentage: '110' });
  for (const key of ['interest_rate_month', 'index_spread']) expect(server.posts[0].terms).not.toHaveProperty(key);
});

test('envio recusado pelo servidor: nada aparece como enviado, botão volta e o motivo é dito', async ({ page }) => {
  await page.clock.setFixedTime(BEFORE_DEADLINE);
  const server = await sendServer(page, { fail: { status: 409, code: 'rfq_not_collecting', error: 'A coleta desta solicitação foi encerrada. A proposta não foi enviada.' } });
  await page.goto(`/provider/proposal.html?proposal=${PROPOSAL}`);
  const form = page.locator('#proposal-form');
  await form.getByLabel('Produto ofertado').fill('Giro safra');
  await form.getByLabel('Valor ofertado (R$)').fill('5000000');
  await form.getByLabel('Taxa (% a.m.)').fill('1.29');
  await form.getByLabel('Prazo (meses)').fill('12');
  await form.getByRole('button', { name: 'Revisar e enviar proposta' }).click();
  await page.getByRole('dialog', { name: 'Enviar proposta?' }).getByRole('button', { name: 'Enviar proposta' }).click();
  await expect(page.getByText('A coleta desta solicitação foi encerrada. A proposta não foi enviada.')).toBeVisible();
  expect(server.posts).toHaveLength(1);
  await expect(page.locator('.proposal-status')).toContainText('Rascunho — ainda não enviado.');
  await expect(form.getByRole('button', { name: 'Revisar e enviar proposta' })).toBeEnabled();
  await expect(form.getByLabel('Valor ofertado (R$)')).toHaveValue('5000000');
});

test('link de proposta de outra instituição: "Proposta não encontrada", sem dado da solicitação', async ({ page }) => {
  await mockProvider(page);
  await page.goto('/provider/proposal.html?proposal=00000000-0000-4000-8000-0000000000ff');
  await expect(page.locator('.empty-title')).toHaveText('Proposta não encontrada');
  await expect(page.locator('main')).toContainText('Este link não pertence à sua instituição');
  await expect(page.locator('main')).not.toContainText('Capital de giro 2027');
  await expect(page.locator('#proposal-form')).toHaveCount(0);
});

test('comprador sem nome na resposta: o portal não inventa "Empresa"', async ({ page }) => {
  await page.clock.setFixedTime(BEFORE_DEADLINE);
  const { buyer_name: _omitted, ...withoutBuyer } = ASSIGNMENT;
  await mockProvider(page, { assignment: withoutBuyer });
  await page.goto('/provider/index.html');
  await expect(page.locator('#provider-status')).toContainText('Responda: Capital de giro 2027');
  await expect(page.locator('#provider-status .next-hero-text')).toHaveText(/^Prazo /);
});

test('convite sem nome do comprador: o portal mostra a solicitação, sem "undefined" nem empresa inventada', async ({ page }) => {
  await mockProvider(page, { pendingInvites: [{ id: 'i1', title: 'Antecipação de recebíveis 2027', product: 'credit', response_deadline: '2020-01-01', created_at: '2026-10-01T10:00:00Z', demo_token: 't' }] });
  await page.goto('/provider/index.html');
  const hero = page.locator('#provider-status');
  await expect(hero).toContainText('Aceite o convite: Antecipação de recebíveis 2027');
  const card = page.locator('#convites');
  await expect(card).toContainText('Antecipação de recebíveis 2027');
  await expect(page.locator('#view')).not.toContainText('undefined');
});

test('nome longo do comprador (buyer_name da #215) cabe no celular estreito e aparece uma vez por cartão', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  const buyer = 'Companhia Brasileira de Alimentos e Bebidas Vegetais do Centro-Oeste Participações S.A.';
  await mockProvider(page, { assignment: { ...ASSIGNMENT, buyer_name: buyer } });
  await page.goto('/provider/index.html');
  await expect(page.locator('#provider-status')).toContainText(buyer);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  for (const node of await page.locator('.opportunity-kicker').all()) {
    expect((await node.innerText()).split(buyer).length - 1).toBeLessThanOrEqual(1);
  }
});

test('proposta: quem pediu aparece no topo e no resumo do celular; sem nome, nada é inventado', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  const buyer = 'Companhia Brasileira de Alimentos e Bebidas Vegetais do Centro-Oeste Participações S.A.';
  await mockProvider(page, { assignment: { ...ASSIGNMENT, buyer_name: buyer } });
  await page.goto(`/provider/proposal.html?proposal=${PROPOSAL}`);
  await expect(page.locator('.meta-buyer')).toHaveText(`Solicitado por ${buyer}`);
  await expect(page.locator('.demand-peek-title')).toHaveText(`O que ${buyer} pediu`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  // A barra de envio no celular não cobre o formulário: no máximo 1/5 da tela.
  const bar = await page.locator('.proposal-bar').boundingBox();
  if (page.viewportSize().width < 760) expect(bar.height).toBeLessThanOrEqual(720 / 5 + 8);

  const { buyer_name: _omitted, ...withoutBuyer } = ASSIGNMENT;
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await mockProvider(page, { assignment: withoutBuyer });
  await page.goto(`/provider/proposal.html?proposal=${PROPOSAL}`);
  await expect(page.locator('.meta-buyer')).toHaveCount(0);
  await expect(page.locator('.demand-peek-title')).toHaveText('O que a empresa pediu');
});

test('convite em destaque: uma só ação principal na tela; o cartão do convite não compete com ela', async ({ page }) => {
  await mockProvider(page, { pendingInvites: [{ id: 'i1', title: 'Antecipação de recebíveis 2027', product: 'credit', response_deadline: '2020-01-01', created_at: '2026-10-01T10:00:00Z', demo_token: 't' }] });
  await page.goto('/provider/index.html');
  await expect(page.locator('#provider-status .btn-primary')).toHaveText(/Aceitar convite/);
  await expect(page.locator('#view .btn-primary')).toHaveCount(1);
  await expect(page.locator('#convites').getByRole('button', { name: 'Aceitar' })).toBeVisible();
});

test('caixa da instituição: rascunho separado do que falta responder e fronteira de visibilidade explícita', async ({ page }) => {
  await mockProvider(page, { assignment: { ...ASSIGNMENT, has_draft: true } });
  await page.goto('/provider/index.html');
  await expect(page.getByRole('heading', { name: 'Rascunhos (1)' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /^Para responder/ })).toHaveCount(0);
  await expect(page.getByRole('note')).toContainText('apenas as suas propostas');
  await expect(page.getByRole('note')).toContainText('nunca aparecem aqui');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

// v3.8: pendências da própria proposta no portal — sem dado da empresa ou de concorrentes.
test('portal mostra condições obrigatórias em branco e validade da própria proposta', async ({ page }) => {
  const soon = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  await mockProvider(page, { assignment: { ...ASSIGNMENT, version: 1, submitted_rfq_revision: 1, terms: { offered_amount: 900000, valid_until: soon } } });
  await page.goto('/provider/index.html');
  const row = page.locator(`#rfq-${ASSIGNMENT.rfq_id}`);
  await expect(row).toContainText('Condições obrigatórias não informadas na versão enviada: Taxa, Prazo, Produto ofertado');
  await expect(row).toContainText(/Sua proposta vale até/);
  await expect(row).toContainText('prazo 01 de dez de 2027');
  await expect(page.locator('#provider-status')).toContainText('Confira a validade da sua proposta');
  for (const banned of [/concorrente/i, /ranking/i, /melhor proposta/i]) await expect(row.getByText(banned)).toHaveCount(0);
});

test('validade não informada aparece como ausente, não como em dia', async ({ page }) => {
  await mockProvider(page, { assignment: { ...ASSIGNMENT, version: 1, submitted_rfq_revision: 1, terms: { offered_amount: 900000, interest_rate_month: 1.2, term_months: 24, product_name: 'Capital de giro' } } });
  await page.goto('/provider/index.html');
  const row = page.locator(`#rfq-${ASSIGNMENT.rfq_id}`);
  await expect(row).toContainText('Validade da sua proposta não informada');
  await expect(row).not.toContainText('Condições obrigatórias não informadas');
  await expect(page.locator('#provider-status')).toContainText('Nada pendente agora');
});

test('proposta vencida: o portal diz o que fazer em cada etapa, e avisa antes de enviar outra com a data passada', async ({ page }) => {
  const sent = { ...ASSIGNMENT, version: 1, submitted_rfq_revision: 1, terms: { institution: 'Banco Atlas S.A.', offered_amount: 900000, interest_rate_month: 1.2, term_months: 24, product_name: 'Capital de giro', valid_until: '2026-12-18' } };
  await page.clock.setFixedTime(BEFORE_DEADLINE);
  // Em avaliação: nova versão não entra, e o caminho é a conversa.
  await mockProvider(page, { assignment: { ...sent, rfq_status: 'comparing' } });
  await page.goto('/provider/index.html');
  await expect(page.locator('#provider-status')).toContainText('Diga se a sua proposta continua valendo: Capital de giro 2027');
  await expect(page.locator('#provider-status')).toContainText('a empresa ainda está avaliando. Se as condições continuam valendo, diga à empresa na conversa da solicitação.');
  await page.goto(`/provider/proposal.html?proposal=${PROPOSAL}`);
  await expect(page.locator('.proposal-status')).toContainText('Validade da sua proposta venceu em 18 de dez de 2026. Se as condições continuam valendo, diga à empresa na conversa da solicitação.');
  // Em coleta: outra data em nova versão. A data antiga vem preenchida, e enviar com ela pede atenção sem impedir.
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await mockProvider(page, { assignment: sent });
  await page.goto(`/provider/proposal.html?proposal=${PROPOSAL}`);
  await expect(page.locator('.proposal-status')).toContainText('Proposta enviada · versão 1, com a validade vencida');
  await page.getByRole('button', { name: 'Revisar e enviar proposta' }).click();
  const late = page.getByRole('dialog').locator('#proposal-late');
  await expect(late).toContainText('A validade informada, 18 de dez de 2026, já passou. A empresa vai receber esta versão como vencida.');
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Enviar proposta' })).toBeEnabled();
  await late.getByRole('button', { name: 'Corrigir a validade' }).click();
  await expect(page.locator('#proposal-form [name="valid_until"]')).toBeFocused();
  await page.locator('#proposal-form [name="valid_until"]').fill('2027-01-31');
  await page.getByRole('button', { name: 'Revisar e enviar proposta' }).click();
  await expect(page.getByRole('dialog')).toBeVisible(); await expect(page.locator('#proposal-late')).toHaveCount(0);
});

test('revisão antiga: erro é explícito, retry recupera os dois snapshots sem perder rascunho',async({page},testInfo)=>{
 const assignment={...ASSIGNMENT,demand:{...ASSIGNMENT.demand,amount:2000000},rfq_revision:25,submitted_rfq_revision:1,version:1,terms:{institution:'Banco Atlas S.A.'}};
 await mockProvider(page,{assignment});let reads=0;const queries=[];
 await page.route('**/api/finance/rfq-revisions**',route=>{
  reads++;const q=new URL(route.request().url()).searchParams;
  queries.push(Object.fromEntries(q));
  if(reads===1)return route.fulfill({status:503,json:{ok:false,error:'Histórico indisponível.'}});
  return route.fulfill({json:{ok:true,rows:[{revision:1,snapshot:{title:'Capital de giro 2027',demand:{amount:1000000}}},{revision:25,snapshot:{title:'Capital de giro 2027',demand:{amount:2000000}}}]}});
 });
 await page.goto(`/provider/proposal.html?proposal=${PROPOSAL}`);
 await expect(page.locator('#proposal-form')).toBeVisible();
 if(process.env.LIFECYCLE_CAPTURE==='before'){await page.waitForLoadState('networkidle');await page.screenshot({path:`reports/provider-revision-before-${testInfo.project.name}.png`});}
 const review=page.locator('.revision-review');
 await expect(review).toContainText('Histórico indisponível');
 expect(queries[0]).toMatchObject({from_revision:'1',to_revision:'25'});
 await page.getByLabel('Valor ofertado (R$)').fill('1700000');
 await review.getByRole('button').click();
 await expect(review.locator('.diff-list')).toContainText('2.000.000');
 await expect(page.getByLabel('Valor ofertado (R$)')).toHaveValue('1700000');
 if(process.env.LIFECYCLE_CAPTURE)await page.screenshot({path:`reports/provider-revision-${process.env.LIFECYCLE_CAPTURE}-${testInfo.project.name}.png`});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
});

test('snapshot antigo não autorizado não vira ausência de alterações',async({page})=>{
 await mockProvider(page,{assignment:{...ASSIGNMENT,rfq_revision:25,submitted_rfq_revision:1,version:1}});
 await page.goto(`/provider/proposal.html?proposal=${PROPOSAL}`);
 await expect(page.locator('.revision-review')).toContainText('Não recuperamos as duas revisões autorizadas');
 await expect(page.locator('.revision-review')).not.toContainText('Nenhuma diferença');
});

test('lifecycle: instituição recupera proposta autorizada fora da lista sem perder resposta',async({page},info)=>{
  await mockProvider(page);
  let exact=0;
  await page.route('**/api/finance/assignments?*',route=>{
    const scoped=new URL(route.request().url()).searchParams.get('proposal_id');
    if(scoped) exact++;
    return route.fulfill({json:{ok:true,rows:scoped?[ASSIGNMENT]:[]}});
  });
  await page.goto(`/provider/proposal.html?proposal=${PROPOSAL}`);
  await page.waitForLoadState('networkidle');
  if(process.env.PROCUREMENT_CAPTURE) await page.screenshot({path:`reports/provider-context-${process.env.PROCUREMENT_CAPTURE}-${info.project.name}.png`,fullPage:true});
  await expect(page.getByRole('heading',{level:1})).toHaveText(ASSIGNMENT.title);
  await page.getByLabel('Valor ofertado (R$)').fill('935000');
  await expect(page.locator('#proposal-form .save-indicator')).toContainText('Rascunho salvo');
  expect(exact).toBe(1);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('lifecycle: proposta não autorizada nunca abre formulário de outra instituição',async({page})=>{
  await mockProvider(page);
  await page.route('**/api/finance/assignments?*',route=>route.fulfill({json:{ok:true,rows:[]}}));
  await page.goto(`/provider/proposal.html?proposal=${PROPOSAL}`);
  await expect(page.getByText('Proposta não encontrada',{exact:true})).toBeVisible();
  await expect(page.locator('#proposal-form')).toHaveCount(0);
});

test('lifecycle: detalhe revalida acesso em vez de usar oportunidade do resumo',async({page})=>{
 await mockProvider(page);
 await page.route('**/api/finance/assignments?*',route=>route.fulfill({json:{ok:true,rows:new URL(route.request().url()).searchParams.has('proposal_id')?[]:[ASSIGNMENT]}}));
 await page.goto(`/provider/proposal.html?proposal=${PROPOSAL}`);
 await expect(page.getByText('Proposta não encontrada',{exact:true})).toBeVisible();
 await expect(page.locator('#proposal-form')).toHaveCount(0);
});

// ------------------------------------------------------------ Instituições 2.0
// Aceite e envio só viram sucesso com a resposta do servidor; resultado
// incerto não reenvia às cegas. Sessão simulada (teste de UI).
const INVITE = { id: 'i1', title: 'Antecipação de recebíveis 2027', product: 'credit', response_deadline: null, created_at: '2026-10-01T10:00:00Z', demo_token: 'a'.repeat(64), buyer_name: 'Grupo Vitta' };

test('aceite: a confirmação explica que não é proposta nem crédito; cancelar não envia; sem prazo é dito como tal', async ({ page }) => {
  await mockProvider(page, { pendingInvites: [INVITE] });
  let accepts = 0;
  await page.route('**/api/finance/invites/accept', (route) => { accepts += 1; return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, inviteId: 'x' }) }); });
  await page.goto('/provider/index.html');
  await expect(page.locator('#convites')).toContainText('sem prazo informado');
  await page.locator('#convites').getByRole('button', { name: /Aceitar convite: Antecipação/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Aceitar o convite de Grupo Vitta?' });
  await expect(dialog).toContainText('Não envia proposta, não aprova crédito');
  await expect(dialog).toContainText('sem prazo informado');
  await dialog.getByRole('button', { name: 'Cancelar' }).click();
  expect(accepts).toBe(0);
  await page.locator('#convites').getByRole('button', { name: /Aceitar convite: Antecipação/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Aceitar convite' }).click();
  await expect(page).toHaveURL(/\/provider\/rfqs\.html$/);
  expect(accepts).toBe(1);
});

test('aceite com queda de rede: nada de sucesso, botão não reenvia e a tela manda conferir', async ({ page }) => {
  await mockProvider(page, { pendingInvites: [INVITE] });
  let accepts = 0;
  await page.route('**/api/finance/invites/accept', (route) => { accepts += 1; return route.abort('connectionreset'); });
  await page.goto('/provider/index.html');
  const accept = page.locator('#convites').getByRole('button', { name: /Aceitar convite: Antecipação/ });
  await accept.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Aceitar convite' }).click();
  await expect(page.getByText(/A resposta não confirmou o aceite/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Atualizar portal' })).toBeVisible();
  await expect(accept).toBeDisabled();
  await expect(page.getByText(/^Convite aceito/)).toHaveCount(0);
  expect(accepts).toBe(1);
});

test('convite já usado, expirado ou revogado: explica e orienta, sem sucesso falso', async ({ page }) => {
  await mockProvider(page);
  await page.route('**/api/finance/invites/accept', (route) => route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'Este convite não é válido para esta conta: ele pode ter expirado, já ter sido usado, ter sido revogado ou ter sido enviado a outro e-mail.', code: 'invite_invalid' }) }));
  await page.goto(`/provider/invite.html#token=${'b'.repeat(64)}`);
  await page.getByRole('button', { name: 'Aceitar convite' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Aceitar convite' }).click();
  await expect(page.locator('#invite-state')).toContainText('pode ter expirado');
  await expect(page.locator('#invite-state')).toContainText('Peça um novo link à empresa');
  await expect(page.locator('#invite-state')).toHaveClass(/callout-danger/);
});

test('envio da proposta sem confirmação: não reenvia; "Conferir envio" acha a versão registrada', async ({ page }) => {
  const ready = { ...ASSIGNMENT, terms: { institution: 'Banco Atlas S.A.', product_name: 'Giro Atlas', offered_amount: 900000, interest_rate_month: 1.3, term_months: 24 } };
  await mockProvider(page, { assignment: ready });
  let sent = 0;
  let current = ready;
  await page.route('**/api/finance/assignments**', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, rows: [current] }) }));
  await page.route('**/api/finance/proposals', (route) => { sent += 1; current = { ...ready, version: 1, submitted_rfq_revision: 1 }; return route.abort('connectionreset'); });
  await page.goto(`/provider/proposal.html?proposal=${PROPOSAL}`);
  await page.getByRole('button', { name: 'Revisar e enviar proposta' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Enviar proposta' }).click();
  const status = page.locator('.proposal-status');
  await expect(status).toContainText('O envio não foi confirmado.');
  await expect(page.getByRole('button', { name: 'Revisar e enviar proposta' })).toBeDisabled();
  await status.getByRole('button', { name: 'Conferir envio' }).click();
  await expect(status).toContainText('Proposta enviada · versão 1');
  expect(sent).toBe(1);
});

test('convite com prazo informado já passado: dito como tal, sem prometer que o aceite vale', async ({ page }) => {
  await mockProvider(page, { pendingInvites: [{ ...INVITE, response_deadline: '2020-01-01' }] });
  await page.goto('/provider/index.html');
  await expect(page.locator('#convites')).toContainText('já passou; o aceite depende de o convite ainda estar válido');
});

// Recusa institucional (POST invites/decline, #293): confirmação, motivo do
// catálogo, sem aceitar nem criar proposta; replay seguro após resposta incerta.
test('recusa: confirmação com motivo, payload do contrato, estado final e nenhum aceite', async ({ page }) => {
  await mockProvider(page);
  const declines = []; let accepts = 0;
  await page.route('**/api/finance/invites/accept', (route) => { accepts += 1; return route.fulfill({ json: { ok: true } }); });
  await page.route('**/api/finance/invites/decline', (route) => { declines.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true, invite_id: '00000000-0000-4000-8000-0000000000e1', status: 'declined', declined_at: '2026-10-31T12:00:00Z', replayed: false } }); });
  await page.goto(`/provider/invite.html#token=${'c'.repeat(64)}`);
  await page.getByRole('button', { name: 'Recusar convite' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('nenhuma proposta é criada');
  await dialog.getByLabel('Motivo (opcional)').selectOption('capacity');
  await dialog.getByRole('button', { name: 'Recusar convite' }).click();
  await expect(page.locator('#invite-state')).toHaveAttribute('data-state', 'declined');
  await expect(page.locator('#invite-state')).toContainText('nenhuma proposta foi criada');
  expect(declines).toEqual([{ token: 'c'.repeat(64), provider_organization_id: PROVIDER, expected_status: 'invited', confirmed: true, reason: 'capacity' }]);
  expect(accepts).toBe(0);
  await expect(page.getByRole('button', { name: 'Aceitar convite' })).toBeDisabled();
});

test('recusa: cancelar não envia; resposta incerta reenvia o mesmo pedido e reconcilia pelo replay', async ({ page }) => {
  await mockProvider(page);
  const declines = [];
  await page.route('**/api/finance/invites/decline', (route) => { declines.push(route.request().postDataJSON());
    return declines.length === 1 ? route.abort('connectionreset') : route.fulfill({ json: { ok: true, invite_id: 'x', status: 'declined', declined_at: '2026-10-31T12:00:00Z', replayed: true } }); });
  await page.goto(`/provider/invite.html#token=${'d'.repeat(64)}`);
  await page.getByRole('button', { name: 'Recusar convite' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancelar' }).click();
  expect(declines).toHaveLength(0);
  await page.getByRole('button', { name: 'Recusar convite' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Recusar convite' }).click();
  await expect(page.locator('#invite-state')).toContainText('não duplica o registro');
  await page.getByRole('button', { name: 'Recusar convite' }).click();
  await expect(page.locator('#invite-state')).toContainText('A recusa já estava registrada');
  expect(declines).toHaveLength(2);
  expect(declines[1]).toEqual(declines[0]);
});

test('recusa: convite inválido (409) explica sem revelar concorrentes e desativa a recusa', async ({ page }) => {
  await mockProvider(page);
  await page.route('**/api/finance/invites/decline', (route) => route.fulfill({ status: 409, json: { ok: false, error: 'Convite inválido.', code: 'invite_invalid' } }));
  await page.goto(`/provider/invite.html#token=${'e'.repeat(64)}`);
  await page.getByRole('button', { name: 'Recusar convite' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Recusar convite' }).click();
  await expect(page.locator('#invite-state')).toContainText('não pode mais ser recusado');
  await expect(page.getByRole('button', { name: 'Recusar convite' })).toBeDisabled();
});

// Retomada do convite: quem abre o link sem sessão entra e volta com o convite,
// sem o token passar pela URL do login. Sessão simulada (teste de UI).
test('convite aberto sem sessão: login não perde o token e ele não vai para a URL do login', async ({ page }) => {
  const token = 'f'.repeat(64);
  let signedIn = false, accepts = 0;
  await mockProvider(page);
  await page.route('**/api/finance/organizations', (route) => (signedIn
    ? route.fulfill({ json: { ok: true, rows: [{ id: PROVIDER, kind: 'PROVIDER', legal_name: 'Banco Atlas S.A.' }] } })
    : route.fulfill({ status: 401, json: { ok: false, error: 'Sessão ausente.' } })));
  await page.route('**/api/finance/invites/accept', (route) => { accepts += 1; expect(route.request().postDataJSON().token).toBe(token); return route.fulfill({ json: { ok: true } }); });
  await page.goto(`/provider/invite.html?token=${token}`);
  await expect(page.getByText('O convite é retomado nesta aba depois do login.')).toBeVisible();
  const login = page.getByRole('link', { name: 'Entrar', exact: true });
  const href = await login.getAttribute('href');
  expect(href).not.toContain(token);
  expect(page.url()).not.toContain(token);
  // Login concluído na mesma aba: o portal volta sem token no endereço.
  signedIn = true;
  await page.goto('/provider/invite.html');
  await expect(page.locator('#invite-state')).toContainText('Retomamos o convite que você abriu antes de entrar');
  await expect(page.getByLabel('Token do convite')).toHaveValue(token);
  await page.getByRole('button', { name: 'Aceitar convite' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Aceitar convite' }).click();
  await expect(page).toHaveURL(/\/provider\/rfqs\.html$/);
  expect(accepts).toBe(1);
  // Usado o convite, a aba não o guarda mais.
  expect(await page.evaluate(() => sessionStorage.getItem('arandu.pending-invite'))).toBeNull();
});

test('convite: erro de formato some ao corrigir; sessão expirada guarda o convite e oferece entrar de novo', async ({ page }) => {
  const token = '9'.repeat(64);
  await mockProvider(page);
  await page.route('**/api/finance/invites/accept', (route) => route.fulfill({ status: 401, json: { ok: false, error: 'Sessão expirada.' } }));
  await page.goto('/provider/invite.html');
  const input = page.getByLabel('Token do convite');
  await input.fill('curto');
  await page.getByRole('button', { name: 'Aceitar convite' }).click();
  await expect(page.getByText('O token tem 64 caracteres (0-9, a-f).')).toBeVisible();
  await input.fill(token);
  await expect(page.getByText('O token tem 64 caracteres (0-9, a-f).')).toBeHidden();
  await expect(input).not.toHaveAttribute('aria-invalid', 'true');
  await page.getByRole('button', { name: 'Aceitar convite' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Aceitar convite' }).click();
  await expect(page.locator('#invite-state')).toContainText('Sua sessão expirou. Nada foi registrado');
  await expect(page.getByRole('link', { name: 'Entrar de novo e retomar este convite' })).toHaveAttribute('href', '/login.html?next=%2Fprovider%2Finvite.html');
  expect(await page.evaluate(() => sessionStorage.getItem('arandu.pending-invite'))).toBe(token);
});

test('convite definitivamente inválido não fica guardado para a próxima visita', async ({ page }) => {
  await mockProvider(page);
  await page.addInitScript((value) => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); sessionStorage.setItem('arandu.pending-invite', value); } }, '8'.repeat(64));
  await page.route('**/api/finance/invites/accept', (route) => route.fulfill({ status: 409, json: { ok: false, error: 'Este convite não é válido para esta conta.', code: 'invite_invalid' } }));
  await page.goto('/provider/invite.html');
  await expect(page.getByLabel('Token do convite')).toHaveValue('8'.repeat(64));
  await page.getByRole('button', { name: 'Aceitar convite' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Aceitar convite' }).click();
  await expect(page.locator('#invite-state')).toContainText('Peça um novo link à empresa');
  expect(await page.evaluate(() => sessionStorage.getItem('arandu.pending-invite'))).toBeNull();
});

test('resumo do portal só se diz truncado quando veio cheio (limite declarado pelo servidor)', async ({ page }) => {
  const sent = { ...ASSIGNMENT, version: 1, submitted_rfq_revision: 1, terms: { valid_until: '2099-01-01' } };
  let rows = [sent];
  await mockProvider(page);
  await page.route('**/api/finance/assignments*', (route) => route.fulfill({ json: { ok: true, rows, coverage: { complete: false, limit: 200, continuation: 'assignments?paged=1' } } }));
  await page.goto('/provider/index.html');
  await expect(page.locator('#next-hero-title')).toHaveText('Nada pendente agora');
  await expect(page.getByText('Resumo de até 200 oportunidades.')).toHaveCount(0);
  rows = Array.from({ length: 200 }, (_, index) => ({ ...sent, proposal_id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, rfq_id: `00000000-0000-4000-9000-${String(index).padStart(12, '0')}` }));
  await page.reload();
  await expect(page.getByText('Resumo de até 200 oportunidades.')).toBeVisible();
  await expect(page.locator('#next-hero-title')).toHaveText('Nenhuma pendência nesta seleção');
});

// Arandu 11.3 — prazo informado já encerrado não passa à frente do que ainda
// está no prazo, nem aparece como "urgente". API SIMULADA.
test('11.3 portal: oportunidade com prazo já passado vai depois da que está no prazo e diz isso', async ({ page }) => {
  await mockProvider(page);
  const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
  const late = { ...ASSIGNMENT, title: 'Antecipação vencida', response_deadline: day(-3) };
  const live = { ...ASSIGNMENT, proposal_id: '00000000-0000-4000-8000-0000000000d2', rfq_id: '00000000-0000-4000-8000-0000000000b2', title: 'Fiança no prazo', response_deadline: day(4) };
  await page.route('**/api/finance/assignments**', (route) => route.fulfill({ json: { ok: true, rows: [late, live] } }));
  await page.goto('/provider/index.html');
  await expect(page.locator('#next-hero-title')).toHaveText('Responda: Fiança no prazo');
  const lateRow = page.locator('.opportunity', { hasText: 'Antecipação vencida' });
  await expect(lateRow).toContainText('Prazo informado passou');
  await expect(lateRow.locator('.opportunity-deadline')).not.toHaveClass(/urgent/);
});

// Prévia minimizada do convite (POST invites/preview, Arandu 12): só o que o
// e-mail já revelou; convite encerrado trava aceite e recusa; sem a migration
// (available:false) a tela segue como antes. Simulado: não prova o banco.
test('prévia do convite: empresa, produto e prazos antes de aceitar ou recusar', async ({ page }) => {
  await mockProvider(page);
  const asked = [];
  await page.route('**/api/finance/invites/preview', (route) => { asked.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true, available: true, preview: { buyer: 'Comercial Andes S.A.', product: 'acquiring', response_deadline: '2099-01-10', expires_at: '2099-01-20T00:00:00Z', state: 'open' } } }); });
  await page.goto(`/provider/invite.html#token=${'e'.repeat(64)}`);
  const preview = page.locator('#invite-preview');
  await expect(preview).toBeVisible();
  await expect(preview).toContainText('Comercial Andes S.A.');
  await expect(preview).toContainText('Aguardando sua resposta');
  await expect(preview).toContainText('Os detalhes da demanda ficam visíveis depois do aceite');
  expect(asked[0]).toEqual({ token: 'e'.repeat(64), provider_organization_id: PROVIDER });
  await expect(page.getByRole('button', { name: 'Aceitar convite' })).toBeEnabled();
});

test('prévia do convite expirado trava aceite e recusa; prévia indisponível não muda a tela', async ({ page }) => {
  await mockProvider(page);
  let mode = 'expired';
  await page.route('**/api/finance/invites/preview', (route) => route.fulfill({ json: mode === 'expired'
    ? { ok: true, available: true, preview: { buyer: 'Comercial Andes S.A.', product: 'acquiring', response_deadline: null, expires_at: '2020-01-01T00:00:00Z', state: 'expired' } }
    : { ok: true, available: false } }));
  await page.goto(`/provider/invite.html#token=${'f'.repeat(64)}`);
  await expect(page.locator('#invite-preview')).toContainText('Expirado');
  await expect(page.locator('#invite-state')).toContainText('Peça um novo link à empresa');
  await expect(page.getByRole('button', { name: 'Aceitar convite' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Recusar convite' })).toBeDisabled();
  mode = 'unavailable';
  await page.reload();
  await expect(page.getByRole('button', { name: 'Aceitar convite' })).toBeEnabled();
  await expect(page.locator('#invite-preview')).toBeHidden();
});

test('processo encerrado: o portal diz que não sabe o resultado; cancelada é dita; escolhida na rodada, a decisão aparece', async ({ page }) => {
  const terms = { offered_amount: 1000000, interest_rate_month: 1.25, term_months: 24 };
  const closed = { ...ASSIGNMENT, rfq_status: 'contracted', version: 2, submitted_rfq_revision: 1, terms };
  await mockProvider(page, { assignment: closed });
  let round = null;
  await page.route('**/api/finance/negotiation?**', (route) => route.fulfill({ json: { ok: true, rounds: round ? [round] : [] } }));
  await page.goto(`/provider/proposal.html?proposal=${PROPOSAL}`);
  const status = page.locator('.proposal-status');
  await expect(status).toContainText('O portal não mostra se ela foi escolhida: para saber, pergunte à empresa na conversa desta página.');
  round = { visible: true, id: 'r1', rfq_id: ASSIGNMENT.rfq_id, provider_id: PROVIDER, number: 1, state: 'decided', deadline: '2026-12-10T12:00:00Z', version: 5, rfq_revision: 1, your_offers: [{ provider_id: PROVIDER, version: 1, kind: 'offer', terms }], your_counters: [], your_decision: { provider_id: PROVIDER, offer_version: 1, via: 'corporate', at: '2026-12-11T12:00:00Z' }, history: [] };
  await page.reload();
  await expect(status).toContainText('A empresa decidiu pela sua oferta (v1 da rodada 1).');
  await expect(status).not.toContainText('O portal não mostra');
  // Não escolhida: o servidor manda a decisão nula, e a tela não deduz o resultado.
  round = { ...round, your_decision: null };
  await page.reload();
  await expect(page.locator('.negotiation-institution')).toContainText('Rodada 1');
  await expect(status).toContainText('O portal não mostra se ela foi escolhida');
});

test('solicitação cancelada pela empresa aparece como cancelada na lista e na proposta', async ({ page }) => {
  await mockProvider(page, { assignment: { ...ASSIGNMENT, rfq_status: 'cancelled', version: 1, submitted_rfq_revision: 1, terms: { offered_amount: 1000000 } } });
  await page.goto(`/provider/proposal.html?proposal=${PROPOSAL}`);
  await expect(page.locator('.proposal-status')).toContainText('A empresa cancelou esta solicitação.');
  await expect(page.locator('#main')).toContainText('Cancelada pela empresa');
});
