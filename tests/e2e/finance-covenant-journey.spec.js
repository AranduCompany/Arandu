import { test, expect } from '@playwright/test';
import { covenantBoard } from '../../lib/finance/covenant-board.mjs';
import { presentCovenantDetail, presentCovenantPage } from '../../lib/finance/covenant-presenter.mjs';
import { covenantComparison } from '../../lib/finance/covenants.mjs';
import { covenantRoom } from '../../lib/finance/covenant-room.mjs';

// Do prazo vencido ao tratamento do descumprimento, com o servidor simulado guardando o que foi gravado e refazendo os fatos
// do período com as mesmas regras do banco (docs/supabase-financial-covenants.sql).
const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [ORG, PERIOD, CLAUSE, CONTRACT, BANK, TASK] = [1, 2, 3, 4, 5, 6].map(uid);
const [ANA, BRUNO, CARLA] = [11, 12, 13].map(uid);
const MEMBERS = [{ user_id: ANA, role: 'analyst', display_name: 'Ana Analista' }, { user_id: BRUNO, role: 'finance_manager', display_name: 'Bruno Gestor' }, { user_id: CARLA, role: 'admin', display_name: 'Carla Diretora' }];
const NOW = '2026-12-24T15:00:00Z', TODAY = '2026-12-24';
const clause = { metric: 'Dívida líquida / EBITDA', operator: 'le', threshold: '2.5', unit: 'ratio', currency: null };

function server({ periodEnd = '2026-11-30' } = {}) {
  const state = { measurements: [], reviews: [], waivers: [], task: { id: TASK, title: 'Obrigação: Dívida líquida / EBITDA', assignee_id: null, status: 'open' }, writes: [] };
  const record = () => {
    const m = state.measurements.at(-1) ?? null, r = state.reviews.at(-1) ?? null;
    const reviewed = r && r.status !== 'under_review' && r.after >= state.measurements.length;
    return { id: PERIOD, obligation_id: CLAUSE, obligation_version: 1, organization_id: ORG, contract_id: CONTRACT, provider_id: BANK, legal_entity_id: null, owner_id: BRUNO, task_id: TASK, title: 'Dívida líquida / EBITDA', kind: 'financial_covenant', frequency: 'quarterly',
      source_clause: 'Cláusula 11.2: dívida líquida / EBITDA até 2,5x', source_reference: 'CCB 11.2', source_contract_version: 1, cancellation_reason: null, period_start: '2026-09-01', period_end: periodEnd, due_on: '2026-12-03',
      facts: { ...clause, status: reviewed ? r.status : m ? 'under_review' : 'awaiting_data', has_data: Boolean(m), measurement_id: m?.id ?? null, evidence_id: null, review_id: r?.id ?? null, waiver_id: null, waiver_until: null, grace_until: '2026-12-13',
        measured_value: m?.measured_value ?? null, factual_result: m ? covenantComparison(m.measured_value, clause.operator, clause.threshold) : null, observed_at: TODAY, formula: 'medido contra o limite' } };
  };
  return { state, record };
}

