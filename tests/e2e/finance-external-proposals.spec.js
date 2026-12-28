import { test, expect } from '@playwright/test';
import { EXTERNAL_PROPOSAL_NOTICE, externalComparisonProposal } from '../../lib/finance/external-proposals.mjs';
import { buildComparison } from '../../lib/finance/comparison.mjs';
// Propostas recebidas fora do portal (v3.7): a interface consome o contrato real
// de external-proposals e nunca oferece escolher/contratar a proposta externa.
const ORG = '00000000-0000-4000-8000-0000000000a1';
const RFQ = '00000000-0000-4000-8000-000000000702';
const P1 = '00000000-0000-4000-8000-000000000704';
const X1 = '00000000-0000-4000-8000-000000000801';
const rfq = { id: RFQ, organization_id: ORG, title: 'Capital de giro 2026', product: 'credit', status: 'comparing', revision: 1, demand: { amount: 500000, purpose: 'capital_de_giro', term_months: 24 }, proposals: [], invites: [] };
const record = (over = {}) => ({ id: X1, organization_id: ORG, rfq_id: RFQ, provider_id: P1, provider_name: 'Banco Exemplo', product: 'credit', state: 'pending_review', current_version: 1,
  terms: { offered_amount: 400000, interest_rate_month: 1.6 }, channel: 'email', received_at: null, source_reference: 'E-mail do gerente, ref. DEMO-01', currency: null,
  rfq_revision: 1, rfq_revision_matches: true, recorded_by: 'u1', recorded_at: '2026-10-20T12:00:00Z', document_id: null, document_version: null, document_state: 'not_presented', document_available: false,
  origin: 'buyer_recorded_external', decision_allowed: false, ...over });

async function setup(page, { role = 'admin', list = 'ok', rows = [record()], conflict = false, flow = false, uncertain = false, signed = false, status = rfq.status, request = {}, approvals = [] } = {}) {
  const calls = [];
  let decided=signed,linked=false,imported=null;
  const signedId='00000000-0000-4000-8000-000000000903';
  const decisionId='00000000-0000-4000-8000-000000000901',contractId='00000000-0000-4000-8000-000000000902';
  await page.route('**/api/finance/**', async (route) => {
    const req = route.request(); const u = new URL(req.url()); const path = u.pathname.replace('/api/finance/', '');
    calls.push({ path, method: req.method(), query: Object.fromEntries(u.searchParams), body: req.postData() ? JSON.parse(req.postData()) : null });
    const json = (v, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(v) });
    if(flow && path==='decisions') return json({ok:true,rows:decided?[{id:decisionId,rfq_id:RFQ,proposal_id:null,external_proposal_id:X1,external_proposal_version:1,external_rfq_revision:1,decided_by:'u1',decided_at:'2026-10-26T12:00:00Z',criteria:{weights:{}},selected_proposal:{provider_id:P1,provider_name:'Banco Exemplo · fonte externa',version:1,terms:rows[0].terms,currency:rows[0].currency,provenance:rows[0]},contract:linked?{id:contractId,starts_on:'2026-01-01',ends_on:'2028-01-01',renewal_notice_days:60}:null}]:[]});
    if(flow && path==='approval-policies/preview') return json({ok:true,evaluation:{engine:'legacy',approval_required:false,stages:[],requirements:{},blockers:[]}});
    if(flow && path==='external-proposals/decision') {decided=true;return uncertain?json({ok:false,error:'Resultado desconhecido.',code:'upstream_unavailable'},503):json({ok:true,id:decisionId,replayed:false},201);}
    if(flow && path==='external-proposals/result') return json({ok:true,state:decided?'confirmed':'unconfirmed',id:decided?decisionId:null});
    if(flow && path==='contract-import') {imported=calls.at(-1).body;return json({ok:true,id:signedId,replayed:false},201);}
    if(signed && path==='external-proposals/contracts') return json({ok:true,rows:imported?[{id:signedId,title:imported.title,current_version:1,starts_on:imported.starts_on,ends_on:imported.ends_on,currency:'BRL'}]:[],page:{has_more:false}});
    if(flow && path==='external-proposals/contracts') return json({ok:true,rows:[{id:contractId,title:'Contrato registrado DEMO',current_version:1,starts_on:'2026-01-01',ends_on:'2028-01-01',currency:'BRL'}],page:{has_more:false}});
    if(flow && path==='external-proposals/contract') {linked=true;return json({ok:true,id:contractId,replayed:false},201);}
    if (path === 'organizations') return json({ ok: true, rows: [{ id: ORG, kind: 'BUYER', legal_name: 'Grupo teste' }] });
    if (path === 'overview') return json({ ok: true, organization: { id: ORG, kind: 'BUYER', legal_name: 'Grupo teste' }, providers: [{ id: P1, name: 'Banco Exemplo', status: 'active' }], contracts: [], rfqs: [{ ...rfq, status, ...request }], tasks: [] });
    if (path === 'members') return json({ ok: true, rows: [{ user_id: 'u1', role, display_name: 'Ana Tesouraria' }], viewer_id: 'u1' });
    if (path === 'entities') return json({ ok: true, rows: [], scope: 'group', can_admin: role === 'admin' });
    if (path === 'external-proposals' && req.method() === 'GET') {
      if (list === 'schema') return json({ ok: false, error: 'Indisponível', code: 'schema_incompatible' }, 503);
      if (list === 'forbidden') return json({ ok: false, error: 'Acesso negado.', code: 'organization_forbidden' }, 403);
      if (u.searchParams.get('id')) return json({ ok: true, record: rows[0], versions: [{ version: 1, version_state: rows[0].state, channel: 'email', recorded_by: 'u1', recorded_at: '2026-10-20T12:00:00Z', correction_reason: null }], reviews: [], page: { has_more: false, next_before: null }, decision_allowed: false, notice: EXTERNAL_PROPOSAL_NOTICE });
      return json({ ok: true, rows, page: { has_more: false, next_after: null }, decision_allowed: false, notice: EXTERNAL_PROPOSAL_NOTICE });
    }
    if (path === 'external-proposals' || path === 'external-proposals/versions') {
      if (conflict) return json({ ok: false, error: 'Conflito.', code: 'external_proposal_conflict' }, 409);
      return json({ ok: true, id: X1, version: path.endsWith('versions') ? 2 : 1, replayed: false, notice: EXTERNAL_PROPOSAL_NOTICE }, 201);
    }
    if (path === 'external-proposals/confirm') return json({ ok: true, review_id: 'r1', notice: EXTERNAL_PROPOSAL_NOTICE });
    if (path === 'private-documents') return json({ ok: true, rows: [] });
    if (path === 'comparison') return json({ ok: true, comparison: buildComparison('credit', rows.filter((row) => row.state === 'reviewed').map(externalComparisonProposal), rfq.demand, { revision: 1 }) });
    if (path === 'approval-policy') return json({ ok: true, required_for_decision: false });
    if (path === 'approvals') return json({ ok: true, rows: approvals });
    if (path === 'rfqs') return json({ ok: true, rows: [{ ...rfq, status, ...request }], next_states: {}, page: { limit: 25, has_more: false, next_cursor: null }, consistency: 'live_reads_not_transaction_snapshot' });
    return json({ ok: true, rows: [] });
  });
  return calls;
}
const open = async (page) => { await page.goto('about:blank'); await page.goto(`/finance/rfq.html?id=${RFQ}#propostas`); };

