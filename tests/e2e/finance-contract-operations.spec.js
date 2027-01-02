import { test, expect } from '@playwright/test';
// Do contrato à exposição (ARA-31): operações ligadas, diferenças entre registros, uso no Digital Twin, divergências
// e vínculo. API SIMULADA: não é validação contra Supabase real nem ambiente hospedado.
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [ORG, BANK, CONTRACT, LINKED, LOOSE, ENTITY] = [1, 2, 3, 4, 5, 6].map(id);
const contract = { id: CONTRACT, organization_id: ORG, provider_id: BANK, provider_name: 'Atlas Bank', product: 'credit', origin: 'imported', title: 'CCB capital de giro', status: 'active', starts_on: '2026-01-01', ends_on: '2030-01-01',
  renewal_notice_days: 60, review_from: '2029-11-01', current_version: 2, owner_id: 'u1', currency: 'BRL', legal_entity_id: ENTITY };
const row = (key, label, type, a, b, state) => ({ key, label, type, contract: a, operation: b, state });
const full = {
  ok: true, api_version: 'contract-operations-v1', as_of: '2026-12-23', contract: { id: CONTRACT, legal_entity_id: ENTITY, version: 2 },
  operations: [{ id: LINKED, name: 'Giro CDI', status: 'active', currency: 'BRL', indexer: 'cdi', source_reference: 'CCB 77', comparison: [
    row('principal', 'Principal contratado', 'money', 5000000, '5000000.00', 'same'), row('indexer', 'Indexador', 'enum', 'cdi', 'cdi', 'same'),
    row('spread', 'Spread (% a.a.)', 'percent', 1.755, '1.7600', 'different'), row('ends_on', 'Vencimento', 'date', '2030-01-01', null, 'only_contract')] }],
  candidates: [{ id: LOOSE, name: 'Giro sem vínculo', reference: 'Contrato 77', same_number: true }],
  draft: { name: 'CCB capital de giro', provider_id: BANK, legal_entity_id: ENTITY, contract_id: CONTRACT, currency: 'BRL', principal_amount: 5000000, indexer: 'cdi', spread_pct_year: 1.755, starts_on: '2026-01-01', maturity_on: '2030-01-01', source: 'contract', source_reference: 'Contrato 77, versão 2' },
  documents: { status: 'available', different: [{ key: 'spread_pct_year', label: 'Spread (% a.a.)', contract: 1.755, document: 2, source: { document_title: 'CCB assinada', page: 3 } }], missing_in_terms: [], conflicts: [] },
  exposures: { status: 'available', rows: [{ facility_id: LINKED, classification: 'evidence_conflict', contract_version: 2, missing_terms: [], conflicts: ['spread_mismatch'], reasons: [], balance: { outstanding: '4200000.00', as_of: '2026-11-30' } }] },
  divergences: { status: 'available', months: 12, matched_months: 9, counts: {}, items: [{ facility_id: LINKED, operation: 'Giro CDI', currency: 'BRL', month: '2026-10', category: 'confirmed_difference', difference: '-15000.00', note: 'A causa não está nos dados.' }] },
  boundary: 'Diferença entre registros não prova erro, cobrança indevida nem descumprimento. A causa precisa de evidência e de uma pessoa.'
};
const empty = { ...full, operations: [], exposures: { status: 'not_applicable' }, divergences: { status: 'not_applicable' }, documents: { status: 'available', different: [], missing_in_terms: [], conflicts: [] } };

