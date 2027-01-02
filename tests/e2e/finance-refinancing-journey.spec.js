import { test, expect } from '@playwright/test';
import { buildComparison } from '../../lib/finance/comparison.mjs';
import { PRODUCTS } from '../../lib/finance/products.mjs';
import { reconcileBalances } from '../../lib/finance/balance-reconciliation.mjs';

// Da operação que vence à comparação das propostas, sem perder de vista o que a empresa tem hoje. API simulada: guarda o que
// a tela envia e devolve a solicitação ligada ao contrato, como o servidor faz (lib/api/domains/finance-refinancing.mjs).
const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [ORG, ENTITY, OTHER, BANK, NEW_BANK, CONTRACT, FACILITY, RFQ, OFFER_A, OFFER_B] = Array.from({ length: 10 }, (_, i) => uid(i + 1));
const full = (terms) => ({ ...Object.fromEntries(PRODUCTS.credit.proposalFields.filter((f) => f.comparable).map((f) => [f.key, f.options ? f.options[0]?.[0] ?? f.options[0] : 1])), valid_until: '2027-02-28', ...terms });
const proposal = (id, provider, name, terms) => ({ id, provider_id: provider, provider_name: name, provider_kind: 'bank', status: 'submitted', version: 1, versions_count: 1, rfq_revision: 1, submitted_at: '2026-12-20T12:00:00Z', terms: full(terms) });
const linked = { id: RFQ, organization_id: ORG, legal_entity_id: ENTITY, title: 'Refinanciamento — empréstimo a prazo', product: 'credit', status: 'comparing', revision: 1, owner_id: 'u1', response_deadline: '2026-12-20', demand: { amount: 6200000, purpose: 'refinanciamento', term_months: 36 }, invites: [],
  proposals: [proposal(OFFER_A, BANK, 'Banco Atual', { offered_amount: 6200000 }), proposal(OFFER_B, NEW_BANK, 'Banco Novo', { offered_amount: 6000000 })] };
const contract = { id: CONTRACT, provider_id: BANK, provider_name: 'Banco Atual', product: 'credit', title: 'CCB capital de giro', status: 'active', legal_entity_id: ENTITY, starts_on: '2024-03-01', ends_on: '2027-03-01', current_version: 1 };
const facility = { id: FACILITY, provider_id: BANK, provider_name: 'Banco Atual', contract_id: CONTRACT, legal_entity_id: ENTITY, name: 'Capital de giro 2024', kind: 'term_loan', currency: 'BRL', indexer: 'cdi', spread_pct_year: 2.9, maturity_on: '2027-03-01', status: 'active', source: 'contract', verified_at: '2026-12-01T00:00:00Z', schedule_version: 1 };

