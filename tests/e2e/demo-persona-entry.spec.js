import {test,expect} from '@playwright/test';
test('persona entry is server-driven and names render as text',async({page})=>{
 const name='<img src=x onerror="window.personaXss=1">';
 await page.route('**/api/auth/demo-personas',r=>r.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,personas:[{key:'juliana',name,title:'Tesouraria'}]})}));
 await page.route('**/api/auth/demo-login',async r=>{
  expect(r.request().postDataJSON()).toEqual({persona:'juliana'});
  await r.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Demonstração indisponível.'})});
 });
 await page.goto('/login.html');
 const panel=page.getByRole('region',{name:'Conheça o Arandu por dentro'});
 await expect(panel.locator('[data-persona="juliana"] .demo-persona-name')).toHaveText(name);
 await expect(panel.locator('[data-persona="juliana"] .demo-persona-meta')).toHaveText('Tesouraria · Vitta Foods');
 await expect(panel.locator('img')).toHaveCount(0);
 await panel.locator('[data-persona="juliana"]').click();
 await expect(panel.getByRole('status')).toHaveText('Demonstração indisponível.');
 expect(await page.evaluate(()=>window.personaXss)).toBeUndefined();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});
test('no persona capability keeps standard account login',async({page})=>{
 await page.route('**/api/auth/demo-personas',r=>r.fulfill({status:404,body:'{}'}));
 await page.goto('/login.html');
 await expect(page.getByRole('heading',{name:'Entrar na conta'})).toBeVisible();
 await expect(page.locator('#demonstracao')).toHaveCount(0);
});

test('persona list rate-limited (429): the entry explains the wait instead of vanishing',async({page})=>{
 let calls=0;
 await page.route('**/api/auth/demo-personas',r=>{calls+=1;return r.fulfill({status:429,headers:{'Retry-After':'300'},contentType:'application/json',body:JSON.stringify({error:'Muitas requisições.'})});});
 await page.goto('/login.html');
 const panel=page.getByRole('region',{name:'Conheça o Arandu por dentro'});
 await expect(panel.getByRole('status')).toContainText('Muitas entradas em pouco tempo a partir desta rede. Tente de novo em 5 minutos.');
 await expect(panel.locator('[data-persona]')).toHaveCount(0);
 await expect(page.getByRole('heading',{name:'Entrar na conta'})).toBeVisible();
 await page.waitForTimeout(500);
 expect(calls).toBe(1);
});

// ------------------------------------------------------------------------
// Entrada canônica da Demo: escolha de persona com jornada, que entra no
// produto real pelo login do servidor e cai no portal certo.
import { BUYERS, PROVIDERS } from '../../lib/finance/demo-personas.mjs';
import { PERSONA_GUIDE, GUIDED_TOUR } from '../../financial-demo-entry.js';
import { readFileSync } from 'node:fs';

const SERVER_PERSONAS = [
  ...Object.entries(BUYERS).map(([key, p]) => ({ key, name: p.name, title: p.title })),
  ...Object.entries(PROVIDERS).map(([key, p]) => ({ key, name: p.person.name, title: p.person.title }))
];

test('toda persona do seed tem jornada descrita e o lado certo (comprador × instituição)', () => {
  for (const key of Object.keys(BUYERS)) expect(PERSONA_GUIDE[key]?.side, key).toBe('buyer');
  for (const key of Object.keys(PROVIDERS)) expect(PERSONA_GUIDE[key]?.side, key).toBe('provider');
  for (const key of Object.keys(PERSONA_GUIDE)) expect(Boolean(BUYERS[key] || PROVIDERS[key]), `guia sem persona no seed: ${key}`).toBe(true);
});

async function personaServer(page, { login = () => ({ status: 200, body: { ok: true, authenticated: true } }) } = {}) {
  const posts = [];
  await page.route('**/api/auth/demo-personas', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, personas: SERVER_PERSONAS }) }));
  await page.route('**/api/auth/demo-login', async (r) => {
    posts.push(r.request().postDataJSON());
    const reply = login(posts.length);
    if (reply === 'abort') return r.abort('failed');
    await r.fulfill({ status: reply.status, contentType: 'application/json', headers: reply.headers || {}, body: JSON.stringify(reply.body) });
  });
  // O destino do login é o produto real; aqui só registramos a navegação.
  await page.route('**/finance/dashboard.html', (r) => r.fulfill({ contentType: 'text/html', body: '<h1>Painel</h1>' }));
  await page.route('**/provider/index.html', (r) => r.fulfill({ contentType: 'text/html', body: '<h1>Portal</h1>' }));
  return posts;
}

