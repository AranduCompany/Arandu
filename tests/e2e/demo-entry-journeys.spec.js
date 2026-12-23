// Demo canônica pela ENTRADA PÚBLICA (login.html → persona), contra o produto
// REAL: app em ARANDU_ENV=demo + Supabase com o dataset de scripts/demo/seed.mjs
// e o pool de workspaces de visitante abastecido:
//
//   npm run demo:setup
//   set -a; . scripts/pilot-local/.state/demo.env; set +a
//   npm run demo:local:workspaces -- provision --count=2
//   ARANDU_DEMO_ENTRY_E2E=1 npx playwright test --config playwright.demo.config.js tests/e2e/demo-entry-journeys.spec.js
//
// ESCREVE (uma tarefa) e consome dois workspaces: cada visitante escreve só no
// próprio. Nada aqui usa fixture, mock ou estado no navegador: a prova é a
// releitura do servidor depois de recarregar.
import { test, expect } from '@playwright/test';

const ENABLED = process.env.ARANDU_DEMO_ENTRY_E2E === '1';
test.skip(!ENABLED, 'Defina ARANDU_DEMO_ENTRY_E2E=1 com o pool local abastecido (consome dois workspaces).');

async function enterAs(page, key, landing) {
  // O limite legítimo de entradas por rede (429) é respeitado esperando o tempo
  // que o servidor informa, nunca trocando de identidade.
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await page.goto('/login.html#demonstracao');
    const card = page.locator(`[data-persona="${key}"]`);
    await expect(card, 'o servidor expõe a entrada por persona').toBeVisible({ timeout: 15000 });
    const response = page.waitForResponse((r) => r.url().endsWith('/api/auth/demo-login'));
    await card.click();
    const answer = await response;
    if (answer.status() === 429) {
      await expect(page.locator('.demo-entry-status')).toContainText('Muitas entradas', { timeout: 5000 });
      await page.waitForTimeout(Math.min(Number(answer.headers()['retry-after'] || 60), 600) * 1000 + 1000);
      continue;
    }
    expect(answer.status(), `entrada como ${key}`).toBe(200);
    await page.waitForURL(landing, { timeout: 30000 });
    await page.waitForFunction(() => document.querySelector('#view')?.getAttribute('aria-busy') !== 'true', null, { timeout: 30000 }).catch(() => null);
    return;
  }
  throw new Error(`entrada como ${key} recusada repetidamente`);
}
const buyerOrg = (page) => page.evaluate(async () => {
  const listing = await (await fetch('/api/finance/organizations', { credentials: 'same-origin' })).json();
  return { environment: listing.environment, org: (listing.rows || []).find((row) => row.kind === 'BUYER') || null };
});