async function setup(page, { contracts = [contract], facilities = [facility], processes = [], created = {}, rfqs = [], origin = true, portfolioStatus = 200, decisions = [], balances = [], schedules = [], profile = [] } = {}) {
  await page.clock.setFixedTime(new Date('2026-12-24T15:00:00Z'));
  const calls = [];
  await page.route('**/api/finance/**', async (route) => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname.replace('/api/finance/', '');
    const body = request.postData() ? JSON.parse(request.postData()) : null;
    calls.push({ path, method: request.method(), body });
    const json = (value, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ ok: status < 400, ...value }) });
    if (path === 'organizations') return json({ rows: [{ id: ORG, kind: 'BUYER', legal_name: 'Grupo Teste' }] });
    if (path === 'members') return json({ rows: [{ user_id: 'u1', role: 'admin', display_name: 'Ana Tesouraria' }], viewer_id: 'u1' });
    if (path === 'entities') return json({ rows: [{ id: ENTITY, legal_name: 'Alimentos Teste Ltda', kind: 'legal_entity', status: 'active' }, { id: OTHER, legal_name: 'Logística Teste Ltda', kind: 'legal_entity', status: 'active' }], scope: 'group', can_admin: true, base_currency: 'BRL' });
    if (path === 'overview') return json({ organization: { id: ORG, kind: 'BUYER', legal_name: 'Grupo Teste' }, providers: [{ id: BANK, name: 'Banco Atual', status: 'active' }, { id: NEW_BANK, name: 'Banco Novo', status: 'active' }], contracts, rfqs, tasks: [], profile });
    if (path === 'portfolio') return portfolioStatus === 200 ? json({ facilities, guarantees: [], balances: [{ facility_id: FACILITY, as_of: '2026-12-15', outstanding_amount: 6150000 }, ...balances],
      debt_schedule: { items: [{ facility_id: FACILITY, status: 'available', cashflows: [{ due_on: '2027-01-15', principal: 350000 }, { due_on: '2027-02-15', principal: 350000 }] }, ...schedules] },
      views: { currencies: [], guarantees: [], refinancing_windows: [], review_due: [], definitions: {} } }) : json({ error: 'falha' }, portfolioStatus);
    // Como o servidor: o rascunho guarda só produto, título, prazo e condições.
    if (path === 'rfq-editor' && request.method() === 'PATCH') { calls.draft = { revision: (calls.draft?.revision ?? 0) + 1, updated_at: '2026-12-24T15:00:00Z', payload: { product: body.product, title: body.title, response_deadline: body.response_deadline, demand: body.demand } }; return json({ revision: calls.draft.revision, updated_at: calls.draft.updated_at }); }
    if (path === 'rfq-editor' && request.method() === 'DELETE') { calls.draft = null; return json({}); }
    if (path === 'rfq-editor') return json({ draft: calls.draft ?? null, revision: calls.draft?.revision ?? 0 });
    if (path === 'contract-negotiations') return json({ contract, processes });
    if (path === 'rfqs' && request.method() === 'POST') return json({ id: RFQ, replayed: false, in_progress: false, warnings: [], ...created }, 201);
    if (path === 'events') return json({ rows: origin ? [{ id: uid(90), event_type: 'rfq_created_from_contract', metadata: { contract_id: CONTRACT } }] : [] });
    if (path === 'comparison') return json({ comparison: buildComparison('credit', linked.proposals, linked.demand, { revision: 1 }) });
    if (path === 'decisions') return json({ rows: decisions });
    if (path === 'approval-policy') return json({ required_for_decision: false });
    return json({ rows: [] });
  });
  return calls;
}
const noOverflow = async (page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
async function fill(page) {
  await page.getByRole('button', { name: 'Continuar' }).click();
  for (const field of await page.locator('fieldset.wizard-step:not([hidden]) :is(input,select):required').all()) if (!await field.inputValue()) await (await field.evaluate((node) => node.tagName) === 'SELECT' ? field.selectOption({ index: 1 }) : field.fill('24'));
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByRole('button', { name: 'Continuar' }).click();
}

test('refinanciar uma operação com contrato: a solicitação nasce ligada a ele, na empresa dele', async ({ page }) => {
  const calls = await setup(page);
  await page.goto(`/finance/new-rfq.html?refinance=${FACILITY}`);
  const note = page.locator(`[data-refinance-facility="${FACILITY}"]`);
  await expect(note).toContainText('A solicitação fica ligada ao contrato desta operação, que aparece ao lado das propostas na comparação.');
  await expect(note).toContainText('O valor é o último saldo registrado');
  const entity = page.locator('select[name=legal_entity_id]');
  await expect(entity).toHaveValue(ENTITY);
  await expect(entity).toBeDisabled();
  await fill(page);
  await page.getByRole('button', { name: 'Criar solicitação' }).click();
  await expect(page).toHaveURL(new RegExp(`rfq\\.html\\?id=${RFQ}`));
  const sent = calls.find((call) => call.path === 'rfqs' && call.method === 'POST').body;
  expect(sent).toMatchObject({ product: 'credit', origin_facility_id: FACILITY, legal_entity_id: ENTITY, demand: { amount: '6150000', purpose: 'refinanciamento' } });
});

// Perfil do grupo com o que só vale para ele, e uma empresa que não tem nada próprio.
const groupProfile = [['receita_anual', '182000000'], ['tempo_operacao_anos', '23'], ['garantias_disponiveis', 'Recebíveis do grupo']].map(([field_key, field_value]) => ({ field_key, field_value, legal_entity_id: null, source: 'declarado_pela_empresa', updated_at: '2026-12-01T12:00:00Z' }));

test('refinanciamento de uma empresa: o perfil do grupo não vira o dela, e a tela diz que a instituição não vê quem toma o crédito', async ({ page }) => {
  const calls = await setup(page, { profile: groupProfile });
  await page.goto(`/finance/new-rfq.html?refinance=${FACILITY}`);
  const note = page.getByTestId('borrower-note'), field = (name) => page.locator(`#rfq-form [name=${name}]`);
  await expect(note).toContainText('As instituições leem Grupo Teste como solicitante. Alimentos Teste Ltda, a empresa desta solicitação, não é citada para elas.');
  for (const name of ['annual_revenue', 'operating_years', 'collateral']) await expect(field(name)).toHaveValue('');
  await expect(field('amount')).toHaveValue('6150000');
  await noOverflow(page);
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(page.getByTestId('group-only')).toContainText('O perfil de Alimentos Teste Ltda não tem: Faturamento anual (R$), Tempo de operação (anos), Garantias disponíveis. O grupo tem, mas esses dados não passam de uma empresa para outra');
  await expect(page.getByRole('link', { name: 'Abrir o perfil desta empresa' })).toHaveAttribute('href', `/finance/passport.html?legal_entity_id=${ENTITY}`);
  await page.getByRole('button', { name: 'Voltar' }).click();
  await fill(page);
  // A revisão repete o aviso, mostra a empresa e conta os obrigatórios como o resumo ao lado.
  await expect(page.getByTestId('borrower-review')).toContainText('Se ela precisa ser identificada, cite-a no contexto.');
  await expect(page.locator('#rfq-review')).toContainText('Alimentos Teste Ltda');
  await expect(page.locator('#rfq-readiness')).toContainText('Obrigatórios preenchidos: 4 de 4.');
  const block = await page.locator('#rfq-readiness').boundingBox(), text = await page.locator('#rfq-readiness ul').boundingBox();
  expect(text.width).toBeGreaterThan(block.width * 0.7);
  await page.getByRole('button', { name: 'Editar Produto' }).click();
  await page.getByRole('button', { name: 'Citar no contexto' }).click();
  await expect(note).toBeHidden();
  await expect(field('description')).toHaveValue(/Empresa que contrata: Alimentos Teste Ltda\.$/);
  await fill(page);
  await expect(page.getByTestId('borrower-review')).toHaveCount(0);
  await page.getByRole('button', { name: 'Criar solicitação' }).click();
  await expect.poll(() => calls.find((call) => call.path === 'rfqs' && call.method === 'POST')?.body.description).toMatch(/Empresa que contrata: Alimentos Teste Ltda\.$/);
  expect(calls.find((call) => call.path === 'rfqs' && call.method === 'POST').body.demand.annual_revenue).toBeUndefined();
});

test('rascunho retomado: contexto, empresa e operação voltam na mesma aba; fora dela, a tela diz o que não voltou', async ({ page, context }) => {
  const calls = await setup(page, { profile: groupProfile });
  await page.goto(`/finance/new-rfq.html?refinance=${FACILITY}`);
  await page.locator('#rfq-form [name=description]').fill('Carência até junho ajuda o giro.');
  await expect.poll(() => calls.draft?.revision).toBe(1);
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('arandu-solicitacao'))).toContain('"revision":1');
  await page.reload();
  await expect(page.getByText('Recuperamos o rascunho que você deixou')).toBeVisible();
  await expect(page.locator('#rfq-form [name=description]')).toHaveValue('Carência até junho ajuda o giro.');
  await expect(page.getByText('quando a aba é fechada')).toHaveCount(0);

  // Pelo menu, sem a operação: o rascunho volta e diz de onde veio.
  await page.goto('/finance/new-rfq.html');
  await expect(page.locator('select[name=legal_entity_id]')).toHaveValue(ENTITY);
  await expect(page.locator('#rfq-form [name=description]')).toHaveValue('Carência até junho ajuda o giro.');
  await expect(page.getByRole('link', { name: 'Retomar pela operação' })).toHaveAttribute('href', `/finance/new-rfq.html?refinance=${FACILITY}`);

  // Em outra aba só existe o que o servidor guardou.
  const other = await context.newPage(), again = await setup(other, { profile: groupProfile });
  again.draft = calls.draft;
  await other.goto('/finance/new-rfq.html');
  await expect(other.getByText('Ele não guarda o contexto nem a empresa quando a aba é fechada: confira na primeira etapa.')).toBeVisible();
  await expect(other.locator('#rfq-form [name=description]')).toHaveValue('');
  await other.goto(`/finance/new-rfq.html?refinance=${FACILITY}`);
  await expect(other.getByText('Há um rascunho salvo, “Refinanciamento — empréstimo a prazo”')).toContainText('O que você preencher aqui fica no lugar dele.');
  await expect(other.locator('#rfq-form [name=amount]')).toHaveValue('6150000');
});