async function open(page, { reply = full, status = 200, role = 'admin', product = 'credit' } = {}) {
  const posts = []; let reads = 0;
  const current = { ...contract, product };
  await page.route('**/api/finance/**', async (route) => {
    const req = route.request(); const url = new URL(req.url()); const path = url.pathname.replace('/api/finance/', '');
    const json = (value, code = 200) => route.fulfill({ status: code, contentType: 'application/json', body: JSON.stringify(value) });
    if (path === 'organizations') return json({ ok: true, rows: [{ id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }] });
    if (path === 'overview') return json({ ok: true, organization: { id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta', sector: 'industry' }, providers: [{ id: BANK, name: 'Atlas Bank', status: 'active' }], contracts: [current], rfqs: [], tasks: [] });
    if (path === 'members') return json({ ok: true, rows: [{ user_id: 'u1', role, display_name: 'Paula Nogueira' }], viewer_id: 'u1' });
    if (path === 'entities') return json({ ok: true, rows: [{ id: ENTITY, legal_name: 'Vitta Indústria', short_name: 'Vitta', status: 'active', parent_id: null }], scope: 'group', can_admin: true });
    if (path === 'contracts') return json({ ok: true, rows: [current], next: null, limit: 100 });
    if (path === 'contract-detail' && !url.searchParams.has('section')) return json({ ok: true, contract: current, effective: null, versions: [], amendments: [], milestones: [], children: [], documents: [], events: [], renewal_milestones: [] });
    if (path === 'contract-operations') { reads += 1; const value = typeof reply === 'function' ? reply(reads) : reply; return json(value, status); }
    if (path === 'facilities' && req.method() === 'POST') { posts.push(req.postDataJSON()); return json({ ok: true, id: LOOSE }); }
    return json({ ok: true, rows: [] });
  });
  await page.goto(`/finance/contracts.html?abrir=contrato#contract-${CONTRACT}`);
  return { posts, section: page.getByRole('region', { name: 'Operações e exposição' }), reads: () => reads };
}

test('mostra diferenças entre documento, contrato e operação sem apontar causa', async ({ page }) => {
  const { section } = await open(page);
  await expect(section.getByRole('row', { name: /Spread/ })).toContainText('1,755%');
  await expect(section.getByRole('row', { name: /Spread/ })).toContainText('1,76%');
  await expect(section.getByRole('row', { name: /Spread/ })).toContainText('Diferente');
  await expect(section.getByRole('row', { name: /Vencimento/ })).toContainText('Não informado');
  await expect(section).toContainText('registra 1,755% e o documento "CCB assinada", página 3 confirma 2%');
  await expect(section).toContainText('spread do contrato diferente do da operação');
  await expect(section).toContainText('Saldo de R$\u00a04.200.000,00 em 30 de nov de 2026');
  await expect(section).toContainText('10/2026: -R$\u00a015.000,00');
  await expect(section).toContainText('não prova erro, cobrança indevida nem descumprimento');
  await expect(section).not.toContainText(/evidence_conflict|spread_mismatch|only_contract|2026-1|00000000-/);
  await expect(section.getByRole('link', { name: 'Investigar custos' })).toHaveAttribute('href', new RegExp(`investigations\\.html\\?entidade=${ENTITY}&corte=2026-12-23&iniciar=costs`));
  await expect(section.locator('td[data-label="Contrato"]')).toHaveCount(4);
  if (process.env.SHOTS) await section.screenshot({ path: `${process.env.SHOTS}/contract-operations-${test.info().project.name}.png` });
});

test('operação que ainda não começou diz quando começa, sem pendência de termos ou saldo', async ({ page }) => {
  const reply = { ...full, exposures: { status: 'available', rows: [{ facility_id: LINKED, classification: 'out_of_scope', begins_on: '2027-04-15', contract_version: null, missing_terms: [], conflicts: [], reasons: ['starts_after_cutoff'], balance: null }] } };
  const { section } = await open(page, { reply });
  await expect(section).toContainText('Ainda não começou A operação começa em 15/04/2027.');
  await expect(section).not.toContainText(/Pendências|Nenhum saldo registrado|Falta dado/);
});

test('vincular pede confirmação, envia só o vínculo e relê', async ({ page }) => {
  const { section, posts, reads } = await open(page, { reply: (n) => (n === 1 ? empty : full) });
  await expect(section).toContainText('Sem o vínculo, os termos dele não entram no Digital Twin');
  await expect(section.getByRole('link', { name: /Investigar/ })).toHaveCount(0);
  await expect(section).toContainText('mesmo número do contrato');
  await section.getByRole('button', { name: 'Vincular Giro sem vínculo' }).click();
  const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog', { name: 'Vincular operação ao contrato?' })).last();
  await dialog.getByRole('button', { name: 'Vincular', exact: true }).click();
  await expect(section.getByRole('article', { name: 'Giro CDI' })).toBeVisible();
  expect(posts).toEqual([{ organization_id: ORG, facility_id: LOOSE, contract_id: CONTRACT }]);
  expect(reads()).toBe(2);
});

test('registrar operação parte dos termos do contrato e exige o tipo', async ({ page }) => {
  const { section, posts } = await open(page, { reply: empty });
  await section.getByRole('button', { name: 'Registrar operação deste contrato' }).click();
  const form = page.getByRole('dialog', { name: 'Registrar operação' });
  await expect(form.getByLabel('Principal contratado')).toHaveValue('5000000');
  await expect(form.getByLabel('Referência da origem')).toHaveValue('Contrato 77, versão 2');
  await form.getByRole('button', { name: 'Registrar', exact: true }).click();
  expect(posts).toHaveLength(0);
  // O tipo não vem do contrato: a falta dele é dita no campo, e não num balão que some.
  await expect(form.getByLabel('Tipo')).toHaveAttribute('required', '');
  await form.getByRole('button', { name: 'Registrar', exact: true }).click();
  await expect(form.getByText('Escolha o tipo da operação.')).toBeVisible();
  await expect(form.getByLabel('Tipo')).toBeFocused();
  await form.getByLabel('Tipo').selectOption('term_loan');
  await expect(form.getByText('Escolha o tipo da operação.')).toBeHidden();
  await form.getByRole('button', { name: 'Registrar', exact: true }).click();
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0]).toMatchObject({ contract_id: CONTRACT, kind: 'term_loan', legal_entity_id: ENTITY, source: 'contract', spread_pct_year: '1.755' });
});

test('leitura sem escrita, falha parcial, falha total e contrato que não é dívida', async ({ page }) => {
  let view = await open(page, { role: 'viewer', reply: { ...full, divergences: { status: 'unavailable', reason: 'source_unavailable' } } });
  await expect(view.section).toContainText('Isso não significa ausência de divergência');
  await expect(view.section.getByRole('button', { name: /Vincular|Registrar operação/ })).toHaveCount(0);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  view = await open(page, { status: 500, reply: { ok: false, error: 'falha' } }); await page.reload();
  await expect(view.section.getByRole('alert')).toContainText('Isso não significa que não existam');
  await expect(view.section.getByRole('button', { name: 'Tentar de novo' })).toBeVisible();
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  view = await open(page, { product: 'acquiring', reply: empty }); await page.reload();
  await expect(page.getByRole('heading', { name: 'Marcos e obrigações' })).toBeVisible();
  await expect.poll(view.reads).toBeGreaterThan(0);
  await expect(view.section).toHaveCount(0);
});