test('fonte externa: decisão interna, confirmação persistida e vínculo contratual separado',async({page},testInfo)=>{
  const calls=await setup(page,{flow:true,rows:[record({state:'reviewed',decision_allowed:true,currency:'BRL',reviewed_by:'u1'})]});
  await open(page);
  await page.locator(`#external-${X1}`).getByRole('link',{name:'Selecionar na decisão'}).click();
  await expect(page.locator('#decision-form')).toContainText('fonte externa');
  await page.locator('#decision-form').getByRole('button',{name:'Registrar decisão'}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Registrar decisão',exact:true}).click();
  await expect.poll(()=>calls.filter(c=>c.path==='external-proposals/decision').length).toBe(1);
  expect(calls.some(c=>c.path==='contracts'&&c.method==='POST')).toBe(false);
  await expect(page.getByText('Continuidade da decisão externa',{exact:true})).toBeVisible();
  await page.getByRole('combobox',{name:/Contrato registrado/}).selectOption('00000000-0000-4000-8000-000000000902');
  await page.getByText('Conferi o registro e confirmo que corresponde à contratação desta decisão.',{exact:false}).click();
  await page.locator('#external-link-contract').focus();
  await page.keyboard.press('Enter');
  await expect.poll(()=>calls.filter(c=>c.path==='external-proposals/contract').length).toBe(1);
  expect(calls.find(c=>c.path==='external-proposals/contract').body).toMatchObject({id:X1,expected_version:1,rfq_revision:1,confirmed_contract_record:true,expected_contract_version:1});
  await expect(page.getByRole('link',{name:'Abrir ciclo de vida do contrato'})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
  await page.screenshot({path:`reports/external-decision-${testInfo.project.name}.png`,fullPage:true});
});

test('decisão externa: o contrato assinado é registrado sem sair da decisão e volta escolhido para o vínculo',async({page})=>{
  // O navegador avisa que o painel fechou numa tarefa à parte, que com a máquina ocupada chega depois do passo seguinte.
  await page.addInitScript(()=>{const close=HTMLDialogElement.prototype.close;HTMLDialogElement.prototype.close=function(...args){
    const late=(event)=>{if(event.detail==='tarde')return;event.stopImmediatePropagation();setTimeout(()=>this.dispatchEvent(new CustomEvent('close',{detail:'tarde'})),400);};
    this.addEventListener('close',late,{capture:true,once:true});return close.apply(this,args);};});
  const calls=await setup(page,{flow:true,signed:true,rows:[record({terms:{offered_amount:400000,interest_rate_month:1.6,term_months:24},state:'reviewed',decision_allowed:true,currency:'BRL',reviewed_by:'u1'})]});
  await page.goto(`/finance/rfq.html?id=${RFQ}#decisao`);
  await expect(page.getByText(/Registre o contrato assinado para vincular/)).toBeVisible();
  await page.getByRole('button',{name:'Registrar o contrato assinado'}).click();
  const sheet=page.getByRole('dialog',{name:'Registrar o contrato assinado'});
  // O que a decisão já define não é escolhido de novo.
  await expect(sheet.getByLabel(/^Instituição financeira/)).toHaveValue(P1);
  await expect(sheet.getByLabel(/^Instituição financeira/)).toBeDisabled();
  await expect(sheet.getByLabel(/^Categoria/)).toHaveValue('credit');
  await sheet.getByLabel(/^Título/).fill('Capital de giro assinado');
  // As condições escolhidas entram nos termos com um clique; o que a pessoa já digitou fica.
  await expect(sheet.getByRole('region',{name:'Condições da proposta escolhida'})).toContainText('Banco Exemplo, versão 1');
  await sheet.getByText('Termos estruturados (opcional agora, versão 1)').click();
  await sheet.getByLabel(/^Taxa \(% a\.m\.\)/).fill('1.55');
  await sheet.getByRole('button',{name:'Preencher os termos com estas condições'}).click();
  await expect(sheet.getByLabel(/^Valor principal contratado/)).toHaveValue('400000');
  await expect(sheet.getByLabel(/^Taxa \(% a\.m\.\)/)).toHaveValue('1.55');
  await expect(sheet.getByText(/1 campo que você já tinha digitado ficou como estava/)).toBeVisible();
  await sheet.getByLabel(/^Início/).fill('2027-01-31');
  await expect(sheet.getByLabel(/^Fim/)).toHaveValue('2029-01-31');
  // Fim diferente do prazo aprovado: a pessoa sabe antes de gravar que o vínculo não vai passar.
  await sheet.getByLabel(/^Fim/).fill('2028-01-31');
  await expect(sheet.getByText(/prazo de 24 meses, que nesse início terminaria em 31 de jan de 2029/)).toBeVisible();
  await sheet.getByLabel(/^Fim/).fill('2029-01-30');
  await expect(sheet.getByText(/prazo de 24 meses, que nesse início/)).toBeHidden();
  await sheet.getByLabel(/^Aviso prévio/).fill('60');
  await sheet.getByRole('button',{name:'Revisar registro'}).click();
  // Antes de gravar, cada termo aparece com o valor, para conferir com o documento assinado.
  await expect(sheet.getByTestId('import-terms')).toContainText('400.000');await expect(sheet.getByTestId('import-terms')).toContainText('1,55%');
  await sheet.getByRole('button',{name:'Confirmar registro'}).click();
  await expect(page.getByRole('combobox',{name:/Contrato registrado/})).toHaveValue('00000000-0000-4000-8000-000000000903');
  expect(calls.find(c=>c.path==='contract-import').body).toMatchObject({product:'credit',provider_id:P1,starts_on:'2027-01-31',ends_on:'2029-01-30',renewal_notice_days:60,terms:{principal_amount:400000,rate_pct_month:1.55}});
  // Registrar não vincula: a confirmação continua sendo da pessoa.
  expect(calls.some(c=>c.path==='external-proposals/contract')).toBe(false);
  const confirmed=page.getByRole('checkbox',{name:/Conferi o registro/});
  await expect(confirmed).toBeFocused();await page.waitForTimeout(600);await expect(confirmed).toBeFocused();await expect(confirmed).not.toBeChecked();
  await confirmed.check();await page.getByRole('button',{name:'Confirmar vínculo ao registro contratual'}).click();
  await expect.poll(()=>calls.find(c=>c.path==='external-proposals/contract')?.body).toMatchObject({contract_id:'00000000-0000-4000-8000-000000000903',confirmed_contract_record:true});
});

test('sem convite e com proposta externa conferida, o próximo passo é comparar, não esperar resposta',async({page})=>{
  await setup(page,{status:'open',rows:[record({state:'reviewed',decision_allowed:true,currency:'BRL',reviewed_by:'u1'})]});
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  const next=page.getByRole('region',{name:'Próximo passo'});
  await expect(next).toContainText('Compare a proposta registrada');
  await expect(next).not.toContainText('Você será avisado quando uma proposta chegar');
  await expect(next.getByRole('link',{name:'Ver comparação'})).toHaveAttribute('href','#comparacao');
});

// Convite em aberto e proposta recebida por e-mail: a espera acaba onde a proposta já existe, em toda tela que diz de quem é a vez.
const P2 = '00000000-0000-4000-8000-000000000705', soon = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10), past = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10);
const reviewed = record({ state: 'reviewed', decision_allowed: true, currency: 'BRL', reviewed_by: 'u1' });
const counted = { id: X1, rfq_id: RFQ, provider_id: P1, terms: {} };
const invited = (provider_id, provider_name) => ({ id: `i-${provider_id}`, provider_id, provider_name, status: 'accepted', expires_at: null });

