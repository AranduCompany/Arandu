import { test, expect } from '@playwright/test';
import { pagedRfqs } from './helpers/rfq-pages.js';
// ARA-40 · Mesa de negociação → decisão corporativa (empresa), na tela da solicitação.
// APIs SIMULADAS (contrato negotiation): prova a interface e o contrato de chamadas (ações, versão esperada, sem
// identificadores técnicos na tela, sem ranking, sem overflow em desktop e 390 px). A autoridade das regras
// (aprovação, segregação de funções, vínculo, isolamento bilateral entre instituições, corrida) é provada no
// PostgreSQL real por tests/database/financial-negotiation-{corporate-decision,decision-bypass,decision-race}.
// Não é validação contra Supabase real nem ambiente hospedado.
const ORG = '00000000-0000-4000-8000-0000000000a1';
const RFQ = '00000000-0000-4000-8000-000000000702';
const PA = '00000000-0000-4000-8000-000000000a01';
const PB = '00000000-0000-4000-8000-000000000a02';
const ROUND = '00000000-0000-4000-8000-000000000d01';
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const terms = (rate) => ({ offered_amount: 500000, interest_rate_month: rate, fees_amount: 0, term_months: 24, amortization: 'price' });
const rfq = { id: RFQ, organization_id: ORG, title: 'Capital de giro 2027', product: 'credit', status: 'collecting', revision: 2, owner_id: 'u1', response_deadline: day(6),
  demand: { amount: 500000, purpose: 'capital_de_giro', term_months: 24 },
  invites: [{ provider_id: PB, provider_name: 'Boreal Banco', status: 'accepted' }, { provider_id: PA, provider_name: 'Atlas Bank', status: 'accepted' }], proposals: [] };

function baseRound(state, version) {
  return { id: ROUND, number: 1, state, version, rfq_revision: 2, deadline: new Date(Date.now() + 5 * 86400000).toISOString(), institutions: [PB, PA], eligible: [],
    offers: [{ provider_id: PB, version: 1, kind: 'offer', terms: terms(1.6), rfq_revision: 2 }, { provider_id: PA, version: 1, kind: 'offer', terms: terms(1.4), rfq_revision: 2 }],
    counters: [], events: [{ seq: 1, type: 'closed', at: new Date().toISOString(), actor: 'company' }] };
}

async function setup(page) {
  const log = { posts: [], gets: [] };
  const s = { linked: false, approved: false, decided: false, version: 5 };
  await page.route('**/api/finance/**', async (route) => {
    const req = route.request(); const u = new URL(req.url()); const path = u.pathname.replace('/api/finance/', '');
    const json = (v, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(v) });
    if (path === 'organizations') return json({ ok: true, rows: [{ id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }] });
    if (path === 'overview') return json({ ok: true, organization: { id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }, providers: [], contracts: [], rfqs: [rfq], tasks: [] });
    if (path === 'rfqs' && req.method() === 'GET') { const p = pagedRfqs([rfq], u); return json(p.body, p.status); }
    if (path === 'members') return json({ ok: true, rows: [{ user_id: 'u1', role: 'admin', display_name: 'Ana Tesouraria' }], viewer_id: 'u1' });
    if (path === 'entities') return json({ ok: true, rows: [], scope: 'group', can_admin: true });
    if (path === 'external-proposals') return json({ ok: true, rows: [], page: { has_more: false, next_after: null }, decision_allowed: false });
    if (path === 'approval-policy') return json({ ok: true, required_for_decision: false });
    if (path === 'negotiation' && req.method() === 'GET') {
      log.gets.push(u.search);
      if (u.searchParams.get('view') === 'decision') {
        return json({ ok: true, decision: { visible: true, round_id: ROUND, state: s.decided ? 'decided' : 'closed', approval_required: true, linked: s.linked,
          providers: s.linked ? [{ provider_id: PB, offer_version: 1, proposal_current: true, approval: s.approved ? { status: 'approved', stale: false } : null }, { provider_id: PA, offer_version: 1, proposal_current: true, approval: s.approved ? { status: 'approved', stale: false } : null }] : [],
          decision: s.decided ? { decided_at: new Date().toISOString() } : null } });
      }
      return json({ ok: true, rounds: [baseRound(s.decided ? 'decided' : 'closed', s.version)] });
    }
    if (path === 'negotiation' && req.method() === 'POST') {
      const body = JSON.parse(req.postData() || '{}'); log.posts.push(body);
      if (body.action === 'link_proposals') { s.linked = true; s.version += 1; }
      if (body.action === 'decide_corporate') { s.decided = true; s.version += 1; }
      return json({ ok: true });
    }
    return json({ ok: true, rows: [] });
  });
  return { log, state: s };
}

