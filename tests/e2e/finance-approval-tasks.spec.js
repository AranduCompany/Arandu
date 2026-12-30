// Quem aprova ou registra a decisão vê as tarefas abertas e a validade da proposta antes de confirmar (ARA-51, ARA-43).
// Registros SINTÉTICOS. A tela avisa e não trava: seguir com pendência é escolha de quem decide.
import { test, expect } from '@playwright/test';
import { buildComparison } from '../../lib/finance/comparison.mjs';

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [ORG, RFQ, ATLAS, CEDRO] = [1, 20, 10, 11].map(id);
const RAW = /[0-9a-f]{8}-[0-9a-f]{4}|undefined|null|NaN|\d{4}-\d{2}-\d{2}|_/;
const task = (n, title, due_on, more = {}) => ({ id: id(n), title, due_on, status: 'open', related_type: 'rfq', related_id: RFQ, assignee_id: null, ...more });
const TASKS = [task(50, 'Confirmar TAC da proposta antes da aprovação', '2026-12-26', { assignee_id: 'u2', assignee_name: 'Juliana Ramos' }), task(51, 'Revisar covenant com o jurídico', '2026-12-31'), task(52, 'Anexar a minuta', null)];
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function setup(page, { tasks = TASKS, more = false, approval = 'pending', turn = true, valid = null, status = 'comparing', external = null } = {}) {
  const state = { tasks, more, fail: false, reads: [], sent: [] };
  const rfq = { id: RFQ, title: 'Nova linha', product: 'credit', status, revision: 1, demand: { amount: 5000000, purpose: 'capital_de_giro', term_months: 24 }, owner_id: 'u2', created_at: '2026-12-01T10:00:00Z', invites: [],
    proposals: [[ATLAS, 'Atlas Bank'], [CEDRO, 'Cedro Crédito']].map(([provider_id, provider_name], i) => ({ id: id(60 + i), provider_id, provider_name, status: 'submitted', currency: 'BRL', version: 1, rfq_revision: 1, submitted_at: '2026-12-10T10:00:00Z', terms: { index: 'pre', offered_amount: 5000000, interest_rate_month: 1.4, term_months: 24, ...(valid && i === 0 ? { valid_until: valid } : {}) } })) };
  const request = { id: id(70), rfq_id: RFQ, proposal_id: id(60), proposal_version: 1, status: approval, stale: false, freshness: 'current', context_coverage: 'complete', viewer_can_act: turn && approval === 'pending', requested_at: '2026-12-21T10:00:00Z', requested_by: 'u2', rationale: 'Prazo e valor atendem.',
    steps: [{ id: id(72), position: 1, approver_id: 'u2', status: 'approved', acted_at: '2026-12-22T10:00:00Z', comment: 'De acordo. Falta só a revisão jurídica do covenant.' }, { id: id(71), position: 2, approver_id: 'u1', status: approval === 'pending' ? 'pending' : 'approved' }] };
  // Proposta que chegou por fora: o pedido guarda a transcrição, e a solicitação não a traz entre as do portal.
  if (external) Object.assign(request, { proposal_id: null, external_proposal_id: external.id, external_rfq_revision: 1, snapshot: { selected_source: { provider_id: external.provider_id, provider_name: external.provider_name, current_version: 1, rfq_revision: 1, terms: external.terms, currency: external.currency } },
    context_reference: { rfq_id: RFQ, source_id: external.id, source_kind: 'buyer_recorded_external', currency: external.currency, recorded: { proposal_version: 1, rfq_revision: 1 }, current: { proposal_version: 1, rfq_status: status, source_status: 'reviewed' } } });
  await page.clock.setFixedTime(new Date('2026-12-27T15:00:00Z'));
  await page.route('**/api/finance/**', async (route) => {
    const call = route.request(), url = new URL(call.url()), path = url.pathname.replace('/api/finance/', '');
    const json = (payload, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ ok: status < 400, ...payload }) });
    if (call.method() !== 'GET') { state.sent.push({ path, body: call.postDataJSON() }); return json({ status: 'approved' }); }
    if (path === 'organizations') return json({ rows: [{ id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }] });
    if (path === 'overview') return json({ organization: { id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }, profile: [], tasks: [], contracts: [], providers: [], rfqs: [rfq] });
    if (path === 'members') return json({ rows: [{ user_id: 'u1', role: 'admin', display_name: 'Helena Duarte' }, { user_id: 'u2', role: 'finance_manager', display_name: 'Juliana Ramos' }], viewer_id: 'u1' });
    if (path === 'rfqs') return json({ rows: [rfq], next: null });
    if (path === 'comparison') return json({ comparison: buildComparison(rfq.product, rfq.proposals, rfq.demand, { revision: 1 }) });
    if (path === 'approvals') return json({ viewer_id: 'u1', rows: [request] });
    if (path === 'external-proposals' && external) return state.externalFail ? json({ error: 'Fonte indisponível' }, 502) : json({ rows: [external], page: { has_more: false, next_after: null } });
    if (path === 'tasks') {
      state.reads.push(Object.fromEntries(url.searchParams));
      return state.fail ? json({ error: 'Fonte indisponível' }, 502) : json({ rows: state.tasks, page: { limit: 50, has_more: state.more, next_cursor: null } });
    }
    return json({ rows: [] });
  });
  return state;
}
const vote = (state) => state.sent.filter((entry) => entry.path === 'approvals/act');