test('contrato já em renegociação: a tela leva à solicitação em curso e, se outra pessoa abriu no meio, nada é sobrescrito', async ({ page }) => {
  await setup(page, { contracts: [{ ...contract, status: 'renewing' }], processes: [{ rfq: { id: RFQ, title: 'Renovação: CCB capital de giro', status: 'collecting', revision: 2 } }], created: { in_progress: true } });
  await page.goto(`/finance/new-rfq.html?refinance=${FACILITY}`);
  await expect(page.getByText('O contrato desta operação já tem uma solicitação em andamento: Renovação: CCB capital de giro.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Abrir a solicitação' })).toHaveAttribute('href', `/finance/rfq.html?id=${RFQ}`);
  await fill(page);
  await page.getByRole('button', { name: 'Criar solicitação' }).click();
  await expect(page.getByText('O contrato desta operação já tem uma solicitação em andamento, e ela não foi alterada.')).toBeVisible();
  await expect(page).toHaveURL(/new-rfq/);
});

test('operação sem contrato: a solicitação segue, e a tela diz que ela não guarda a ligação', async ({ page }) => {
  const calls = await setup(page, { facilities: [{ ...facility, contract_id: null }], origin: false });
  await page.goto(`/finance/new-rfq.html?refinance=${FACILITY}`);
  await expect(page.locator('[data-refinance-facility]')).toContainText('Sem contrato de crédito vigente registrado, a solicitação não guarda a ligação com a operação.');
  await expect(page.locator('select[name=legal_entity_id]')).toBeEnabled();
  await fill(page);
  await page.getByRole('button', { name: 'Criar solicitação' }).click();
  await expect.poll(() => calls.some((call) => call.path === 'rfqs' && call.method === 'POST')).toBe(true);
  expect(calls.find((call) => call.path === 'rfqs' && call.method === 'POST').body.origin_facility_id).toBeUndefined();
});

test('comparação do refinanciamento: a operação em vigor fica acima da matriz e leva ao caixa já com ela para quitar', async ({ page }, info) => {
  await setup(page, { rfqs: [linked] });
  await page.goto(`/finance/rfq.html?id=${RFQ}#comparacao`);
  const now = page.locator('.current-operation');
  await expect(now).toContainText('Capital de giro 2024 · Banco Atual');
  await expect(now).toContainText(/R\$\s6\.150\.000,00\s*em 15 de dez de 2026/);
  await expect(now).toContainText(/CDI\s\+\s2,9%/);
  await expect(now).toContainText(/R\$\s350\.000,00\s*de principal em 15 de jan de 2027/);
  await expect(now).toContainText('Não entra na matriz nem nos pesos.');
  await expect(now.getByRole('link', { name: 'Ver o caixa quitando esta operação' })).toHaveAttribute('href', `/finance/economic-impact.html?entidade=${ENTITY}&propostas=${encodeURIComponent(`${OFFER_A},${OFFER_B}`)}&quita=${FACILITY}`);
  const matrix = page.locator('.comparison-slot');
  await expect(matrix.getByText('Banco Novo').first()).toBeVisible();
  expect((await now.boundingBox()).y).toBeLessThan((await matrix.boundingBox()).y);
  await expect(now).not.toContainText(/melhor|vantaj|economia|recomend/i);
  await noOverflow(page);
  if (process.env.SHOTS) await now.screenshot({ path: `${process.env.SHOTS}/refi-atual-${info.project.name}.png` });
});