test('entrada da Demo: comprador e instituições separados, dados fictícios ditos, comprador vai ao Painel', async ({ page }) => {
  const posts = await personaServer(page);
  await page.goto('/login.html#demonstracao');
  const entry = page.getByRole('region', { name: 'Conheça o Arandu por dentro' });
  await expect(entry).toContainText('produto real');
  await expect(entry).toContainText('Dados fictícios');
  // Antes de escolher, o visitante sabe o que é o produto, o que ele não é e como sair.
  await expect(entry).toContainText('o que uma mudança econômica, como uma alta do CDI, faz com a dívida de uma empresa');
  await expect(entry).toContainText('não são previsão nem dado oficial');
  await expect(entry).toContainText('O Arandu não é banco');
  await expect(entry).toContainText('fica gravado de verdade');
  await expect(entry).toContainText('"Sair" no menu da sua conta');
  await expect(entry).toContainText('Um espaço só seu');
  const buyers = entry.locator('.demo-entry-group', { hasText: 'Empresa · Vitta Foods' });
  const providers = entry.locator('.demo-entry-group', { hasText: 'Instituições financeiras' });
  await expect(buyers.locator('.demo-persona')).toHaveCount(Object.keys(BUYERS).length);
  await expect(providers.locator('.demo-persona')).toHaveCount(Object.keys(PROVIDERS).length);
  await expect(buyers.locator('[data-persona="carlos"]')).toContainText('Controller · leitura');
  await expect(buyers.locator('[data-persona="juliana"]')).toContainText('Gerente de tesouraria');
  await expect(page.getByRole('heading', { name: 'Entrar na conta' })).toBeVisible();
  // Foco no primeiro cartão quando se chega por #demonstracao (troca de persona).
  await expect(buyers.locator('.demo-persona').first()).toBeFocused();
  await buyers.locator('[data-persona="juliana"]').click();
  await page.waitForURL('**/finance/economic-center.html');
  // Só a chave sai do navegador: nada de e-mail, papel ou workspace.
  expect(posts).toEqual([{ persona: 'juliana' }]);
});

test('entrada da Demo: instituição vai direto ao portal da instituição', async ({ page }) => {
  await personaServer(page);
  await page.goto('/login.html');
  await page.locator('[data-persona="meridian"]').click();
  await page.waitForURL('**/provider/index.html');
});

test('entrada da Demo: recusas e queda de rede não dizem que entrou e liberam a escolha', async ({ page }) => {
  const replies = [
    { status: 503, body: { ok: false, code: 'demo_capacity', error: 'A demonstração está cheia no momento. Tente novamente em alguns minutos.' } },
    { status: 429, headers: { 'Retry-After': '344' }, body: { ok: false, code: 'rate_limited', error: 'Muitas tentativas.' } },
    'abort',
    { status: 200, body: { ok: true, authenticated: false } }
  ];
  await personaServer(page, { login: (n) => replies[n - 1] });
  await page.goto('/login.html');
  const status = page.locator('.demo-entry-status');
  const juliana = page.locator('[data-persona="juliana"]');
  await juliana.click();
  await expect(status).toHaveText('A demonstração está cheia no momento. Tente novamente em alguns minutos.');
  await expect(juliana).toBeEnabled();
  await juliana.click();
  await expect(status).toHaveText('Muitas entradas em pouco tempo a partir desta rede. Tente de novo em 6 minutos.');
  await juliana.click();
  await expect(status).toContainText('Sem conexão com o servidor');
  // 200 sem sessão confirmada não é entrada.
  await juliana.click();
  await expect(status).toHaveAttribute('data-tone', 'error');
  await expect(page).toHaveURL(/login\.html/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('entrada da Demo: persona nova do servidor aparece com nome e cargo, sem jornada inventada', async ({ page }) => {
  await page.route('**/api/auth/demo-personas', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, personas: [...SERVER_PERSONAS, { key: 'nova', name: 'Pessoa Nova', title: 'Cargo novo' }] }) }));
  await page.goto('/login.html');
  const other = page.locator('.demo-entry-group', { hasText: 'Outras personas' });
  await expect(other.locator('[data-persona="nova"]')).toHaveText(/Pessoa Nova\s*Cargo novo/);
  await expect(other.locator('.demo-persona-journey')).toHaveCount(0);
});