test('instituição convidada com proposta por e-mail conferida: página, convites e comparação deixam de esperar por ela', async ({ page }) => {
  await setup(page, { status: 'open', rows: [reviewed], request: { response_deadline: soon, invites: [invited(P1, 'Banco Exemplo')], recorded_proposals: [counted] } });
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  const next = page.getByRole('region', { name: 'Próximo passo' });
  await expect(next).toContainText('Compare a proposta registrada');
  await expect(next).toContainText('Ela chegou fora do portal e já pode ir para aprovação ou decisão.');
  await expect(next).not.toContainText('Aguardando');
  const invites = page.locator('#convites');
  await expect(invites).toContainText('1 convidado · 0 responderam · 1 com proposta registrada pela empresa');
  await expect(invites.locator('.invite-row')).toContainText('Recebida fora do portal, registrada e conferida pela empresa');
  await expect(invites.locator('.invite-row')).not.toContainText('Preparando');
  await page.goto(`/finance/rfq.html?id=${RFQ}#comparacao`);
  await expect(page.locator('#comparison-partial')).toContainText('1 de 1 instituição com proposta, 1 recebida fora do portal.');
  await page.goto(`/finance/rfq.html?id=${RFQ}#propostas`);
  await expect(page.getByText('As propostas que chegaram por outro canal estão logo abaixo.')).toBeVisible();
  await expect(page.getByText('Ainda sem resposta')).toHaveCount(0);
});