test('aba Aprovações: tarefas abertas com responsável e prazo, repetidas na confirmação; aprovar continua possível', async ({ page }, info) => {
  const state = await setup(page);
  await page.goto(`/finance/rfq.html?id=${RFQ}#aprovacoes`);
  const block = page.locator('.approval-card').getByTestId('request-tasks');
  await expect(block).toContainText('3 tarefas abertas nesta solicitação, 1 com prazo vencido.');
  const rows = block.getByRole('listitem');
  await expect(rows).toHaveText([/Confirmar TAC da proposta antes da aprovação.*Juliana Ramos.*Venceu 26 de dez de 2026 · ontem/, /Revisar covenant com o jurídico.*Sem responsável.*em 4 dias/, /Anexar a minuta.*Sem prazo/]);
  await expect(rows.first().getByRole('link')).toHaveAttribute('href', `/finance/tasks.html#task-${id(50)}`);
  expect(state.reads[0]).toMatchObject({ rfq_id: RFQ, status: 'open' });
  expect(await block.innerText()).not.toMatch(RAW);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  if (process.env.SHOTS) await page.locator('.approval-card').screenshot({ path: `${process.env.SHOTS}/tarefas-aprovacao-${info.project.name}.png` });
  await page.locator('.approval-card').getByRole('button', { name: 'Aprovar', exact: true }).click();
  const dialog = page.getByRole('dialog'), note = dialog.getByTestId('open-tasks-note');
  await expect(note.getByRole('listitem')).toHaveText(['Confirmar TAC da proposta antes da aprovação (venceu ontem)', 'Revisar covenant com o jurídico', 'Anexar a minuta']);
  await expect(note).toContainText('Seguir não conclui nem cancela essas tarefas.');
  // Os botões ficam dentro da margem do diálogo.
  const [frame, ok] = [await dialog.boundingBox(), await dialog.getByRole('button', { name: 'Aprovar' }).boundingBox()];
  expect(frame.x + frame.width - ok.x - ok.width).toBeGreaterThan(8);
  await dialog.getByRole('button', { name: 'Cancelar' }).click();
  expect(vote(state)).toEqual([]);
  await page.locator('.approval-card').getByRole('button', { name: 'Aprovar', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Aprovar' }).click();
  await expect.poll(() => vote(state)).toEqual([{ path: 'approvals/act', body: expect.objectContaining({ request_id: id(70), action: 'approved' }) }]);
});

test('caixa de aprovações: a confirmação e o contexto mostram as tarefas; leitura que falha não vira "nenhuma"', async ({ page }) => {
  const state = await setup(page);
  state.fail = true;
  await page.goto('/finance/approvals.html');
  const row = page.locator(`#request-${id(70)}`);
  // A lista não lê tarefa nenhuma até alguém agir.
  await expect(row).toBeVisible(); expect(state.reads).toEqual([]);
  await row.getByRole('button', { name: 'Aprovar', exact: true }).click();
  await expect(page.getByTestId('open-tasks-note')).toHaveText('Não foi possível conferir as tarefas abertas desta solicitação agora.');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancelar' }).click();
  await row.getByRole('button', { name: 'Ver contexto' }).click();
  // A ressalva de quem já votou vem no começo do contexto, antes das condições da proposta.
  await expect(page.getByRole('dialog').locator('.approval-brief').getByTestId('step-remark')).toHaveText('Comentário de Juliana RamosDe acordo. Falta só a revisão jurídica do covenant.');
  const block = page.getByRole('dialog').getByTestId('request-tasks');
  await expect(block).toContainText('Não foi possível ler as tarefas desta solicitação');
  await expect(block).not.toContainText('Nenhuma tarefa aberta');
  state.fail = false; state.tasks = [];
  await block.getByRole('button', { name: 'Tentar novamente' }).click();
  await expect(block).toContainText('Nenhuma tarefa aberta nesta solicitação.');
});

test('muitas tarefas: as primeiras à vista, o resto a um clique, e a lista cortada diz que há mais', async ({ page }) => {
  await setup(page, { tasks: Array.from({ length: 50 }, (_, i) => task(100 + i, `Pendência ${i + 1}`, '2027-01-10')), more: true, turn: false });
  await page.goto(`/finance/rfq.html?id=${RFQ}#aprovacoes`);
  const block = page.locator('.approval-card').getByTestId('request-tasks');
  await expect(block).toContainText('Mais de 50 tarefas abertas nesta solicitação.');
  await expect(block.getByRole('link', { name: 'Pendência 5', exact: true })).toBeVisible();
  await expect(block.getByRole('link', { name: 'Pendência 6', exact: true })).toBeHidden();
  await block.getByText('Ver mais 45').click();
  await expect(block.getByRole('link', { name: 'Pendência 50', exact: true })).toBeVisible();
});

test('registrar a decisão: o que ficou aberto aparece no formulário e na confirmação', async ({ page }) => {
  const state = await setup(page, { approval: 'approved' });
  await page.goto(`/finance/rfq.html?id=${RFQ}#decisao`);
  const panel = page.getByRole('tabpanel', { name: 'Decisão' });
  await expect(panel.getByTestId('request-tasks')).toContainText('3 tarefas abertas nesta solicitação, 1 com prazo vencido.');
  await panel.getByRole('button', { name: 'Registrar decisão' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('open-tasks-note')).toContainText('Confirmar TAC da proposta antes da aprovação (venceu ontem)');
  await dialog.getByRole('button', { name: 'Cancelar' }).click();
  expect(state.sent.filter((entry) => entry.path === 'decisions')).toEqual([]);
});

const LATE = 'A validade da proposta venceu em 26 de dez de 2026.';
test('validade vencida: a aba, a confirmação e o próximo passo dizem, e aprovar continua possível', async ({ page }) => {
  const state = await setup(page, { valid: '2026-12-26' });
  await page.goto(`/finance/rfq.html?id=${RFQ}#aprovacoes`);
  const card = page.locator('.approval-card'), notice = card.getByTestId('validity-notice');
  await expect(notice).toContainText(`${LATE} Confirme com a instituição se as condições continuam valendo. Para receber uma nova versão pelo portal, a coleta precisa ser reaberta.`);
  await expect(page.getByLabel('Próximo passo')).toContainText(LATE);
  await expect(notice.getByRole('link', { name: 'Perguntar às instituições' })).toHaveAttribute('href', `/finance/rfq.html?id=${RFQ}&pedir=validade#atividade`);
  expect(await notice.innerText()).not.toMatch(RAW); expect(await overflow(page)).toBeLessThanOrEqual(0);
  await card.getByRole('button', { name: 'Aprovar', exact: true }).click();
  // Na confirmação vai o fato, sem atalho que tire a pessoa do voto.
  await expect(page.getByRole('dialog').getByTestId('validity-notice')).toContainText(LATE);
  await expect(page.getByRole('dialog').getByRole('link')).toHaveCount(0);
  await page.getByRole('dialog').getByRole('button', { name: 'Aprovar' }).click();
  await expect.poll(() => vote(state)).toHaveLength(1);
  // A pergunta chega pronta à conversa e não diz de quem é a proposta.
  await page.goto(`/finance/rfq.html?id=${RFQ}&pedir=validade#atividade`);
  const box = page.getByRole('tabpanel', { name: 'Atividade' }).getByRole('textbox').first();
  await expect(box).toHaveValue(/Se a validade da sua proposta já passou.*reabrirmos a coleta/); await expect(box).not.toHaveValue(/Atlas|Cedro/);
});

test('validade na caixa de aprovações, no Painel e nas Propostas; não informada não vira vencida', async ({ page }) => {
  await setup(page, { valid: '2026-12-26' });
  await page.goto('/finance/approvals.html');
  const row = page.locator(`#request-${id(70)}`);
  await expect(row.getByTestId('inbox-validity')).toContainText(LATE);
  await row.getByRole('button', { name: 'Ver contexto' }).click();
  await expect(page.getByRole('dialog').locator('.approval-brief')).toContainText('Venceu em 26 de dez de 2026, ontem');
  await page.goto('/finance/dashboard.html');
  await expect(page.getByText(/Etapa 2 de 2 · proposta: validade venceu em 26 de dez de 2026/).first()).toBeVisible();
  await page.goto(`/finance/rfq.html?id=${RFQ}#propostas`);
  await expect(page.locator(`#proposal-${id(60)}`)).toContainText('A validade venceu em 26 de dez de 2026');
  await expect(page.locator(`#proposal-${id(61)}`)).toContainText('Validade não informada');
});

test('validade no fim e sem validade: a primeira avisa a data, a segunda só diz que não foi informada', async ({ page }) => {
  await setup(page, { valid: '2026-12-29' });
  await page.goto(`/finance/rfq.html?id=${RFQ}#aprovacoes`);
  await expect(page.locator('.approval-card').getByTestId('validity-notice')).toHaveText('A proposta vale até 29 de dez de 2026.');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await setup(page);
  await page.goto('/finance/approvals.html');
  const row = page.locator(`#request-${id(70)}`);
  await row.getByRole('button', { name: 'Ver contexto' }).click();
  await expect(page.getByRole('dialog').locator('.approval-brief')).toContainText('Não informada pela instituição');
  await expect(page.getByTestId('validity-notice')).toHaveCount(0); await expect(row.getByTestId('inbox-validity')).toHaveCount(0);
});

test('registrar a decisão com a validade vencida: opção e confirmação dizem, sem bloquear', async ({ page }) => {
  await setup(page, { approval: 'approved', valid: '2026-12-26' });
  await page.goto(`/finance/rfq.html?id=${RFQ}#decisao`);
  const panel = page.getByRole('tabpanel', { name: 'Decisão' });
  await expect(panel.getByRole('radio', { name: /Atlas Bank/ }).locator('..')).toContainText('v1 · aprovada · validade venceu em 26 de dez de 2026');
  await panel.getByRole('button', { name: 'Registrar decisão' }).click();
  await expect(page.getByRole('dialog').getByTestId('validity-notice')).toContainText(LATE);
  await expect(page.getByRole('dialog').getByRole('button', { name: /Registrar/ })).toBeEnabled();
});

test('encerrar a coleta com proposta vencida: diz de quem é e que depois a instituição não envia outra versão', async ({ page }) => {
  await setup(page, { approval: 'cancelled', valid: '2026-12-26', status: 'collecting' });
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  await page.getByRole('button', { name: 'Encerrar coleta e avaliar' }).click();
  const late = page.getByRole('dialog').getByTestId('late-proposals');
  await expect(late).toContainText('Atlas Bank: venceu em 26 de dez de 2026.'); await expect(late).not.toContainText('Cedro');
  await expect(late.getByRole('link', { name: 'Perguntar antes de encerrar' })).toHaveAttribute('href', /pedir=validade/);
});

const HORIZONTE = { id: id(80), organization_id: ORG, rfq_id: RFQ, provider_id: id(12), provider_name: 'Banco Horizonte', product: 'credit', state: 'reviewed', current_version: 1, currency: 'BRL', rfq_revision: 1, rfq_revision_matches: true,
  terms: { offered_amount: 2000000, index: 'cdi', index_spread: 3.2, cet_year: 19.4, term_months: 24, grace_months: 3, amortization: 'sac', fees_amount: 18000, valid_until: '2027-04-30' }, channel: 'email', received_at: null, source_reference: 'E-mail do gerente',
  recorded_by: 'u2', recorded_at: '2026-12-20T12:00:00Z', reviewed_by: 'u2', reviewed_at: '2026-12-20T13:00:00Z', document_id: null, document_version: null, document_state: 'not_presented', document_available: false, origin: 'buyer_recorded_external', decision_allowed: true };

test('proposta recebida por e-mail: a caixa, o contexto e a confirmação dizem de quem é, quanto e a que taxa', async ({ page }, info) => {
  const state = await setup(page, { external: HORIZONTE });
  await page.goto('/finance/approvals.html');
  const row = page.locator(`#request-${id(70)}`);
  await expect(row).toContainText('Banco Horizonte — proposta selecionada (v1), recebida fora do portal');
  await expect(row.locator('.key-terms')).toContainText(/2\.000\.000/);
  await expect(row.locator('.key-terms')).toContainText('CDI + 3,2% a.a.');
  expect(await row.innerText()).not.toMatch(RAW);
  await page.getByRole('searchbox').fill('horizonte');
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'Ver contexto' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.locator('.approval-brief')).toContainText('Banco Horizonte · versão submetida v1');
  await expect(sheet.locator('.approval-brief')).toContainText('Proposta externa transcrita pela empresa');
  await expect(sheet).toContainText('Termos da proposta em aprovação');
  const matrix = sheet.locator('section', { has: page.getByRole('heading', { name: 'Comparação com as demais propostas' }) }).last();
  for (const name of ['Banco Horizonte', 'Atlas Bank', 'Cedro Crédito']) await expect(matrix).toContainText(name);
  await expect(matrix).toContainText('não se aplica');
  // O índice sem o spread não diz a taxa.
  await expect(matrix.locator('[data-condition="index_spread"]').filter({ visible: true })).toContainText('3,2%');
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  if (process.env.SHOTS) await sheet.screenshot({ path: `${process.env.SHOTS}/aprovar-externa-${info.project.name}.png` });
  await sheet.getByRole('button', { name: 'Aprovar', exact: true }).click();
  const confirm = page.getByRole('dialog', { name: 'Aprovar esta proposta?' });
  await expect(confirm.getByTestId('offer-line')).toHaveText(/^Banco Horizonte\. Valor ofertado: R\$\s2\.000\.000 · Taxa: CDI \+ 3,2% a\.a\. · Prazo: 24 meses$/);
  await confirm.getByRole('button', { name: 'Aprovar' }).click();
  await expect.poll(() => vote(state).length).toBe(1);
});

test('leitura das propostas de fora que falha é dita, e não vira "não há outras"', async ({ page }) => {
  const state = await setup(page, { external: HORIZONTE });
  state.externalFail = true;
  await page.goto('/finance/approvals.html');
  await page.locator(`#request-${id(70)}`).getByRole('button', { name: 'Ver contexto' }).click();
  await expect(page.getByRole('dialog')).toContainText('Não foi possível ler as propostas recebidas fora do portal. Podem existir outras além destas.');
});