// A Vercel responde caminho inexistente com o 404.html do build (status 404);
// o servidor estático de teste devolve texto puro, então servimos o mesmo arquivo.
async function vercelNotFound(page, pattern) {
  const html = readFileSync('dist/404.html', 'utf8');
  await page.route(pattern, (r) => r.fulfill({ status: 404, contentType: 'text/html', body: html }));
}

test('link antigo do sandbox numa Demo canônica: 404 honesto que oferece a entrada por persona', async ({ page }) => {
  await page.route('**/api/auth/demo-personas', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, personas: SERVER_PERSONAS }) }));
  await vercelNotFound(page, '**/demo/finance/dashboard.html');
  const response = await page.goto('/demo/finance/dashboard.html');
  expect(response?.status()).toBe(404);
  await expect(page.locator('#demo-moved')).toContainText('o próprio produto');
  await expect(page.getByRole('link', { name: 'Entrar na demonstração' })).toHaveAttribute('href', '/login.html#demonstracao');
});

test('fora da Demo, o 404 de /demo não promete demonstração', async ({ page }) => {
  await page.route('**/api/auth/demo-personas', (r) => r.fulfill({ status: 404, body: '{}' }));
  await vercelNotFound(page, '**/demo/index.html');
  await page.goto('/demo/index.html');
  await expect(page.getByRole('heading', { name: 'Não encontramos esta página.' })).toBeVisible();
  await expect(page.locator('#demo-moved')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Entrar na demonstração' })).toHaveCount(0);
});

test('entrada da Demo: ordem da jornada — gestora primeiro; entre as instituições, quem responde ao vivo', async ({ page }) => {
  await personaServer(page);
  await page.goto('/login.html');
  await expect(page.locator('.demo-entry-group').first().locator('.demo-persona').first()).toHaveAttribute('data-persona', 'juliana');
  await expect(page.locator('.demo-entry-group').nth(1).locator('.demo-persona').first()).toHaveAttribute('data-persona', 'meridian');
});

test('entrada da Demo: o link que trouxe o visitante vale só para o lado da persona', async ({ page }) => {
  await personaServer(page);
  await page.route('**/finance/contracts.html*', (r) => r.fulfill({ contentType: 'text/html', body: '<h1>Contratos</h1>' }));
  const next = encodeURIComponent('/finance/contracts.html?contrato=abc');
  await page.goto(`/login.html?next=${next}#demonstracao`);
  await page.locator('[data-persona="rafael"]').click();
  await page.waitForURL('**/finance/contracts.html?contrato=abc');
  // Instituição não segue link da área da empresa: vai ao próprio portal.
  await page.goto(`/login.html?next=${next}#demonstracao`);
  await page.locator('[data-persona="atlas"]').click();
  await page.waitForURL('**/provider/index.html');
  // Destino fora da regra é ignorado.
  await page.goto(`/login.html?next=${encodeURIComponent('https://evil.example/finance/x.html')}#demonstracao`);
  await page.locator('[data-persona="juliana"]').click();
  await page.waitForURL('**/finance/economic-center.html');
});

// ------------------------------------------------------------------------
// Veredito da verificação hospedada (scripts/demo/hosted-parity.mjs): só READY
// com tudo comprovado; falta de acesso, transporte ou "não verificado" nunca
// viram PASS. Sem rede: testa a regra pura.
import { releaseIdentityChecks, transportOutcome, verdict } from '../../scripts/demo/hosted-parity-verdict.mjs';
import { assessPublicHealth } from '../../lib/live-release-health.mjs';

const pass = (id) => ({ id, result: 'PASS' });

test('transporte: sem resposta, proteção de deploy e 5xx de terceiros não são resposta da aplicação', () => {
  expect(transportOutcome({ status: 0 })).toBe('UNKNOWN');
  expect(transportOutcome({ status: 401, app: false })).toBe('BLOCKED');
  expect(transportOutcome({ status: 403, app: false })).toBe('BLOCKED');
  expect(transportOutcome({ status: 502, app: false })).toBe('UNKNOWN');
  // 401 da própria aplicação (JSON) é resposta lida: o item decide PASS/FAIL.
  expect(transportOutcome({ status: 401, app: true })).toBeNull();
  expect(transportOutcome({ status: 503, app: true })).toBeNull();
  expect(transportOutcome({ status: 404, app: false })).toBeNull();
});

test('veredito: falha comprovada prevalece; acesso e transporte nunca viram READY', () => {
  expect(verdict([pass('a'), pass('b')])).toBe('READY');
  expect(verdict([pass('a'), { id: 'b', result: 'FAIL' }, { id: 'c', result: 'BLOCKED' }])).toBe('NOT_READY');
  expect(verdict([pass('a'), { id: 'b', result: 'BLOCKED' }, { id: 'c', result: 'UNKNOWN' }])).toBe('ACCESS_BLOCKED');
  expect(verdict([pass('a'), { id: 'b', result: 'UNKNOWN' }])).toBe('INCONCLUSIVE');
  expect(verdict([])).toBe('INCONCLUSIVE');
});

test('veredito: "não verificado" só é aceito para o SHA no laboratório local', () => {
  const sha = { id: 'release-sha', result: 'NOT_RUN' };
  expect(verdict([pass('a'), sha])).toBe('INCONCLUSIVE');
  expect(verdict([pass('a'), sha], { local: true })).toBe('READY');
  expect(verdict([pass('a'), { id: 'readiness', result: 'NOT_RUN' }], { local: true })).toBe('INCONCLUSIVE');
});

test('identidade hospedada: liveness certo não mascara readiness de outro deployment', () => {
  const sha = 'a'.repeat(40);
  const release = { environment: 'demo', mode: 'demo', datasource: 'supabase', misconfigured: false, branch: 'main', commit: sha };
  const alive = { status: 200, app: true, json: { ok: true, service: 'arandu-api', status: 'alive', release } };
  const ready = (patch = {}, extra = {}) => ({ status: 200, app: true, json: { ok: true, service: 'arandu-api', status: 'ready', release: { ...release, ...patch }, ...extra } });
  const run = (readiness, expectedSha = sha) => {
    const checks = [{ id: 'outros', result: 'PASS' }, ...releaseIdentityChecks(alive, readiness, { expectedSha }, assessPublicHealth)];
    return { checks, verdict: verdict(checks) };
  };
  expect(run(ready()).verdict).toBe('READY');
  for (const [label, response] of [
    ['outro SHA', ready({ commit: 'b'.repeat(40) })],
    ['outro ambiente', ready({ environment: 'production', mode: 'official' })],
    ['dados de fixture', ready({ datasource: 'synthetic-fixtures' })],
    ['branch errada', ready({ branch: 'feature/x' })],
    ['campo privado extra', ready({}, { database_url: 'postgres://…' })],
    ['readiness 503', { ...ready(), status: 503 }]
  ]) {
    const result = run(response);
    expect(result.verdict, label).toBe('NOT_READY');
    expect(result.checks.find((check) => check.id === 'readiness-identity').result, label).toBe('FAIL');
  }
  // Sem SHA completo, nada é atestado.
  expect(run(ready(), 'aaaaaaa').verdict).toBe('INCONCLUSIVE');
});

test('roteiro guiado: passos em ordem, cada um entra como a persona e abre a tela do passo', async ({ page }) => {
  const posts = await personaServer(page);
  await page.route('**/finance/economic-center.html*', (r) => r.fulfill({ contentType: 'text/html', body: '<h1>Central</h1>' }));
  await page.goto('/login.html');
  const tour = page.locator('.demo-tour');
  await expect(tour.getByRole('heading', { name: 'Roteiro guiado' })).toBeVisible();
  await expect(tour.locator('[data-tour-step]')).toHaveCount(GUIDED_TOUR.length);
  await expect(tour.locator('[data-tour-step="1"]')).toContainText('como Juliana Ramos');
  await expect(tour.locator('[data-tour-step="2"]')).toContainText('Onde a dívida está exposta ao CDI');
  await expect(tour.locator('[data-tour-step="4"]')).toContainText('como Rafael Menezes');
  await expect(tour.locator('[data-tour-step="4"]')).toContainText('Compromissos dos próximos 12 meses');
  // O roteiro vem antes da lista de personas: é por onde o visitante começa.
  expect(await page.locator('.demo-entry > *').evaluateAll((nodes) => nodes.findIndex((n) => n.classList.contains('demo-tour')) < nodes.findIndex((n) => n.classList.contains('demo-entry-group')))).toBe(true);
  // A narrativa principal é econômica; a renegociação é complementar.
  await expect(tour.locator('[data-tour-step]').first()).toContainText('O que mudou e o que pede decisão');
  await expect(tour.locator('[data-tour-step]', { hasText: 'renegociar' })).toContainText('Complementar');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await tour.locator('[data-tour-step="1"]').click();
  await page.waitForURL('**/finance/economic-center.html');
  expect(posts).toEqual([{ persona: 'juliana' }]);
});

test('roteiro guiado: passo cuja persona o servidor não oferece não aparece', async ({ page }) => {
  await page.route('**/api/auth/demo-personas', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, personas: [{ key: 'meridian', name: 'Patrícia Alves', title: 'Gerente' }] }) }));
  await page.goto('/login.html');
  await expect(page.locator('.demo-tour [data-tour-step]')).toHaveCount(1);
  await expect(page.locator('.demo-tour [data-tour-step="1"]')).toContainText('Portal da instituição');
});