async function setup(page, who, db, team = MEMBERS) {
  const viewer = team.find((m) => m.user_id === who);
  await page.clock.setFixedTime(new Date(NOW));
  await page.route('**/api/finance/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace('/api/finance/', '');
    const reply = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ ok: status < 400, ...data }) });
    const p = db.record(), { state } = db;
    if (request.method() !== 'GET') {
      const body = request.postDataJSON();
      state.writes.push({ path, method: request.method(), body });
      if (path === 'covenants/room') return reply({ room: covenantRoom({ facts: p.facts, title: p.title, ebitda: body.ebitda, other: body.other }) });
      if (path === 'covenants/data') { state.measurements.push({ id: uid(100 + state.measurements.length), measured_value: String(body.measured_value), measured_on: body.measured_on, source_reference: body.source_reference, provenance: body.provenance, recorded_by: who }); return reply({ id: uid(100) }, 201); }
      if (path === 'covenants/review') {
        if (state.measurements.at(-1)?.recorded_by === who) return reply({ code: 'obligation_review_required', error: 'Quem registrou os dados não pode concluir.' }, 409);
        state.reviews.push({ id: uid(200 + state.reviews.length), status: body.status, reason: body.reason, reviewed_by: who, reviewed_at: NOW, after: state.measurements.length });
        return reply({ id: uid(200) }, 201);
      }
      if (path === 'tasks') { state.task.assignee_id = body.assignee_id; return reply({}); }
      return reply({}, 404);
    }
    if (path === 'organizations') return reply({ rows: [{ id: ORG, kind: 'BUYER', legal_name: 'Grupo Teste' }] });
    if (path === 'members') return reply({ rows: team, viewer_id: who });
    if (path === 'entities') return reply({ rows: [], scope: 'group', can_admin: viewer.role === 'admin' });
    if (path === 'overview') return reply({ organization: { id: ORG, kind: 'BUYER', legal_name: 'Grupo Teste' }, providers: [{ id: BANK, name: 'Banco Sintético' }], contracts: [{ id: CONTRACT, provider_id: BANK, provider_name: 'Banco Sintético', product: 'credit', title: 'Capital de giro', status: 'active' }], rfqs: [], tasks: state.overviewTasks ?? [] });
    if (path === 'tasks') return reply({ rows: url.searchParams.get('task_id') ? [{ ...state.task }] : [] });
    if (path === 'covenants') { const { forms, empty } = presentCovenantPage({ rows: [], contracts: [], members: [], next: null }); return reply(url.searchParams.get('format') === 'board' ? { ...covenantBoard({ rows: [p], waivers: state.waivers, recorders: new Map(state.measurements.map((m) => [m.id, m.recorded_by])), today: TODAY }), forms, empty } : { rows: [p] }); }
    if (path === 'covenants/detail') {
      const data = { measurements: state.measurements, evidence: [], reviews: state.reviews, waivers: state.waivers };
      return reply(url.searchParams.get('format') === 'records' ? { record: p, ...data } : presentCovenantDetail({ period: p, ...data }));
    }
    return reply({ rows: [] });
  });
}
const panel = (page) => page.locator('dialog.drawer-record');
const noOverflow = async (page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

test('do prazo vencido ao descumprimento: a analista mede em um clique, passa pela revisão de outra pessoa e o painel diz quanto falta', async ({ page }, info) => {
  const db = server();
  await setup(page, ANA, db);
  await page.goto('/finance/covenants.html');
  // O verbo da linha abre o formulário, já com a cláusula, o período e o limite.
  await page.getByRole('button', { name: 'Registrar medição: Dívida líquida / EBITDA' }).click();
  const form = page.getByRole('dialog').last();
  await expect(form).toContainText('Período de 01 de set de 2026 a 30 de nov de 2026. Cláusula 11.2');
  const value = form.getByLabel(/^Valor medido \(limite ≤ 2,5x\)/);
  await value.fill('2.3');
  await expect(form.getByRole('status')).toHaveText('Dentro do limite, com folga de 0,2x.');
  await value.fill('2.7');
  await expect(form.getByRole('status')).toHaveText('0,2x fora do limite. O registro guarda o número; a conclusão é da revisão.');
  await expect(form.getByLabel(/^Data de apuração/)).toHaveAttribute('min', '2026-11-30');
  await expect(form.getByLabel(/^Data de apuração/)).toHaveAttribute('max', TODAY);
  // A medição digitada não some calada: fechar pergunta, e aqui a pessoa descarta.
  await form.getByRole('button', { name: 'Fechar' }).click();
  await page.getByRole('dialog', { name: 'Descartar o que foi preenchido?' }).getByRole('button', { name: 'Descartar' }).click();

  // Quanto falta: a conta é do servidor, nada é gravado, e o índice pode virar a medição.
  const room = panel(page).getByTestId('record-room');
  await room.getByRole('button', { name: 'Calcular' }).click();
  await expect(room.getByRole('alert')).toHaveText('Informe um valor em reais, maior que zero: EBITDA e dívida líquida.');
  await room.getByLabel('EBITDA (R$)').fill('19.700.000');
  await room.getByLabel('Dívida líquida (R$)').fill('53.190.000,00');
  await room.getByRole('button', { name: 'Calcular' }).click();
  await expect(room).toContainText('Índice de 2,7x não atende a cláusula (≤ 2,5x).');
  await expect(room).toContainText(/Dívida líquida: R\$\s49\.250\.000,00 \(menos R\$\s3\.940\.000,00\)/);
  await expect(room).toContainText('Pagar dívida com o próprio caixa não reduz a dívida líquida.');
  expect(db.state.measurements).toHaveLength(0);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/covenant-falta-${info.project.name}.png` });
  await room.getByRole('button', { name: 'Usar como medição' }).click();
  await expect(value).toHaveValue('2,7');
  await expect(form.getByLabel(/^Origem e método/)).toHaveValue(/^EBITDA de R\$\s19\.700\.000,00 e dívida líquida de R\$\s53\.190\.000,00/);
  await form.getByLabel(/^Referência da evidência/).fill('Balancete de novembro');
  await form.getByRole('button', { name: 'Registrar', exact: true }).click();

  // Quem mediu não conclui: a tela diz, e não oferece a conclusão.
  const missing = panel(page).getByTestId('record-missing');
  await expect(missing).toContainText('Você registrou os dados. A revisão precisa ser de outra pessoa.');
  await expect(missing).toContainText('Quem administra a equipe define quem revisa.');
  await expect(panel(page).getByRole('button', { name: 'Revisar período' })).toHaveCount(0);
  await expect(panel(page).getByTestId('record-measure')).toContainText('O valor medido não atende o limite: 0,2x fora. A conclusão depende da revisão.');
  await noOverflow(page);
});

test('sem outra pessoa que revise: a administração é levada ao convite, e a gestão sabe a quem pedir', async ({ page }) => {
  const measured = () => { const db = server(); db.state.measurements.push({ id: uid(100), measured_value: '2.4', measured_on: TODAY, source_reference: 'Balancete', provenance: 'Controladoria', recorded_by: BRUNO }); return db; };
  const open = async (team) => {
    await setup(page, BRUNO, measured(), team);
    await page.goto('/finance/covenants.html');
    await page.getByRole('button', { name: 'Ver período: Dívida líquida / EBITDA' }).click();
    return panel(page).getByTestId('record-missing');
  };
  const bruno = MEMBERS.find((one) => one.user_id === BRUNO), analysts = MEMBERS.filter((one) => one.role === 'analyst');
  const alone = await open([{ ...bruno, role: 'admin' }, ...analysts]);
  await expect(alone).toContainText('É preciso outro administrador ou gestor financeiro.');
  await expect(alone.getByRole('link', { name: 'Convidar pessoa' })).toHaveAttribute('href', '/finance/settings.html?acao=convidar-pessoa#equipe');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  const manager = await open([{ ...bruno, role: 'finance_manager' }, ...analysts]);
  await expect(manager).toContainText('Peça a quem administra a equipe.');
  await expect(manager.getByRole('link', { name: 'Convidar pessoa' })).toHaveCount(0);
});

test('gestor que mediu passa a tarefa do período a quem pode revisar; a revisora conclui e o próximo passo é a exceção', async ({ page, context }) => {
  const db = server();
  db.state.measurements.push({ id: uid(100), measured_value: '2.7', measured_on: TODAY, source_reference: 'Balancete', provenance: 'Controladoria', recorded_by: BRUNO, recorded_at: '2026-12-24T12:00:00Z' });
  await setup(page, BRUNO, db);
  await page.goto('/finance/covenants.html');
  // Quem mediu não recebe um botão de revisar que o banco recusaria.
  await page.getByRole('button', { name: 'Ver período: Dívida líquida / EBITDA' }).click();
  const missing = panel(page).getByTestId('record-missing');
  await expect(missing).toContainText('Ninguém foi avisado da revisão.');
  // Só entra quem pode concluir: nem a analista, nem quem mediu.
  await expect(missing.getByLabel('Quem revisa').locator('option')).toHaveText([/^Carla Diretora/]);
  await missing.getByRole('button', { name: 'Pedir a revisão' }).click();
  await expect(missing).toContainText('A revisão está com Carla Diretora.');
  expect(db.state.writes.at(-1)).toMatchObject({ path: 'tasks', method: 'PATCH', body: { task_id: TASK, assignee_id: CARLA } });

  const other = await context.newPage();
  await setup(other, CARLA, db);
  await other.goto('/finance/covenants.html');
  await other.getByRole('button', { name: 'Revisar período: Dívida líquida / EBITDA' }).click();
  const form = other.getByRole('dialog').last();
  // O que ela conclui está no formulário: número, limite, fonte e quem registrou. Nenhuma conclusão vem escolhida.
  const seen = form.getByRole('region', { name: 'O que está registrado' });
  await expect(seen).toContainText('Dívida líquida / EBITDA · Cláusula 11.2');
  await expect(seen).toContainText(/Medido\s*2,7x\s*Limite da cláusula\s*≤ 2,5x/);
  await expect(seen).toContainText(/Fonte\s*Balancete\s*Como foi apurado\s*Controladoria\s*Registrado por\s*Bruno Gestor, em 24 de dez/);
  await expect(form.getByLabel('Conclusão')).toHaveValue('');
  if (process.env.SHOTS) await other.screenshot({ path: `${process.env.SHOTS}/covenant-revisao-${test.info().project.name}.png` });
  await form.getByLabel(/^Justificativa/).fill('Índice acima do limite da cláusula.');
  const before = db.state.writes.length;
  await form.getByRole('button', { name: 'Registrar', exact: true }).click();
  expect(await form.getByLabel('Conclusão').evaluate((node) => node.validity.valueMissing)).toBe(true);
  expect(db.state.writes).toHaveLength(before);
  await form.getByLabel('Conclusão').selectOption('non_compliant');
  await form.getByRole('button', { name: 'Registrar', exact: true }).click();
  await expect(panel(other).getByTestId('record-missing')).toContainText('A revisão concluiu que o limite não foi cumprido e não há exceção vigente.');
  await expect(panel(other).locator('.record-foot .btn-primary')).toHaveText('Solicitar exceção');
  // Quanto falta sai do próprio índice, sem pedir EBITDA nem dívida de novo.
  await expect(panel(other).getByTestId('record-measure')).toContainText('Para voltar ao limite mudando só um lado: EBITDA cerca de 8% maior ou dívida líquida cerca de 7,5% menor.');
  await noOverflow(other);

  // Exceção pedida por Carla: ela acompanha, e quem decide é outra pessoa. O prazo de medir já foi cumprido e não aparece como vencido.
  db.state.waivers.push({ id: uid(300), period_id: PERIOD, status: 'requested', requested_by: CARLA, valid_until: '2027-02-28', reason: 'Pedido ao banco', controls: 'Relatório mensal ao comitê', version: 1 });
  await other.goto('/finance/covenants.html');
  await expect(other.getByTestId('covenant-row')).not.toContainText('Vencido');
  await other.getByRole('button', { name: 'Ver período: Dívida líquida / EBITDA' }).click();
  await expect(panel(other).getByTestId('record-missing')).toContainText('Você pediu a exceção. A decisão precisa ser de outra pessoa.');
  await page.goto('/finance/covenants.html');
  await page.getByRole('button', { name: 'Decidir exceção: Dívida líquida / EBITDA' }).click();
  // Quem decide lê o pedido inteiro, e "Aprovar" não vem escolhido.
  const decision = page.getByRole('dialog').last(), asked = decision.getByRole('region', { name: 'O que está registrado' });
  await expect(asked).toContainText(/Medido\s*2,7x/);
  await expect(asked).toContainText(/Pedida por\s*Carla Diretora\s*Válida até\s*28 de fev de 2027\s*Justificativa\s*Pedido ao banco\s*Controles\s*Relatório mensal ao comitê/);
  await expect(decision.getByRole('combobox', { name: 'Decisão' })).toHaveValue('');
  await noOverflow(page);
});

test('Painel: a tarefa da cláusula medida chama quem revisa, e não quem mediu', async ({ page }) => {
  const task = (step) => ({ id: TASK, title: 'Obrigação: Dívida líquida / EBITDA', status: 'open', due_on: '2027-01-20', related_type: 'contract', related_id: CONTRACT, assignee_id: null, record_owner_id: BRUNO, source: { kind: 'covenant', id: PERIOD, ...step } });
  const attention = async (who, step) => {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    const db = server(); db.state.overviewTasks = [task(step)];
    await setup(page, who, db);
    await page.goto('/finance/dashboard.html');
    return page.getByRole('main');
  };
  const carla = await attention(CARLA, { step: 'review', by: BRUNO });
  await expect(carla).toContainText('Espera a sua revisão');
  const row = carla.locator('.action-row').filter({ hasText: 'Obrigação: Dívida líquida / EBITDA' });
  await expect(row.locator('.action-cta')).toContainText('Revisar a medição');
  await expect(row.getByRole('link', { name: 'Obrigação: Dívida líquida / EBITDA' })).toHaveAttribute('href', `/finance/covenants.html?id=${PERIOD}`);
  const bruno = await attention(BRUNO, { step: 'review', by: BRUNO });
  await expect(bruno).toContainText('Completar contrato: Banco Sintético');
  await expect(bruno).not.toContainText('Espera a sua revisão');
  await expect(bruno.locator('.action-row').filter({ hasText: 'Obrigação: Dívida líquida / EBITDA' })).toHaveCount(0);
  await expect(bruno).not.toContainText('Registrar a medição');
});

test('da cláusula ao cenário: a lista e o painel levam empresa e cláusula; o que foi digitado vai pela aba, nunca pelo endereço', async ({ page }) => {
  await setup(page, ANA, server());
  await page.goto('/finance/covenants.html');
  const address = `/finance/economic-impact.html?cenario=combined&clausula=${CLAUSE}`;
  await expect(page.getByRole('link', { name: 'Simular: Dívida líquida / EBITDA' })).toHaveAttribute('href', address);
  await page.getByTestId('covenant-row').getByRole('link', { name: 'Dívida líquida / EBITDA', exact: true }).click();
  const room = panel(page).getByTestId('record-room');
  await room.getByLabel('EBITDA (R$)').fill('19.700.000');
  await room.getByLabel('Dívida líquida (R$)').fill('53.190.000,00');
  const go = room.getByRole('link', { name: 'Testar em um cenário' });
  await expect(go).toHaveAttribute('href', address);
  // O painel não alarga por causa do caminho novo.
  expect(await room.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
  await go.evaluate((node) => node.addEventListener('click', (event) => event.preventDefault()));
  await go.click();
  expect(JSON.parse(await page.evaluate(() => sessionStorage.getItem('arandu-clausula')))).toEqual({ obligation: CLAUSE, values: { ebitda_brl: '19.700.000', denominator_brl: '53.190.000,00' } });
  await noOverflow(page);
});

test('período que ainda não terminou diz a partir de quando a medição entra, sem oferecer o formulário que o banco recusa', async ({ page }) => {
  await setup(page, BRUNO, server({ periodEnd: '2026-12-31' }));
  await page.goto(`/finance/covenants.html?id=${PERIOD}`);
  await expect(panel(page).getByTestId('record-missing')).toContainText('O período ainda não terminou. A medição entra a partir de 31 de dez de 2026.');
  await expect(panel(page).getByRole('button', { name: /Registrar medição/ })).toHaveCount(0);
});