test('visitante entra pela página pública, escreve no próprio workspace, troca de persona e não vê o de outro visitante', async ({ browser }, testInfo) => {
  test.skip(testInfo.project.name !== 'demo-desktop', 'Consome dois workspaces: roda uma vez, no projeto desktop.');
  test.setTimeout(30 * 60 * 1000);

  // Identidade vem do servidor, não de um selo na tela.
  const visitor = await browser.newContext({ ignoreHTTPSErrors: true, locale: 'pt-BR' });
  const page = await visitor.newPage();
  const health = await (await page.request.get('/api/health')).json();
  expect(health.ok).toBe(true);
  testInfo.annotations.push({ type: 'release', description: JSON.stringify(health.release) });

  // 1. Gestora entra pela entrada pública e cai na Central Econômica do produto real.
  await enterAs(page, 'juliana', '**/finance/economic-center.html');
  await expect(page.locator('#environment-chip')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Trocar persona da demonstração' })).toBeVisible();
  const a = await buyerOrg(page);
  expect(a.environment).toBe('demo');
  expect(a.org?.legal_name).toMatch(/Vitta Foods/);

  // 2. Escrita real + releitura depois de recarregar (toast não é prova).
  const title = `Tarefa da entrada pública ${Date.now()}`;
  await page.goto('/finance/tasks.html');
  await page.locator('#task-new').getByLabel(/^Nova tarefa/).fill(title);
  await page.locator('#task-new').getByRole('button', { name: 'Adicionar' }).click();
  await expect(page.locator('.task-item', { hasText: title })).toBeVisible({ timeout: 15000 });
  await page.reload();
  await expect(page.locator('.task-item', { hasText: title }), 'persistiu no servidor').toBeVisible({ timeout: 15000 });

  // 2b. Missão de revisão de divergências (ARA-52), semeada pela API real com diferença sintética explícita:
  // a gestora (que não propôs) aprova, na MESMA sessão do passo 1 (sem nova entrada: o limite de entradas por rede é compartilhado com os demais testes da Demo) a versão exibida, executa a tarefa interna e lê o resultado sem benefício econômico.
  const buyer = a;
  const divergence = await page.evaluate(async (orgId) => {
    const entities = (await (await fetch(`/api/finance/entities?organization_id=${orgId}`, { credentials: 'same-origin' })).json()).rows || [];
    for (const entity of entities) {
      const rows = (await (await fetch(`/api/finance/economic-missions?organization_id=${orgId}&legal_entity_id=${entity.id}`, { credentials: 'same-origin' })).json()).rows || [];
      const mission = rows.find((row) => row.kind === 'payment_divergence_review');
      if (mission) return { entity: entity.id, mission: mission.id, state: mission.state };
    }
    return null;
  }, buyer.org.id);
  expect(divergence?.state, 'a Demo semeia uma missão de divergência aguardando decisão').toBe('proposed');
  await page.goto(`/finance/economic-impact.html?entidade=${divergence.entity}&missao=${divergence.mission}`);
  const review = page.locator('details.mission-item').filter({ hasText: 'sem estimativa de impacto' }).first();
  await expect(review).toContainText('Diferenças confirmadas', { timeout: 20000 });
  await expect(review).toContainText('A diferença não comprova cobrança indevida, fraude ou inadimplência.');
  await expect(review).not.toContainText('CDI de referência');
  if (process.env.DIVERGENCE_SHOTS_DIR) await page.screenshot({ path: `${process.env.DIVERGENCE_SHOTS_DIR}/real-1-aguardando-decisao.png`, fullPage: true });
  await review.getByRole('button', { name: 'Aprovar esta versão' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Aprovar' }).click();
  await expect(review.locator('> summary').getByText('Aprovada, aguardando execução')).toBeVisible({ timeout: 20000 });
  await review.getByRole('button', { name: 'Executar ação aprovada' }).click();
  await expect(review.locator('> summary').getByText('Concluída: tarefa criada e verificada')).toBeVisible({ timeout: 30000 });
  await expect(review).toContainText('ainda não possui metodologia de medição');
  await expect(review.getByRole('link', { name: 'Abrir a tarefa de revisão' })).toBeVisible();
  if (process.env.DIVERGENCE_SHOTS_DIR) await page.screenshot({ path: `${process.env.DIVERGENCE_SHOTS_DIR}/real-2-concluida.png`, fullPage: true });
  // Persistência só conta depois de recarregar.
  await page.reload();
  await expect(page.locator('details.mission-item').filter({ hasText: 'sem estimativa de impacto' }).first().locator('> summary')).toContainText('Concluída', { timeout: 20000 });

  // 3. Outra persona autorizada do MESMO visitante vê o resultado (mesmo workspace).
  await enterAs(page, 'rafael', '**/finance/economic-center.html');
  expect((await buyerOrg(page)).org?.id, 'troca de persona mantém o workspace').toBe(a.org.id);
  await page.goto('/finance/tasks.html');
  await expect(page.locator('.task-item', { hasText: title })).toBeVisible({ timeout: 15000 });

  // 4. Leitor: vê, mas não recebe controle de escrita (o servidor também recusa).
  await enterAs(page, 'carlos', '**/finance/economic-center.html');
  await page.goto('/finance/tasks.html');
  await expect(page.locator('.task-item', { hasText: title })).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.task-item').getByRole('checkbox')).toHaveCount(0);
  await expect(page.locator('#task-new')).toHaveCount(0);

  // 5. Instituição: portal próprio, comprador identificado, sem concorrentes.
  await enterAs(page, 'meridian', '**/provider/index.html');
  await expect(page.locator('#view')).toContainText('Vitta Foods');
  await page.goto('/provider/rfqs.html');
  // O dataset tem mais de uma RFQ da Meridian: somente a concorrência aberta
  // de giro sazonal ainda não recebeu proposta dessa instituição. Não confiar
  // na ordem do feed, que pode variar por data/recência após o seed.
  const openRfq = page.locator('.opportunity-title a', { hasText: 'Capital de giro sazonal' });
  await expect(openRfq, 'a concorrência aberta da safra deve aparecer uma única vez').toHaveCount(1);
  await openRfq.click();
  await expect(page.locator('.meta-buyer')).toContainText('Solicitado por Vitta Foods');
  // A descricao da demanda foi redigida pela compradora e compartilhada com
  // as instituicoes convidadas. Ela cita legitimamente o banco do contrato
  // anterior (Atlas): nomes no texto do comprador NAO sao vazamento de proposta.
  // Verificamos o isolamento dos objetos privados no servidor, por ID e versao,
  // em vez de proibir nomes de instituicoes em todo o <main>.
  const proposalId = new URL(page.url()).searchParams.get('proposal');
  expect(proposalId).toBeTruthy();
  const ownAssignment = await page.evaluate(async (id) => {
    const orgResponse = await fetch('/api/finance/organizations', { credentials: 'same-origin' });
    const orgData = await orgResponse.json();
    const provider = (orgData.rows || []).find((row) => row.kind === 'PROVIDER');
    if (!provider) return { status: orgResponse.status, rows: null };
    const response = await fetch(
      `/api/finance/assignments?organization_id=${encodeURIComponent(provider.id)}&proposal_id=${encodeURIComponent(id)}`,
      { credentials: 'same-origin' }
    );
    const body = await response.json();
    return { status: response.status, rows: body.rows };
  }, proposalId);
  expect(ownAssignment.status).toBe(200);
  expect(ownAssignment.rows, 'a instituicao recebe somente sua atribuicao identificada').toHaveLength(1);
  expect(ownAssignment.rows[0].proposal_id).toBe(proposalId);
  expect(ownAssignment.rows[0].version, 'a Meridian nao enviou proposta neste cenario').toBe(0);
  expect(ownAssignment.rows[0].history, 'nenhuma versao de concorrente').toEqual([]);
  expect(ownAssignment.rows[0].terms, 'nenhuma condicao de concorrente').toEqual({});
  for (const confidential of ['comparison', 'other_proposals', 'internal_notes']) {
    expect(ownAssignment.rows[0]).not.toHaveProperty(confidential);
  }
  await expect(page.locator('.provider-proposal .version-history'), 'historico de concorrentes nao renderizado').toHaveCount(0);

  // 6. Segundo visitante, ao mesmo tempo: outro workspace, nada do primeiro.
  const other = await browser.newContext({ ignoreHTTPSErrors: true, locale: 'pt-BR' });
  const second = await other.newPage();
  await enterAs(second, 'juliana', '**/finance/economic-center.html');
  const b = await buyerOrg(second);
  expect(b.org?.id).toBeTruthy();
  expect(b.org.id, 'visitantes em workspaces diferentes').not.toBe(a.org.id);
  await second.goto('/finance/tasks.html');
  await expect(second.locator('.task-list, .empty-state').first()).toBeVisible({ timeout: 15000 });
  await expect(second.locator('.task-item', { hasText: title }), 'escrita de um visitante não vaza para outro').toHaveCount(0);
  // O primeiro visitante continua no próprio workspace depois da entrada do segundo.
  await enterAs(page, 'juliana', '**/finance/economic-center.html');
  expect((await buyerOrg(page)).org?.id).toBe(a.org.id);

  // 7. Sair encerra a sessão: o portal volta a pedir login.
  const out = await page.evaluate(async () => (await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' })).status);
  expect([200, 503]).toContain(out);
  const after = await page.evaluate(async () => (await fetch('/api/finance/organizations', { credentials: 'same-origin' })).status);
  expect(after).toBe(401);
  await visitor.close();
  await other.close();
});