test('prazo de resposta contra o vencimento: o assistente avisa ao escolher a data, e a solicitação leva a corrigir', async ({ page }, info) => {
  await setup(page, { rfqs: [{ ...linked, status: 'collecting', response_deadline: '2027-03-10', proposals: [], invites: [
    { id: uid(40), provider_id: NEW_BANK, provider_name: 'Banco Novo', status: 'invited', expires_at: '2027-01-14T12:00:00Z' }] }] });
  // Ao criar: a data muda o aviso na hora, sem impedir a escolha.
  await page.goto(`/finance/new-rfq.html?refinance=${FACILITY}`);
  await page.getByRole('button', { name: 'Continuar' }).click();
  for (const input of await page.locator('fieldset.wizard-step:not([hidden]) :is(input,select):required').all()) if (!await input.inputValue()) await (await input.evaluate((node) => node.tagName) === 'SELECT' ? input.selectOption({ index: 1 }) : input.fill('24'));
  await page.getByRole('button', { name: 'Continuar' }).click();
  const deadline = page.getByLabel('Prazo de resposta das instituições'), hint = page.locator('.refinancing-note');
  await expect(hint).toHaveText('Capital de giro 2024 vence em 01 de mar de 2027, em 67 dias. Comparar, aprovar e contratar também precisam caber até lá.');
  await deadline.fill('2027-03-10');
  await expect(hint).toContainText('O prazo de resposta, 10 de mar de 2027, é 9 dias depois do vencimento.');
  await deadline.fill('2027-01-20');
  await expect(hint).toContainText('Respostas até 20 de jan de 2027, 40 dias antes do vencimento.');
  await noOverflow(page);
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(page.locator('.review-block', { hasText: 'Condições' })).toContainText('Vencimento da dívida atual');

  // Já em coleta: o aviso está no topo, e o botão abre o formulário no campo certo.
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  const warn = page.getByRole('region', { name: 'Prazo do refinanciamento' });
  await expect(warn).toContainText('Capital de giro 2024 vence em 01 de mar de 2027, em 67 dias.');
  await expect(warn).toContainText('O prazo de resposta, 10 de mar de 2027, é 9 dias depois do vencimento.');
  await expect(warn.getByRole('link', { name: 'Ver o caixa até o vencimento' })).toHaveAttribute('href', `/finance/economic-impact.html?entidade=${ENTITY}&cenario=liquidity`);
  await expect(page.locator('#convites .invite-row')).toContainText('Aguardando aceite até 14 de jan de 2027, antes do prazo de resposta. Sem o aceite até lá, o convite fecha');
  await noOverflow(page);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/refi-prazo-${info.project.name}.png`, fullPage: true });
  await warn.getByRole('button', { name: 'Rever prazo de resposta' }).click();
  const form = page.getByRole('dialog', { name: 'Editar solicitação' });
  await expect(form.getByLabel('Prazo de resposta')).toBeFocused();
  await expect(form.locator('.refinancing-note')).toContainText('é 9 dias depois do vencimento.');
  await form.getByLabel('Prazo de resposta').fill('2027-02-01');
  await expect(form.locator('.refinancing-note')).toContainText('Respostas até 01 de fev de 2027, 28 dias antes do vencimento.');
});

test('propostas em avaliação: a que só ficaria disponível depois do vencimento é dita, sem mudar a comparação', async ({ page }) => {
  const [slow, silent] = linked.proposals;
  await setup(page, { rfqs: [{ ...linked, proposals: [{ ...slow, terms: { ...slow.terms, contracting_days: 90 } }, { ...silent, terms: { ...silent.terms, contracting_days: null } }] }] });
  await page.goto(`/finance/rfq.html?id=${RFQ}#comparacao`);
  const warn = page.getByRole('region', { name: 'Prazo do refinanciamento' });
  await expect(warn).toContainText('Banco Atual estima 90 dias para contratar: escolhida hoje, a operação ficaria disponível em 24 de mar de 2027, depois do vencimento.');
  await expect(warn).toContainText('Banco Novo não informou o prazo para contratar.');
  await expect(warn).not.toContainText(/melhor|vantaj|recomend|prazo de resposta/i);
  await expect(warn.getByRole('button')).toHaveCount(0);
  await expect(page.locator('.comparison-slot').getByText('Banco Novo').first()).toBeVisible();
  await noOverflow(page);
});

test('operação em vigor ausente ou não lida é dita, sem esconder a comparação', async ({ page }) => {
  await setup(page, { rfqs: [linked], facilities: [] });
  await page.goto(`/finance/rfq.html?id=${RFQ}#comparacao`);
  await expect(page.locator('.current-operation')).toContainText('O contrato de origem não tem operação ativa na carteira.');
  await page.unrouteAll();
  await setup(page, { rfqs: [linked], portfolioStatus: 500 });
  await page.reload();
  await expect(page.getByText('Não foi possível ler a operação em vigor. A comparação das propostas segue abaixo.')).toBeVisible();
  await expect(page.locator('.comparison-slot').getByText('Banco Novo').first()).toBeVisible();
});

// Depois de contratar. Cada etapa do fechamento é um teste: a página é aberta de novo a cada estado dos registros.
const RESULT = uid(20), NEW_OP = uid(21);
const result = { id: RESULT, provider_id: NEW_BANK, provider_name: 'Banco Novo', product: 'credit', title: 'CCB Banco Novo', status: 'active', legal_entity_id: ENTITY, decision_id: uid(30), starts_on: '2026-12-22', ends_on: '2029-12-22', current_version: 1 };
const closing = { decisions: [{ id: uid(30), rfq_id: RFQ, proposal_id: OFFER_B, decided_by: 'u1', decided_at: '2026-12-21T12:00:00Z', rationale: 'Prazo maior', criteria: {}, snapshot: {}, contract: result }], rfqs: [{ ...linked, status: 'contracted' }], contracts: [{ ...contract, status: 'renewing' }, result] };
const nova = { ...facility, id: NEW_OP, name: 'CCB Banco Novo', contract_id: RESULT, principal_amount: 7000000, starts_on: '2026-12-22' };
const funded = { balances: [{ facility_id: NEW_OP, as_of: '2026-12-23', outstanding_amount: 6000000 }] };
function closingPage(page) {
  return {
    close: page.getByRole('region', { name: 'Fechar o refinanciamento' }), next: page.getByRole('region', { name: 'Próximo passo' }),
    state: async (options, before) => { await page.unrouteAll(); await setup(page, { ...closing, ...options }); await before?.(); await page.goto(`/finance/rfq.html?id=${RFQ}`); }
  };
}