test('transcrita e ainda não conferida: página, convite, lista e Painel pedem a conferência, não a espera', async ({ page }) => {
  await setup(page, { status: 'open', rows: [record()], request: { response_deadline: soon, invites: [invited(P1, 'Banco Exemplo')], recorded_proposals: [], unconfirmed_proposals: [counted] } });
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  const next = page.getByRole('region', { name: 'Próximo passo' });
  await expect(next).toContainText('Conferir a proposta transcrita');
  await expect(next).toContainText('Ela só entra na comparação e na decisão depois de conferida com o material recebido');
  await expect(next).toContainText('Você pode agir nesta etapa.');
  await expect(page.locator('#convites .invite-row')).toContainText('Recebida fora do portal e transcrita; falta conferir');
  await next.getByRole('link', { name: 'Conferir em Propostas' }).click();
  await expect(page.getByRole('button', { name: 'Conferir transcrição' })).toBeVisible();
  await page.goto('/finance/rfqs.html');
  await expect(page.locator(`tr[data-id="${RFQ}"]`)).toContainText('Conferir a proposta transcrita');
  await page.goto('/finance/dashboard.html');
  await expect(page.locator('.action-row', { hasText: 'Conferir proposta transcrita: Capital de giro 2026' })).toBeVisible();
  // Em avaliação, com outra já conferida e política que exige aprovação: comparar agora deixaria a transcrita de fora.
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await setup(page, { status: 'comparing', rows: [reviewed, record({ id: '00000000-0000-4000-8000-000000000802', provider_id: P2, provider_name: 'Banco Dois' })] });
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  await expect(next).toContainText('Conferir a proposta transcrita');
});

test('outra convidada ainda não respondeu: a espera continua, e a proposta que chegou já pode ser comparada', async ({ page }) => {
  await setup(page, { status: 'open', rows: [reviewed], request: { response_deadline: soon, invites: [invited(P2, 'Banco Dois')], recorded_proposals: [counted] } });
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  const next = page.getByRole('region', { name: 'Próximo passo' });
  await expect(next).toContainText('Aguardando 1 de 2 instituições');
  await expect(next).toContainText('1 proposta recebida fora do portal já pode ser comparada');
  await expect(next.getByRole('link', { name: 'Ver comparação' })).toHaveAttribute('href', '#comparacao');
  await page.goto('/finance/rfqs.html');
  const row = page.locator(`tr[data-id="${RFQ}"]`);
  await expect(row).toContainText('Aguardando 1 de 2 instituições');
  await expect(row.getByRole('img', { name: '1 de 2 instituições com proposta, 1 fora do portal' })).toBeVisible();
});

test('aprovação dada com a solicitação ainda aberta: a página e o Painel pedem a decisão, não a espera', async ({ page }) => {
  const approved = { id: '00000000-0000-4000-8000-000000000911', organization_id: ORG, rfq_id: RFQ, proposal_id: null, external_proposal_id: X1, external_rfq_revision: 1, proposal_version: 1, status: 'approved', stale: false, requested_by: 'u1', requested_at: '2026-10-27T12:00:00Z',
    snapshot: { selected_source: { provider_id: P1, provider_name: 'Banco Exemplo', terms: reviewed.terms, currency: 'BRL', current_version: 1, rfq_revision: 1, notice: EXTERNAL_PROPOSAL_NOTICE } }, steps: [{ id: 's1', position: 1, approver_id: 'u2', status: 'approved' }] };
  await setup(page, { status: 'open', rows: [reviewed], approvals: [approved], request: { response_deadline: soon, invites: [invited(P2, 'Banco Dois')], recorded_proposals: [counted] } });
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  const next = page.getByRole('region', { name: 'Próximo passo' });
  await expect(next).toContainText('Aprovação concluída: registre a decisão');
  await expect(next.getByRole('link', { name: 'Registrar decisão' })).toHaveAttribute('href', '#decisao');
  await page.goto('/finance/dashboard.html');
  await expect(page.locator('.action-row', { hasText: 'Registrar decisão: Capital de giro 2026' })).toBeVisible();
});