async function assertClean(page) {
  const text = await page.locator('main').innerText();
  expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  expect(text).not.toMatch(/\b(approved|closed|decided|link_proposals|decide_corporate)\b/);
  expect(text).not.toMatch(/melhor|mais vantajos|recomend|ranking/i);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

for (const [label, size] of [['desktop', { width: 1280, height: 900 }], ['mobile 390 px', { width: 390, height: 844 }]]) {
  test(`mesa → decisão corporativa (${label}): preparar, aprovação exigida, decidir por instituição`, async ({ page }) => {
    await page.setViewportSize(size);
    const { log, state } = await setup(page);
    await page.goto(`/finance/rfq.html?id=${RFQ}#mesa`);
    const card = page.locator('#rodada-1');
    await expect(card).toBeVisible();
    // Antes do vínculo: só "Preparar decisão"; nenhuma decisão por instituição.
    await expect(card.getByRole('button', { name: 'Preparar decisão' })).toBeEnabled();
    await expect(card.getByRole('button', { name: /^Decidir por/ })).toHaveCount(0);
    await assertClean(page);
    if (label === 'desktop') {
      // Larger font metrics reproduce the intrinsic table width seen on the CI runner.
      const style = await page.addStyleTag({ content: 'body { font-family: "DejaVu Sans", sans-serif !important; }' });
      await assertClean(page);
      await style.evaluate(node => node.remove());
    }


    await card.getByRole('button', { name: 'Preparar decisão' }).click();
    await expect(card.getByRole('button', { name: 'Decidir por Atlas Bank' })).toBeVisible();
    expect(log.posts[0]).toMatchObject({ action: 'link_proposals', round_id: ROUND, expected_version: 5 });
    // Ordem alfabética, sem ranking; sem aprovação, a decisão está bloqueada e explica o motivo.
    const names = await card.locator('.negotiation-decision-row strong').allInnerTexts();
    expect(names).toEqual(['Atlas Bank', 'Boreal Banco']);
    await expect(card.getByRole('button', { name: 'Decidir por Atlas Bank' })).toBeDisabled();
    await expect(card).toContainText('Peça e conclua a aprovação');
    await assertClean(page);

    // Aprovação concluída (fluxo corporativo da solicitação): recarrega a mesa e libera a decisão.
    state.approved = true;
    await page.reload();
    await expect(card.getByRole('button', { name: 'Decidir por Atlas Bank' })).toBeEnabled();
    await card.getByRole('button', { name: 'Decidir por Atlas Bank' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Justificativa da decisão').fill('Menor custo total, dentro da política.');
    await dialog.getByRole('button', { name: 'Registrar decisão' }).click();
    await expect.poll(() => log.posts.find((p) => p.action === 'decide_corporate')).toMatchObject({ provider_id: PA, rationale: 'Menor custo total, dentro da política.' });
    await expect(card).toContainText('Rodada decidida');
    await assertClean(page);
  });
}

test('cancelar a rodada: o motivo é pedido no próprio diálogo, e sem ele nada é enviado', async ({ page }) => {
  const { log } = await setup(page);
  await page.goto(`/finance/rfq.html?id=${RFQ}#mesa`);
  await page.locator('#rodada-1').getByRole('button', { name: 'Cancelar rodada' }).click();
  const dialog = page.getByRole('dialog', { name: 'Cancelar a rodada 1?' });
  await dialog.getByRole('button', { name: 'Cancelar rodada' }).click();
  await expect(dialog.getByLabel('Motivo do cancelamento')).toBeFocused();
  await expect(dialog.getByLabel('Motivo do cancelamento')).toHaveAttribute('aria-invalid', 'true');
  expect(log.posts).toHaveLength(0);
  await dialog.getByLabel('Motivo do cancelamento').fill('A demanda mudou.');
  await dialog.getByRole('button', { name: 'Cancelar rodada' }).click();
  await expect(page.getByText('Rodada cancelada.')).toBeVisible();
  expect(log.posts[0]).toMatchObject({ action: 'cancel', round_id: ROUND, reason: 'A demanda mudou.', expected_version: 5 });
});