test('contratado: o cartão diz o que falta para fechar, registra a operação nova a partir do contrato e encerra a anterior', async ({ page }, info) => {
  const { close, next } = closingPage(page);
  const calls = await setup(page, closing);
  await page.route('**/api/finance/contract-operations?**', (route) => route.fulfill({ json: { ok: true, operations: [], candidates: [], draft: { name: 'CCB Banco Novo', contract_id: RESULT, provider_id: NEW_BANK, legal_entity_id: ENTITY, currency: 'BRL', principal_amount: 6000000, indexer: 'pre', rate_pct_year: 16.0755, source: 'contract' },
    accepted: { status: 'available', version: 2, terms: [], draft_fields: ['principal_amount', 'indexer', 'rate_pct_year'], monthly_rate_pct: 1.25 } } }));
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  await expect(close).toContainText('O contrato novo ainda não virou operação da carteira.');
  await expect(close).toContainText('Operação anterior ainda ativa: Capital de giro 2024');
  // Contratado não é fechado: o próximo passo é o que falta na carteira.
  await expect(next).toContainText('Registre a operação nova na carteira');
  await noOverflow(page);
  if (process.env.SHOTS) await close.screenshot({ path: `${process.env.SHOTS}/refi-fechar-${info.project.name}.png` });
  await close.getByRole('button', { name: 'Registrar operação' }).click();
  const form = page.getByRole('dialog', { name: 'Registrar operação' });
  await expect(form.getByLabel('Principal contratado')).toHaveValue('6000000');
  await expect(form.getByLabel('Taxa (% a.a.)')).toHaveValue('16,0755');
  await expect(form).toContainText('Da proposta aceita, versão 2: principal, indexador e taxa. A taxa ao ano equivale a 1,25% ao mês, com juros compostos. Confira no contrato assinado.');
  await expect(form.getByLabel('Contrato', { exact: true })).toHaveValue(RESULT);
  await form.getByRole('button', { name: 'Fechar' }).click();
  await close.getByRole('button', { name: 'Encerrar operação: Capital de giro 2024' }).click();
  await expect(page.getByRole('dialog', { name: 'Encerrar Capital de giro 2024' })).toBeVisible();
  expect(calls.filter((call) => call.method === 'POST' && ['facilities', 'facility-balances'].includes(call.path))).toHaveLength(0);
});