test('prazo vencido: com proposta registrada o Painel leva à comparação; sem nenhuma, a rever o prazo', async ({ page }) => {
  await setup(page, { status: 'open', rows: [reviewed], request: { response_deadline: past, invites: [invited(P2, 'Banco Dois')], recorded_proposals: [counted] } });
  await page.goto('/finance/dashboard.html');
  const compare = page.locator('.action-row', { hasText: 'Avaliar propostas: Capital de giro 2026' });
  await expect(compare).toContainText('1 proposta recebida fora do portal, pronta para comparar');
  await page.goto('/finance/proposals.html');
  const outside = page.getByTestId('recorded-proposals');
  await expect(outside).toContainText('Capital de giro 2026 · 1 proposta');
  await expect(outside.getByRole('link')).toHaveAttribute('href', new RegExp(`rfq\\.html\\?id=${RFQ}#propostas$`));

  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await setup(page, { status: 'open', rows: [], request: { response_deadline: past, invites: [invited(P2, 'Banco Dois')] } });
  await page.goto('/finance/dashboard.html');
  await expect(page.locator('.action-row', { hasText: 'Prazo encerrado sem proposta: Capital de giro 2026' })).toContainText('Reveja o prazo, convide outras instituições ou cancele a solicitação.');
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  const next = page.getByRole('region', { name: 'Próximo passo' });
  await expect(next).toContainText('Prazo encerrado sem proposta: rever o prazo ou convidar outras');
  await next.getByRole('button', { name: 'Rever o prazo' }).click();
  await expect(page.locator('dialog[open]').getByLabel(/Prazo de resposta/)).toBeFocused();
});