test('roteiro guiado só usa personas e destinos do produto', () => {
  for (const step of GUIDED_TOUR) {
    expect(PERSONA_GUIDE[step.persona], step.persona).toBeTruthy();
    expect(step.destination.startsWith(PERSONA_GUIDE[step.persona].side === 'provider' ? '/provider/' : '/finance/'), step.title).toBe(true);
    expect(step.text).not.toMatch(/melhor|recomend|ranking|score/i);
  }
});

// ------------------------------------------------------------------------
// Site institucional na Demo canônica: o visitante sabe que está numa
// demonstração e chega à escolha de persona; em Produção nada muda.
const health = (environment, datasource = 'supabase') => (r) => r.fulfill({ contentType: 'application/json',
  body: JSON.stringify({ ok: true, status: 'alive', release: { environment, datasource, mode: environment || 'official' } }) });

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`site institucional na Demo (${viewport.width}px): aviso, entrada por persona e portal da instituição pela demonstração`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.route('**/api/health', health('demo'));
    await page.goto('/');
    const banner = page.getByRole('note').filter({ hasText: 'Você está na demonstração do Arandu' });
    await expect(banner).toBeVisible();
    await expect(banner.getByRole('link', { name: 'Escolher persona e entrar' })).toHaveAttribute('href', '/login.html#demonstracao');
    if (viewport.width > 760) await expect(page.locator('.nav-cta')).toHaveText('Entrar na demonstração');
    await expect(page.locator('a[href="/login.html"], a[href="/provider/index.html"]')).toHaveCount(0);
    await expect(page.locator('#acesso h2')).toHaveText('Veja o que uma mudança no CDI faz com a dívida de uma empresa.');
    await expect(page.locator('#acesso')).not.toContainText('piloto');
    await expect(page.locator('.hero .actions a').first()).toHaveText('Entrar na demonstração');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.route('**/api/auth/demo-personas', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, personas: SERVER_PERSONAS }) }));
    await banner.getByRole('link', { name: 'Escolher persona e entrar' }).click();
    await expect(page).toHaveURL(/\/login\.html#demonstracao$/);
    await expect(page.getByRole('region', { name: 'Conheça o Arandu por dentro' })).toBeVisible();
  });
}

test('site institucional fora da Demo (Produção, sandbox ou API indisponível) continua com o login corporativo', async ({ page }) => {
  for (const reply of [health(null, 'supabase'), health('demo', 'synthetic-fixtures'), (r) => r.fulfill({ status: 503, body: '{}' }), (r) => r.abort('failed')]) {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await page.route('**/api/health', reply);
    await page.goto('/produto.html');
    await page.waitForLoadState('networkidle');
    await expect(page.locator('#demo-site-banner')).toHaveCount(0);
    await expect(page.locator('.nav-cta')).toHaveAttribute('href', '/login.html');
  }
});