test('contratado: os termos do contrato novo são pedidos até bastarem para o cenário do índice', async ({ page }, info) => {
  const { close, next, state } = closingPage(page);
  // Contrato novo sem termos: a dívida indexada não teria taxa contratual, e o formulário abre aqui mesmo.
  const bareTerms = { ...result, current_version: 0 };
  await state({ facilities: [facility, { ...nova, starts_on: '2027-01-14' }], decisions: [{ ...closing.decisions[0], contract: bareTerms }], contracts: [{ ...contract, status: 'renewing' }, bareTerms] });
  await page.route('**/api/finance/contract-detail?**', (route) => route.fulfill({ json: { ok: true, contract: { ...bareTerms, currency: 'BRL' }, effective: null, versions: [], amendments: [], milestones: [], children: [], documents: [], events: [], renewal_milestones: [] } }));
  await expect(next).toContainText('Registre os termos do contrato novo');
  await expect(next).toContainText('As condições da proposta aceita já vêm sugeridas');
  await close.getByRole('button', { name: 'Registrar termos' }).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Gravar versão 1' })).toBeVisible();
  // Termos gravados que não bastam para a conta do índice: o passo segue aberto, diz o que falta e abre a correção já preenchida.
  const accepted = { indexer: 'cdi', di_percentage: 112.5, spread_pct_year: 0, di_convention: 'di_252_effective_multiplicative', di_calendar: 'nenhum', amortization: 'price' };
  const detail = (terms) => page.route('**/api/finance/contract-detail?**', (route) => route.fulfill({ json: { ok: true, contract: { ...result, currency: 'BRL' }, effective: { version: 1, effective_from: '2026-12-22', recorded_at: '2026-12-22T12:00:00Z', source: 'manual', terms }, versions: [], amendments: [], milestones: [], children: [], documents: [], events: [], renewal_milestones: [] } }));
  await state({ ...funded, facilities: [facility, { ...nova, indexer: 'cdi' }] }, () => detail(accepted));
  await expect(close).toContainText('Nos termos do contrato novo falta, para os cenários de CDI: periodicidade do pagamento.');
  await expect(close).not.toContainText('Termos do contrato novo registrados.');
  if (process.env.SHOTS) await close.screenshot({ path: `${process.env.SHOTS}/refi-termos-${info.project.name}.png` });
  await close.getByRole('button', { name: 'Completar termos' }).click();
  const terms = page.getByRole('dialog'), needs = terms.getByRole('group', { name: 'O que falta para os cenários' });
  await expect(terms.getByRole('button', { name: 'Gravar nova versão' })).toBeVisible();
  await expect(terms.getByRole('textbox', { name: /^Cronograma de pagamento/ })).toBeFocused();
  await expect(terms.getByLabel(/^Percentual do DI/)).toHaveValue(/112[.,]5/);
  await terms.getByLabel(/^Percentual do DI/).focus();
  await expect(needs).toContainText('Falta para a dívida entrar nos cenários de CDI:');
  await expect(needs.getByRole('button')).toHaveCount(1);
  await needs.getByRole('button', { name: 'Cronograma de pagamento (resumo): ir para o campo' }).click();
  await expect(terms.getByRole('textbox', { name: /^Cronograma de pagamento/ })).toBeFocused();
  await terms.getByRole('textbox', { name: /^Cronograma de pagamento/ }).fill('Trimestral');
  await expect(needs).toContainText('O registro vale, mas os cenários de CDI ainda não leem o que está em "Cronograma de pagamento (resumo)".');
  await terms.getByRole('textbox', { name: /^Cronograma de pagamento/ }).fill('');
  await terms.getByRole('button', { name: 'Declarar pagamento mensal, sem carência, no fim do período' }).click();
  await expect(needs).toHaveText('Estes termos bastam para os cenários de CDI.');
  // Botão longo quebra a linha: no celular ele alargava o painel inteiro.
  expect(await terms.locator('.drawer-body').evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
  await noOverflow(page);
  // Com o cronograma declarado, o passo se fecha.
  await state({ ...funded, facilities: [facility, { ...nova, indexer: 'cdi' }] }, () => detail({ ...accepted, payment_schedule: 'Mensal; sem carência; pagamento: fim do período' }));
  await expect(close).toContainText('Termos do contrato novo registrados.');
  await expect(close.getByRole('button', { name: 'Completar termos' })).toHaveCount(0);
});

test('contratado: o saldo da operação nova é pedido quando o dinheiro entra, e conferido com o principal', async ({ page }) => {
  const { close, next, state } = closingPage(page);
  // Registrada antes de o dinheiro entrar: não há saldo a registrar ainda, e a dívida não está em dobro.
  await state({ facilities: [facility, { ...nova, starts_on: '2027-01-14' }] });
  await expect(next).toContainText('O contrato novo começa em 14 de jan de 2027');
  await expect(close.locator('[data-done="later"]')).toContainText('Registre quando o valor for liberado.');
  await expect(close).not.toContainText('a dívida aparece duas vezes');
  // Já começou e segue sem saldo: é o que falta.
  await state({ facilities: [facility, nova] });
  await expect(next).toContainText('Registre o saldo da operação nova');
  await expect(close).not.toContainText('a dívida aparece duas vezes');
  // O primeiro saldo é conferido com o principal contratado: a casa a mais é dita antes de entrar na dívida.
  await close.getByRole('button', { name: 'Registrar saldo: CCB Banco Novo' }).click();
  const balance = page.getByRole('dialog', { name: 'Saldo de CCB Banco Novo' });
  await expect(balance).toContainText('Nenhum saldo registrado ainda. Principal contratado: R$ 7.000.000,00, com início em 22 de dez de 2026.');
  await expect(balance.getByLabel(/^Uso do limite/)).toHaveCount(0);
  await balance.getByLabel(/^Saldo devedor/).fill('70.000.000,00');
  await balance.getByLabel(/^Saldo devedor/).blur();
  await expect(balance.getByTestId('balance-notes')).toContainText('dez vezes o principal contratado ou mais. Confira as casas.');
  await balance.getByLabel(/^Saldo devedor/).fill('7.000.000,00');
  await balance.getByLabel(/^Saldo devedor/).blur();
  await expect(balance.getByTestId('balance-notes')).toBeHidden();
});

test('contratado: a dívida aparece em dobro até a anterior ser encerrada, e depois falta o contrato antigo', async ({ page }) => {
  const { close, next, state } = closingPage(page);
  // Com a nova com saldo e a anterior ativa, a dívida está em dobro e a tela diz; encerrada, não resta passo.
  await state({ ...funded, facilities: [facility, nova], schedules: [{ facility_id: NEW_OP, status: 'incomplete', reasons: ['future_schedule_missing'] }] });
  await expect(close).toContainText('a dívida aparece duas vezes até a anterior ser encerrada');
  await expect(next).toContainText('Encerre a operação anterior');
  await expect(close.getByRole('button', { name: 'Registrar cronograma: CCB Banco Novo' })).toBeVisible();
  await state({ ...funded, facilities: [{ ...facility, status: 'matured' }, nova] });
  await expect(close.locator('[data-done="true"]')).toHaveCount(3);
  // A dívida já foi trocada; o contrato antigo segue pedindo renovação até ser encerrado.
  await expect(next).toContainText('Encerre o contrato anterior');
  await expect(close.locator('[data-done="false"]')).toContainText('Contrato anterior ainda vigente: CCB capital de giro');
  await expect(close.getByRole('button', { name: 'Encerrar contrato' })).toBeVisible();
});

test('contratado: o pagamento da quitação é pedido antes do contrato anterior, até o refinanciamento fechar', async ({ page }) => {
  const { close, next, state } = closingPage(page);
  // Encerrada sem o pagamento da quitação nos lançamentos: é o passo que vem antes do contrato. Leitura que falha não vira falta.
  const settlement = (payments) => page.route('**/api/finance/balance-reconciliation?**', (route) => (payments === undefined ? route.fulfill({ status: 503, json: { ok: false } }) : route.fulfill({ json: { ok: true, ...reconcileBalances({ today: '2026-12-24',
    facilities: [{ ...facility, status: 'matured' }], payments, repayments: [], balances: [['2026-12-15', '6150000.00'], ['2026-12-22', '0.00']].map(([as_of, outstanding_amount]) => ({ facility_id: FACILITY, as_of, outstanding_amount, recorded_at: `${as_of}T12:00:00Z` })) }) } })));
  await state({ ...funded, facilities: [{ ...facility, status: 'matured' }, nova] }, () => settlement([]));
  await expect(next).toContainText('Registre o pagamento da quitação');
  await close.getByRole('button', { name: 'Registrar pagamento da quitação de Capital de giro 2024' }).click();
  const payment = page.getByRole('dialog', { name: 'Registrar pagamento de Capital de giro 2024' });
  await expect(payment.getByLabel(/^Data do pagamento/)).toHaveValue('2026-12-22');
  await expect(payment.getByLabel('Principal')).toHaveValue('6150000,00');
  await settlement([{ id: uid(95), facility_id: FACILITY, entry_kind: 'payment', paid_on: '2026-12-22', principal_amount: '6150000.00', currency: 'BRL', verification_status: 'unverified' }]);
  await page.reload();
  await expect(close).toContainText('Pagamento da quitação de Capital de giro 2024 lançado.');
  await expect(next).toContainText('Encerre o contrato anterior');
  await settlement(undefined);
  await page.reload();
  await expect(close.locator('[data-done="unread"]')).toContainText('Não foi possível conferir agora se o pagamento da quitação de Capital de giro 2024 está lançado.');
  await expect(next).toContainText('Encerre o contrato anterior');
  await state({ ...funded, contracts: [{ ...contract, status: 'terminated' }, result], facilities: [{ ...facility, status: 'matured' }, nova] });
  await expect(close.locator('[data-done="true"]')).toHaveCount(4);
  await expect(close.locator('[data-done="false"]')).toHaveCount(0);
  await expect(next).toContainText('Refinanciamento fechado');
});

test('crédito novo, sem contrato de origem: depois do contrato, a tela leva a dívida para a carteira', async ({ page }) => {
  const RESULT = uid(20), NEW_OP = uid(21), result = { ...contract, id: RESULT, provider_id: NEW_BANK, provider_name: 'Banco Novo', title: 'CCB Banco Novo', decision_id: uid(30), starts_on: '2026-12-22', ends_on: '2029-12-22' };
  const base = { origin: false, rfqs: [{ ...linked, title: 'Capital de giro 2027', status: 'contracted' }], contracts: [result], decisions: [{ id: uid(30), rfq_id: RFQ, proposal_id: OFFER_B, decided_by: 'u1', decided_at: '2026-12-21T12:00:00Z', rationale: 'Prazo maior', criteria: {}, snapshot: {}, contract: result }] };
  await setup(page, base);
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  const after = page.getByRole('region', { name: 'Depois do contrato' }), next = page.getByRole('region', { name: 'Próximo passo' });
  await expect(after.getByRole('button', { name: 'Registrar operação' })).toBeVisible();
  await expect(after.getByRole('link', { name: 'Ver a dívida da empresa' })).toHaveCount(0);
  await expect(after).not.toContainText(/anterior|refinanciamento/i);
  await expect(next).toContainText('Sem ela, a dívida deste contrato não aparece na exposição, no caixa nem nos cenários.');
  await noOverflow(page);
  await page.unrouteAll();
  await setup(page, { ...base, facilities: [{ ...facility, id: NEW_OP, name: 'CCB Banco Novo', contract_id: RESULT }], balances: [{ facility_id: NEW_OP, as_of: '2026-12-23', outstanding_amount: 6000000 }] });
  await page.reload();
  await expect(next).toContainText('Dívida na carteira');
  await expect(after.locator('[data-done="false"]')).toHaveCount(0);
  // Com a dívida registrada, o efeito dela na empresa fica a um toque.
  await expect(after.getByRole('link', { name: 'Ver a dívida da empresa' })).toHaveAttribute('href', `/finance/twin.html?entidade=${ENTITY}`);
  await expect(after.getByRole('link', { name: 'Ver no plano de caixa' })).toHaveAttribute('href', `/finance/economic-impact.html?entidade=${ENTITY}&cenario=liquidity`);
});

test('encerrar a coleta: o que cada proposta deixou em branco é dito antes, com o pedido à instituição', async ({ page }) => {
  const [first, second] = linked.proposals, { interest_rate_month: _rate, amortization: _amortization, ...bare } = second.terms;
  const calls = await setup(page, { rfqs: [{ ...linked, status: 'collecting', response_deadline: '2027-01-20', proposals: [first, { ...second, terms: bare }] }] });
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  await page.getByRole('button', { name: 'Encerrar coleta e avaliar' }).click();
  const dialog = page.getByRole('dialog', { name: 'Encerrar a coleta?' });
  await expect(dialog).toContainText('Condições em branco, que ficam fora da comparação');
  await expect(dialog.locator('li')).toHaveCount(1);
  await expect(dialog.locator('li')).toContainText(/^Banco Novo: taxa/);
  await expect(dialog.getByRole('link', { name: 'Pedir antes de encerrar' })).toHaveAttribute('href', new RegExp(`rfq\\.html\\?.*${RFQ}`));
  await noOverflow(page);
  await dialog.getByRole('button', { name: 'Encerrar coleta' }).click();
  await expect.poll(() => calls.find((call) => call.path === 'transition')?.body).toMatchObject({ from: 'collecting', status: 'comparing' });
});

const renewal = { id: RFQ, organization_id: ORG, legal_entity_id: ENTITY, title: 'Renovação: CCB capital de giro', product: 'credit', status: 'draft', revision: 1, owner_id: 'u1', demand: {}, invites: [], proposals: [] };

test('rascunho de renovação: completar a demanda vem antes de convidar, e o saldo registrado entra só quando a pessoa pede', async ({ page }) => {
  const calls = await setup(page, { rfqs: [renewal] });
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  const next = page.locator('.next-step-bar');
  await expect(next).toContainText('Completar a demanda');
  await expect(next).toContainText('Falta informar valor desejado, finalidade e prazo desejado.');
  await next.getByRole('button', { name: 'Completar demanda' }).click();
  const form = page.locator('#revision-form'), offer = page.locator('.operation-fill');
  await expect(offer).toContainText(/Capital de giro 2024, tem saldo de R\$\s6\.150\.000,00 em 15 de dez de 2026/);
  await expect(form.locator('[name=amount]')).toHaveValue('');
  // A oferta não pode esticar o painel: no celular o botão desce para baixo do texto.
  const size = page.viewportSize();
  await page.setViewportSize({ width: 360, height: 780 });
  expect(await page.locator('.drawer-body').evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
  await page.setViewportSize(size);
  await offer.getByRole('button', { name: 'Usar os dados da operação' }).click();
  await expect(form.locator('[name=purpose]')).toHaveValue('refinanciamento');
  await expect(form.locator('[name=term_months]')).toBeFocused();
  await expect(form.locator('[name=term_months]')).toHaveValue('');
  await expect(form.locator('[name=title]')).not.toHaveValue(/CCB capital de giro/);
  await expect(page.getByText('Nada foi salvo ainda: revise e informe o prazo desejado.')).toBeVisible();
  expect(calls.some((call) => call.method !== 'GET' && call.path.startsWith('rfq') && call.body?.demand)).toBe(false);
});

test('rascunho de renovação: o que a pessoa já escreveu não é trocado pela operação', async ({ page }) => {
  await setup(page, { rfqs: [{ ...renewal, title: 'Giro 2027', demand: { purpose: 'capital_de_giro' } }] });
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  await page.getByRole('button', { name: 'Completar demanda' }).click();
  await page.getByRole('button', { name: 'Usar os dados da operação' }).click();
  const form = page.locator('#revision-form');
  await expect(form.locator('[name=amount]')).not.toHaveValue('');
  await expect(form.locator('[name=purpose]')).toHaveValue('capital_de_giro');
  await expect(form.locator('[name=title]')).toHaveValue('Giro 2027');
});

test('histórico da solicitação: quem fez cada passo, a instituição pelo nome, e a origem achada depois de muitas consultas', async ({ page }) => {
  const at = (minute) => `2026-12-20T12:${String(minute).padStart(2, '0')}:00.123456+00:00`, asked = [];
  const invites = [{ provider_id: NEW_BANK, provider_name: 'Banco Novo', status: 'accepted', accepted_at: at(5) }];
  await setup(page, { rfqs: [{ ...linked, invites }] });
  const event = (n, event_type, extra) => ({ id: uid(200 + n), entity_type: 'rfq', entity_id: RFQ, event_type, happened_at: at(n), metadata: {}, actor: 'member', actor_name: 'Ana Tesouraria', provider_id: null, ...extra });
  const origin = event(1, 'rfq_created_from_contract', { metadata: { contract_id: CONTRACT } });
  await page.route('**/api/finance/events?*', (route) => {
    const q = new URL(route.request().url()).searchParams;
    asked.push(Object.fromEntries(q));
    if (q.get('event_type')) return route.fulfill({ json: { ok: true, rows: [origin].filter((row) => row.event_type === q.get('event_type')), next: null } });
    if (q.get('offset')) return route.fulfill({ json: { ok: true, next: null, rows: [event(5, 'invite_accepted', { actor: 'outside', actor_name: null }), event(4, 'approval_stage_escalated', { actor: 'automatic', actor_name: null }), event(3, 'document_uploaded', { actor: 'outside', actor_name: null }), event(2, 'provider_invited', { provider_id: NEW_BANK }), origin] } });
    return route.fulfill({ json: { ok: true, next: 50, rows: [...Array.from({ length: 48 }, (_, n) => event(59 - n, 'comparison_viewed')), event(7, 'comment_added', { actor: 'unread', actor_name: null }), event(6, 'proposal_submitted', { entity_type: 'proposal', entity_id: OFFER_B, actor: 'outside', actor_name: null, provider_id: NEW_BANK, metadata: { version: 1 } })] } });
  });
  await page.goto(`/finance/rfq.html?id=${RFQ}#atividade`);
  await expect(page.locator('#negotiation-origin')).toContainText('Renegociação de contrato existente');
  const rows = page.locator('ol.activity > li');
  await expect(rows).toHaveText([/^Ana Tesouraria consultou a comparação · 48 vezes/, /^Autor não lido agora comentou/, /^Banco Novo enviou proposta · versão 1/]);
  await page.getByRole('button', { name: 'Mostrar anteriores' }).click();
  await expect(rows).toHaveCount(8);
  await expect(rows.nth(3)).toHaveText(/^Banco Novo aceitou o convite/);
  await expect(rows.nth(4)).toHaveText(/^Arandu, automaticamente levou a aprovação a outra pessoa/);
  await expect(rows.nth(5)).toHaveText(/^Pessoa fora da equipe atual anexou um documento/);
  await expect(rows.nth(6)).toHaveText(/^Ana Tesouraria convidou uma instituição · Banco Novo/);
  await expect(rows.nth(7)).toHaveText(/^Ana Tesouraria criou a solicitação a partir do contrato/);
  await expect(page.getByRole('button', { name: 'Mostrar anteriores' })).toHaveCount(0);
  expect(asked.some((q) => q.event_type === 'rfq_created_from_contract')).toBe(true);
  await noOverflow(page);
});