test('resposta perdida: consulta a decisão sem um segundo comando cego',async({page})=>{
  const calls=await setup(page,{flow:true,uncertain:true,rows:[record({state:'reviewed',decision_allowed:true,currency:'BRL',reviewed_by:'u1'})]});
  await open(page);
  await page.locator(`#external-${X1}`).getByRole('link',{name:'Selecionar na decisão'}).click();
  await page.locator('#decision-form').getByRole('button',{name:'Registrar decisão'}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Registrar decisão',exact:true}).click();
  await page.getByRole('button',{name:'Consultar resultado da decisão'}).click();
  await expect(page.getByText('Continuidade da decisão externa',{exact:true})).toBeVisible();
  expect(calls.filter(c=>c.path==='external-proposals/decision')).toHaveLength(1);
  expect(calls.filter(c=>c.path==='external-proposals/result')).toHaveLength(1);
});

test('registra transcrição com revisão prévia, sem moeda inventada e sem atribuir ao banco', async ({ page }) => {
  const calls = await setup(page, { rows: [] });
  await open(page);
  await expect(page.getByRole('heading', { name: 'Propostas recebidas fora do portal' })).toBeVisible();
  await page.getByRole('button', { name: 'Registrar proposta recebida' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('combobox', { name: /^Instituição/ }).selectOption(P1);
  await sheet.getByLabel('Moeda declarada').selectOption('');
  await sheet.getByLabel('Referência do material').fill('E-mail do gerente, ref. DEMO-01');
  await sheet.getByLabel('Valor ofertado (na moeda do material)').fill('400000');
  await sheet.getByRole('button', { name: 'Revisar antes de gravar' }).click();
  await expect(sheet.getByText(/não é proposta autenticada pela instituição/)).toBeVisible();
  await expect(sheet.getByText('Não declarada', { exact: true })).toBeVisible();
  await sheet.getByRole('button', { name: 'Gravar para conferência' }).click();
  await expect.poll(() => calls.find((c) => c.path === 'external-proposals' && c.method === 'POST')?.body).toMatchObject({
    rfq_id: RFQ, provider_id: P1, state: 'pending_review', channel: 'email', currency: null, received_at: null, document_id: null, terms: { offered_amount: 400000 }, rfq_revision: 1 });
  const body = calls.find((c) => c.path === 'external-proposals' && c.method === 'POST').body;
  expect(body.terms).not.toHaveProperty('interest_rate_month');
  expect(body).not.toHaveProperty('recorded_by');
  expect(body.request_key).toMatch(/^ui-new-/);
});

test('proposta ainda não conferida não permite escolher ou contratar', async ({ page }) => {
  const calls = await setup(page);
  await open(page);
  const card = page.locator(`#external-${X1}`);
  await expect(card.getByText('Fonte externa')).toBeVisible();
  await expect(card.getByText(/Moeda não declarada/)).toBeVisible();
  await expect(card.getByText('Nenhum documento vinculado')).toBeVisible();
  await expect(card.getByRole('button', { name: /Escolher|Contratar|Selecionar/ })).toHaveCount(0);
  await card.getByRole('button', { name: 'Conferir transcrição' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Como conferiu').fill('Conferido contra o e-mail original do gerente.');
  await dialog.getByText('Li o material recebido para esta conferência.').click();
  await dialog.getByRole('button', { name: 'Confirmar conferência' }).click();
  await expect.poll(() => calls.find((c) => c.path === 'external-proposals/confirm')?.body).toEqual({ id: X1, expected_version: 1, reason: 'Conferido contra o e-mail original do gerente.', material_reviewed: true, document_read: false });
  expect(calls.some((c) => /external-proposals\/(decision|contract)/.test(c.path))).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('analista registra mas não confere; leitor não vê ações de escrita', async ({ page }) => {
  await setup(page, { role: 'analyst' });
  await open(page);
  const card = page.locator(`#external-${X1}`);
  await expect(card.getByRole('button', { name: 'Corrigir (nova versão)' })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Conferir transcrição' })).toHaveCount(0);
  await page.unrouteAll();
  await setup(page, { role: 'viewer' });
  await open(page);
  await expect(page.locator(`#external-${X1}`)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Registrar proposta recebida' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Corrigir (nova versão)' })).toHaveCount(0);
});

test('correção exige motivo e envia expected_version; conflito 409 não é repetido', async ({ page }) => {
  const calls = await setup(page, { conflict: true });
  await open(page);
  await page.locator(`#external-${X1}`).getByRole('button', { name: 'Corrigir (nova versão)' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('button', { name: 'Revisar antes de gravar' }).click();
  await expect(sheet.getByText(/motivo da correção/i).last()).toBeVisible();
  await sheet.getByLabel('Motivo da correção').fill('Taxa transcrita com erro de digitação.');
  await sheet.getByRole('button', { name: 'Revisar antes de gravar' }).click();
  await sheet.getByRole('button', { name: 'Gravar nova versão' }).click();
  await expect(sheet.getByText(/Outra pessoa alterou este registro/)).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Gravar nova versão' })).toBeDisabled();
  const posts = calls.filter((c) => c.path === 'external-proposals/versions');
  expect(posts).toHaveLength(1);
  expect(posts[0].body).toMatchObject({ id: X1, expected_version: 1, correction_reason: 'Taxa transcrita com erro de digitação.' });
});

test('schema incompatível e acesso negado não viram "nenhuma proposta"', async ({ page }) => {
  await setup(page, { list: 'schema' });
  await open(page);
  await expect(page.locator('#external-unavailable')).toContainText('não está disponível neste ambiente');
  await expect(page.getByText('Nenhuma proposta externa registrada')).toHaveCount(0);
  await page.unrouteAll();
  await setup(page, { list: 'forbidden' });
  await open(page);
  await expect(page.getByText(/Seu papel não permite/)).toBeVisible();
  await expect(page.getByText('Nenhuma proposta externa registrada')).toHaveCount(0);
});

// Defeitos da auditoria #253: USD exibido como R$ e registro novo presumindo BRL.
test('moeda declarada é respeitada: USD nunca vira R$ e ausente fica não declarada', async ({ page }) => {
  await setup(page, { rows: [record({ currency: 'USD', terms: { offered_amount: 250000, interest_rate_month: 0.9 } }), record({ id: '00000000-0000-4000-8000-000000000803', currency: null, provider_name: 'Banco Sem Moeda' }), record({ id: '00000000-0000-4000-8000-000000000804', currency: 'EUR', provider_name: 'Banco Euro', terms: { offered_amount: 1000 } })] });
  await open(page);
  const usd = page.locator(`#external-${X1}`);
  await expect(usd.locator('.key-terms')).toContainText('US$ 250.000');
  await expect(usd.locator('.key-terms')).not.toContainText('R$');
  await usd.getByText('Ver todas as condições transcritas').click();
  await expect(usd.locator('.proposal-details .deflist')).toContainText('US$ 250.000');
  await expect(usd.locator('.proposal-details .deflist')).not.toContainText('R$');
  const unknown = page.locator('#external-00000000-0000-4000-8000-000000000803');
  await expect(unknown.locator('.key-terms')).toContainText('400.000 (moeda não declarada)');
  await expect(unknown.locator('.key-terms')).not.toContainText('R$');
  await expect(page.locator('#external-00000000-0000-4000-8000-000000000804 .key-terms')).toContainText('€');
});

test('registro novo não presume real; correção preserva USD e revisão mostra a moeda', async ({ page }) => {
  const calls = await setup(page, { rows: [record({ currency: 'USD' })] });
  await open(page);
  await page.getByRole('button', { name: 'Registrar proposta recebida' }).click();
  await expect(page.getByRole('dialog').getByLabel('Moeda declarada')).toHaveValue('');
  await expect(page.getByRole('dialog').getByText(/= R\$/)).toHaveCount(0);
  await page.getByRole('dialog').getByRole('button', { name: 'Fechar painel' }).click();
  await page.locator(`#external-${X1}`).getByRole('button', { name: 'Corrigir (nova versão)' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByLabel('Moeda declarada')).toHaveValue('USD');
  await sheet.getByLabel('Motivo da correção').fill('Taxa transcrita com erro de digitação.');
  await sheet.getByRole('button', { name: 'Revisar antes de gravar' }).click();
  await expect(sheet.locator('#external-review').getByTestId('transcription')).toContainText('US$ 400.000');
  await expect(sheet.locator('#external-review').getByTestId('transcription')).not.toContainText('R$');
  await sheet.getByRole('button', { name: 'Gravar nova versão' }).click();
  await expect.poll(() => calls.find((c) => c.path === 'external-proposals/versions')?.body.currency).toBe('USD');
});

test('comparação: coluna externa em USD sem R$, origem declarada e sem escolher vencedor', async ({ page }) => {
  await setup(page, { rows: [record({ state: 'reviewed', currency: 'USD', reviewed_at: '2026-10-20T15:00:00Z' }), record({ id: '00000000-0000-4000-8000-000000000805', state: 'reviewed', currency: 'BRL', provider_name: 'Banco Real', terms: { offered_amount: 380000, interest_rate_month: 1.4 } })] });
  await page.goto('about:blank');
  await page.goto(`/finance/rfq.html?id=${RFQ}#comparacao`);
  const table = page.locator('.comparison-wide table.matrix, .compare-mobile').first();
  await expect(page.locator('.matrix-external').first()).toContainText('Fonte externa');
  await expect(page.getByText('US$ 400.000').first()).toBeAttached();
  await expect(page.getByText('R$ 380.000').first()).toBeAttached();
  await expect(page.getByText(/transcrição registrada pela empresa/).first()).toBeAttached();
  await expect(page.getByText(/Origem: não disponível/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Escolher|Contratar|vencedor/i })).toHaveCount(0);
  await expect(table).toBeAttached();
});

test('conferência valida no próprio painel sem perder o texto e não envia incompleta', async ({ page }) => {
  const calls = await setup(page);
  await open(page);
  await page.locator(`#external-${X1}`).getByRole('button', { name: 'Conferir transcrição' }).click();
  const sheet = page.locator('#external-review-form');
  await sheet.getByLabel('Como conferiu').fill('Conferido contra o e-mail original.');
  await sheet.getByRole('button', { name: 'Confirmar conferência' }).click();
  await expect(sheet.getByText(/Marque as declarações de leitura/)).toBeVisible();
  await expect(sheet.getByLabel('Como conferiu')).toHaveValue('Conferido contra o e-mail original.');
  expect(calls.some((c) => c.path === 'external-proposals/confirm')).toBe(false);
  await sheet.getByText('Li o material recebido para esta conferência.').click();
  await sheet.getByRole('button', { name: 'Confirmar conferência' }).click();
  await expect.poll(() => calls.filter((c) => c.path === 'external-proposals/confirm').length).toBe(1);
});

test('gestão grava e segue para conferir a versão gravada; analista só grava', async ({ page }) => {
  const calls = await setup(page, { rows: [] });
  await open(page);
  const fillAndSave = async () => {
    await page.getByRole('button', { name: 'Registrar proposta recebida' }).click();
    const sheet = page.getByRole('dialog');
    await sheet.getByRole('combobox', { name: /^Instituição/ }).selectOption(P1);
    await sheet.getByLabel('Referência do material').fill('E-mail do gerente, ref. DEMO-02');
    await sheet.getByRole('button', { name: 'Revisar antes de gravar' }).click();
    await sheet.getByRole('button', { name: 'Gravar para conferência' }).click();
  };
  await fillAndSave();
  const review = page.locator('#external-review-form');
  await expect(review).toContainText('versão 1');
  await review.getByLabel('Como conferiu').fill('Conferido contra o e-mail do gerente.');
  await review.getByText('Li o material recebido para esta conferência.').click();
  await review.getByRole('button', { name: 'Confirmar conferência' }).click();
  await expect.poll(() => calls.find((c) => c.path === 'external-proposals/confirm')?.body).toMatchObject({ id: X1, expected_version: 1, material_reviewed: true });
  await page.unrouteAll();
  await setup(page, { role: 'analyst', rows: [] });
  await open(page);
  await fillAndSave();
  await expect(page.locator('#external-review-form')).toHaveCount(0);
});

test('pesos ficam disponíveis quando a comparação do servidor inclui externas conferidas', async ({ page }) => {
  const calls = await setup(page, { rows: [record({ state: 'reviewed', currency: 'BRL' }), record({ id: '00000000-0000-4000-8000-000000000806', state: 'reviewed', currency: 'BRL', provider_name: 'Banco Dois', terms: { offered_amount: 390000, interest_rate_month: 1.5 } })] });
  await page.goto('about:blank');
  await page.goto(`/finance/rfq.html?id=${RFQ}#comparacao`);
  await expect(page.locator('.matrix-external').first()).toBeAttached();
  await expect(page.getByText('Seus critérios e pesos')).toBeVisible();
  expect(calls.filter((c) => c.path === 'comparison').length).toBeGreaterThan(0);
});

test('proveniência explícita: quem declarou, transcreveu, conferiu e o que a instituição não confirmou', async ({ page }) => {
  await setup(page, { rows: [record({ state: 'reviewed', reviewed_by: 'u1', reviewed_at: '2026-10-20T15:00:00Z', currency: 'USD' })] });
  await open(page);
  const prov = page.locator(`#external-${X1} .external-provenance`);
  await expect(prov).toContainText('Banco Exemplo (atribuição feita pela empresa)');
  await expect(prov).toContainText(/Transcrita por\s*Ana Tesouraria/);
  await expect(prov).toContainText(/Conferência da transcrição\s*Ana Tesouraria .* versão 1/);
  await expect(prov).toContainText('Não registrada: a instituição não enviou nem confirmou estes termos');
  await expect(page.locator(`#external-${X1}`)).toContainText('Não informado no material: CET informado, Prazo');
  await expect(page.locator(`#external-${X1}`).getByText(/validad[oa] pelo banco|aceit[oa] pela instituição/i)).toHaveCount(0);
});

// A pessoa confirma que a transcrição corresponde ao material: precisa ver o que foi transcrito, e a taxa como a instituição a declarou.
test('conferir mostra tudo o que foi transcrito, e crédito em CDI + spread não aparece sem taxa', async ({ page }) => {
  const terms = { offered_amount: 2000000, index: 'cdi', index_spread: 3.2, cet_year: 19.4, term_months: 24, grace_months: 3, amortization: 'sac', fees_amount: 18000, valid_until: '2027-04-30' };
  await setup(page, { rows: [record({ terms, currency: 'BRL' })] });
  await open(page);
  const card = page.locator(`#external-${X1}`);
  await expect(card.locator('.key-terms')).toContainText('CDI + 3,2% a.a.');
  await expect(card.locator('.warn-text')).not.toContainText(/Taxa/);
  await card.getByRole('button', { name: 'Conferir transcrição' }).click();
  const list = page.locator('#external-review-form').getByTestId('transcription');
  await expect(page.locator('#external-review-form')).toContainText('Material: E-mail do gerente, ref. DEMO-01');
  await expect(list).toContainText('9 condições transcritas. Compare cada uma com o material:');
  for (const text of ['2.000.000', 'CDI', '3,2%', '19,4%', 'SAC', '18.000', '30 de abr de 2027']) await expect(list).toContainText(text);
  await expect(list.locator('.warn-text')).toHaveText(/^Sem informação na transcrição: .*Se o material informa, corrija antes\.$/);
  await expect(list).not.toContainText(/undefined|null|NaN|\d{4}-\d{2}-\d{2}/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  if (process.env.SHOTS) await page.getByRole('dialog').screenshot({ path: `${process.env.SHOTS}/conferir-transcricao-${test.info().project.name}.png` });
});

test('revisar antes de gravar e a conferência que segue repetem as condições digitadas, na moeda do material', async ({ page }) => {
  await setup(page, { rows: [] });
  await open(page);
  await page.getByRole('button', { name: 'Registrar proposta recebida' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('combobox', { name: /^Instituição/ }).selectOption(P1);
  await sheet.getByLabel('Moeda declarada').selectOption('USD');
  await sheet.getByLabel('Referência do material').fill('E-mail do gerente, ref. DEMO-03');
  await sheet.getByLabel('Valor ofertado (na moeda do material)').fill('400000');
  await sheet.getByLabel(/^Indexador/).selectOption('cdi');
  await sheet.getByLabel(/^Spread/).fill('2,5');
  await sheet.getByRole('button', { name: 'Revisar antes de gravar' }).click();
  const typed = page.getByTestId('transcription');
  await expect(typed).toContainText('3 condições transcritas');
  await expect(typed).toContainText('US$ 400.000,00');
  await expect(typed).toContainText('2,5%');
  await expect(typed).not.toContainText('R$');
  await sheet.getByRole('button', { name: 'Gravar para conferência' }).click();
  await expect(page.locator('#external-review-form').getByTestId('transcription')).toContainText('US$ 400.000,00');
});

test('escolha e confirmação da decisão dizem valor, taxa e prazo da proposta', async ({ page }) => {
  await setup(page, { flow: true, rows: [record({ state: 'reviewed', decision_allowed: true, currency: 'USD', reviewed_by: 'u1', terms: { offered_amount: 400000, index: 'cdi', index_spread: 3.2, term_months: 24 } })] });
  await open(page);
  await page.locator(`#external-${X1}`).getByRole('link', { name: 'Selecionar na decisão' }).click();
  const form = page.locator('#decision-form');
  await expect(form.locator('.radio-card')).toContainText('Taxa: CDI + 3,2% a.a.');
  await expect(form.locator('.radio-card')).toContainText('US$ 400.000,00');
  await form.getByRole('button', { name: 'Registrar decisão' }).click();
  await expect(page.getByRole('dialog').getByTestId('offer-line')).toHaveText(/Banco Exemplo.*US\$\s400\.000,00 · Taxa: CDI \+ 3,2% a\.a\. · Prazo: 24 meses/);
});
