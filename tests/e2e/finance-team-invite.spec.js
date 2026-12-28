import { test, expect } from '@playwright/test';

// Convite para a equipe: quem administra cria o link, a pessoa entra com a conta do e-mail convidado e aceita. O servidor é
// simulado por `page.route`; as regras do banco (só administração, e-mail confirmado, uso único) estão em
// tests/database/financial-procurement.sql e financial-surface-hardening.sql.
const ORG = '00000000-0000-4000-8000-0000000000a1', OTHER = '00000000-0000-4000-8000-0000000000b2', TOKEN = 'a1'.repeat(32);
const COMPANY = { id: ORG, kind: 'BUYER', legal_name: 'Serra Azul Alimentos Ltda.' };
const ME = { user_id: 'u1', role: 'admin', entity_scope: 'group', display_name: 'Paula Nogueira', title: 'Tesouraria' };
const COLLEAGUE = { user_id: 'u2', role: 'finance_manager', entity_scope: 'group', display_name: 'Rui Prado', title: null };

async function setup(page, { role = 'admin', members = [{ ...ME, role }], organizations = [COMPANY], signedOut = false, invite = null, accept = null, email = 'rui@empresa.example', viewer = 'u1' } = {}) {
  const calls = [];
  const json = (route, payload, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
  await page.route('**/api/auth/session', (route) => json(route, { ok: true, authenticated: !signedOut, user: signedOut ? null : { id: viewer, email } }));
  await page.route('**/api/finance/**', async (route) => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname.replace('/api/finance/', '');
    if (request.method() !== 'GET') calls.push({ path, body: request.postDataJSON() });
    if (signedOut) return json(route, { ok: false, error: 'Entre na sua conta.' }, 401);
    if (path === 'members/invite') return invite ? invite(route, calls) : json(route, { ok: true, invitationToken: TOKEN }, 201);
    if (path === 'members/accept') return accept(route, calls);
    if (path === 'organizations') return json(route, { ok: true, rows: typeof organizations === 'function' ? organizations() : organizations });
    if (path === 'overview') return json(route, { ok: true, organization: COMPANY, profile: [], providers: [], contracts: [], tasks: [], rfqs: [] });
    if (path === 'members') return json(route, { ok: true, rows: members, viewer_id: viewer });
    if (path === 'entities') return json(route, { ok: true, rows: [], scope: 'group', can_admin: role === 'admin', base_currency: 'BRL' });
    if (['entity-scopes', 'approvals', 'notifications', 'tasks', 'notification-preferences', 'comments'].includes(path)) return json(route, { ok: true, rows: [] });
    return json(route, { ok: false }, 404);
  });
  return calls;
}
const fits = async (page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

test('administração convida pela equipe: vê o que o papel permite, corrige no campo e recebe o link uma vez', async ({ page }, info) => {
  const calls = await setup(page);
  await page.goto('/finance/settings.html#equipe');
  const team = page.locator('#equipe');
  await expect(team).toContainText('Só uma pessoa da equipe pode revisar e aprovar.');
  await team.getByRole('button', { name: 'Convidar pessoa' }).click();
  const panel = page.getByRole('dialog', { name: 'Convidar pessoa' });
  await expect(panel).toContainText('Para a equipe de Serra Azul Alimentos Ltda.');
  await expect(panel).toContainText('Convite criado não se cancela por aqui');
  await panel.getByRole('button', { name: 'Criar convite' }).click();
  await expect(panel.getByText('Informe o e-mail da pessoa.')).toBeVisible();
  await expect(panel.getByLabel('E-mail da pessoa')).toBeFocused();
  await panel.getByLabel('E-mail da pessoa').fill('rui@empresa.example');
  await panel.getByRole('button', { name: 'Criar convite' }).click();
  await expect(panel.getByText('Escolha o que a pessoa poderá fazer.')).toBeVisible();
  await panel.getByLabel('Papel na equipe').selectOption({ label: 'Gestão financeira' });
  await expect(panel.getByTestId('invite-scope')).toContainText('revisar medições e decidir missões');
  await expect(panel.getByTestId('invite-scope')).toContainText('vê todas as empresas do grupo');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/convite-form-${info.project.name}.png` });
  await panel.getByRole('button', { name: 'Criar convite' }).click();
  await expect(panel.getByRole('status')).toContainText('Envie este link a rui@empresa.example. O Arandu não manda o e-mail.');
  await expect(panel.getByLabel('Link do convite')).toHaveValue(new RegExp(`/finance/invite\\.html#token=${TOKEN}$`));
  await expect(panel).toContainText('A pessoa entra como Gestão financeira');
  expect(calls).toEqual([{ path: 'members/invite', body: { organization_id: ORG, email: 'rui@empresa.example', role: 'finance_manager' } }]);
  await fits(page);
  // Fechar depois de criado não pergunta por alterações perdidas, e o link não fica na página.
  await panel.getByRole('button', { name: 'Fechar painel' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(async () => (await page.content()).includes(TOKEN)).toBe(false);
});

test('convite sem resposta não é dado como criado, e quem não administra não recebe o botão', async ({ page }) => {
  await setup(page, { invite: (route) => route.abort('failed') });
  await page.goto('/finance/settings.html?acao=convidar-pessoa#equipe');
  const panel = page.getByRole('dialog', { name: 'Convidar pessoa' });
  await panel.getByLabel('E-mail da pessoa').fill('rui@empresa.example');
  await panel.getByLabel('Papel na equipe').selectOption('viewer');
  await panel.getByRole('button', { name: 'Criar convite' }).click();
  await expect(panel.getByRole('alert').filter({ hasText: 'O link não chegou até aqui.' })).toBeVisible();
  await expect(panel.getByLabel('Link do convite')).toHaveCount(0);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await setup(page, { role: 'finance_manager', members: [{ ...ME, role: 'finance_manager' }, { ...COLLEAGUE, role: 'admin' }] });
  await page.goto('/finance/settings.html?acao=convidar-pessoa#equipe');
  await page.reload();
  await expect(page.locator('#equipe')).toContainText('Quem administra a equipe convida novas pessoas.');
  await expect(page.locator('#equipe')).not.toContainText('Só uma pessoa da equipe');
  await expect(page.getByRole('button', { name: 'Convidar pessoa' })).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Convidar pessoa' })).toHaveCount(0);
});

test('quem recebe o link entra na conta, volta ao convite e aceita, mesmo sem nenhuma empresa ainda', async ({ page }, info) => {
  await setup(page, { signedOut: true });
  await page.goto(`/finance/invite.html#token=${TOKEN}`);
  await expect(page.getByRole('link', { name: 'Entrar na conta' })).toHaveAttribute('href', '/login.html?next=%2Ffinance%2Finvite.html');
  await expect(page.getByRole('link', { name: 'Criar conta' })).toHaveAttribute('href', '/cadastro.html?next=%2Ffinance%2Finvite.html');
  expect(page.url()).not.toContain(TOKEN);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  let joined = false;
  const calls = await setup(page, { viewer: 'u2', members: [ME, COLLEAGUE], organizations: () => (joined ? [COMPANY] : []), accept: (route) => { joined = true; return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, organizationId: ORG }) }); } });
  await page.goto('/finance/invite.html');
  await expect(page.locator('#team-invite')).toContainText('Você entrou como rui@empresa.example. O convite só vale para o e-mail que o recebeu.');
  await page.getByRole('button', { name: 'Entrar na equipe' }).click();
  await expect(page.getByRole('heading', { name: 'Você entrou na equipe de Serra Azul Alimentos Ltda.' })).toBeFocused();
  await expect(page.locator('#team-invite')).toContainText('Seu papel: Gestão financeira. Há mais 1 pessoa na equipe.');
  expect(calls).toEqual([{ path: 'members/accept', body: { token: TOKEN } }]);
  await expect(page.getByRole('link', { name: 'Abrir a Central econômica' })).toHaveAttribute('href', '/finance/economic-center.html');
  expect(await page.evaluate(() => [sessionStorage.getItem('arandu-convite-equipe'), sessionStorage.getItem('arandu-finance-org')])).toEqual([null, ORG]);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/convite-aceito-${info.project.name}.png` });
  await fits(page);
});

test('convite de outra conta diz o que conferir; sem resposta, manda olhar o portal antes de repetir', async ({ page }) => {
  let answer = 'invalid';
  await setup(page, { organizations: [{ ...COMPANY, id: OTHER, legal_name: 'Outra Empresa' }], accept: (route) => (answer === 'lost' ? route.abort('failed')
    : route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ ok: false, code: 'invite_invalid', error: 'Este convite não é válido para esta conta.' }) })) });
  await page.goto(`/finance/invite.html#token=${TOKEN}`);
  const accept = page.getByRole('button', { name: 'Entrar na equipe' }), alert = page.locator('#team-invite').getByRole('alert');
  await accept.click();
  await expect(alert).toContainText('Confira se você entrou com o e-mail que recebeu o convite');
  await expect(page.getByRole('link', { name: 'Entrar com outra conta' })).toBeVisible();
  answer = 'lost'; await accept.click();
  await expect(alert).toContainText('se a empresa aparecer, você já entrou na equipe');
  answer = 'invalid'; await accept.click();
  await expect(alert).toContainText('você pode já ter entrado');
  // Link cortado ao copiar não vira erro do servidor.
  await page.goto('about:blank'); await page.goto('/finance/invite.html#token=abc123');
  await expect(page.locator('#team-invite')).toContainText('Este link está incompleto.');
  await expect(accept).toHaveCount(0);
});
