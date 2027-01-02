// Cliente dos portais do Arandu Financial Procurement.
//
// Uma interface, dois transportes, nunca misturados:
//   * sessão real  -> `/api/finance/*`, com autenticação, RLS e RBAC no servidor;
//   * demonstração -> motor local com dados fictícios (`finance/demo/engine.js`),
//     carregado SOMENTE em páginas `/demo/*` de um build que habilita a
//     demonstração. Em build de produção a constante `__ARANDU_DEMO__` é `false`
//     e o código do motor nem entra no pacote.
//
// As telas recebem `ctx.api(path, options)` e não sabem qual transporte está
// por trás. Não há `if (demo)` espalhado: as diferenças de modo ficam aqui e
// no motor.

import { el, icon, ROLE_LABELS, needsRenewalAttention } from './src/core.js';
import { emptyState, linkButton, errorState, loading, toast, SESSION_EXPIRED_WRITE } from './src/ui.js';
import { keepTyping } from './src/refresh.js';
import { renderSidebar, renderTopbar, renderMobileNav, renderDemoBanner, installCommandCenter, installNotificationCenter, installRecordPanels, installConnectivityNotice } from './src/shell.js';
import { locate, homePath } from '../lib/finance/navigation.mjs';
import { requestedAction } from '../lib/finance/intent-actions.mjs';
import { canRole } from '../lib/finance/permissions.mjs';
import { taskOwnerId } from '../lib/finance/task-source.mjs';
/* global __ARANDU_DEMO__ */
const DEMO_BUILD = typeof __ARANDU_DEMO__ !== 'undefined' && __ARANDU_DEMO__ === true;

document.documentElement.classList.add('js');
const view = document.body.dataset.view || 'dashboard';
const audience = document.body.dataset.audience || 'company';
// Páginas /demo/ só existem no build demonstrativo: no produto a constante de
// build elimina transporte local, personas e banner do sandbox legado.
const demoPage = DEMO_BUILD && document.body.dataset.mode === 'demo';
const root = document.querySelector('#view');

// Cada tela é carregada sob demanda: uma página baixa só o código que exibe.
const lazy = (load, name) => {
  let pending;
  const preload = () => (pending ||= load());
  const renderView = async (ctx) => (await preload())[name](ctx);
  renderView.preload = preload;
  return renderView;
};
const providerViews = () => import('./src/views/provider.js');
const VIEWS = {
  home: lazy(() => import('./src/views/dashboard.js'), 'dashboard'),
  dashboard: lazy(() => import('./src/views/dashboard.js'), 'dashboard'),
  rfqs: lazy(() => import('./src/views/rfqs.js'), 'rfqList'),
  newRfq: lazy(() => import('./src/views/rfqs.js'), 'newRfq'),
  rfq: lazy(() => import('./src/views/rfq.js'), 'rfqDetail'),
  // Telas da empresa: um módulo por capability (antes, um único company.js de
  // ~52 KB servia as sete rotas).
  approvals: lazy(() => import('./src/views/company/approvals.js'), 'approvalsInbox'),
  proposals: lazy(() => import('./src/views/company/proposals.js'), 'proposalsList'),
  contracts: lazy(() => import('./src/views/company/contracts.js'), 'contracts'),
  providers: lazy(() => import('./src/views/company/providers.js'), 'providers'),
  tasks: lazy(() => import('./src/views/company/tasks.js'), 'tasks'),
  notifications: lazy(() => import('./src/views/company/notifications.js'), 'notifications'),
  settings: lazy(() => import('./src/views/company/settings.js'), 'settings'),
  teamInvite: lazy(() => import('./src/views/company/team.js'), 'teamInvite'),
  passport: lazy(() => import('./src/views/passport.js'), 'passport'),
  value: lazy(() => import('./src/views/value.js'), 'value'),
  fees: lazy(() => import('./src/views/fees.js'), 'fees'),
  opportunities: lazy(() => import('./src/views/opportunities.js'), 'opportunities'),
  portfolio: lazy(() => import('./src/views/portfolio.js'), 'portfolio'),
  economicCenter: lazy(() => import('./src/views/economic-center.js'), 'economicCenter'),
  economicImpact: lazy(() => import('./src/views/economic-impact.js'), 'economicImpact'),
  financialCalendar: lazy(() => import('./src/views/financial-calendar.js'), 'financialCalendarPage'),
  dataQuality: lazy(() => import('./src/views/data-quality.js'), 'dataQuality'),
  economicReport: lazy(() => import('./src/views/economic-periodic-report.js'), 'economicReportPage'),
  economicTwin: lazy(() => import('./src/views/economic-twin.js'), 'economicTwinPage'),
  economicInvestigations: lazy(() => import('./src/views/economic-investigations.js'), 'economicInvestigationsPage'),
  economicMissions: lazy(() => import('./src/views/economic-missions.js'), 'economicMissionsPage'),
  providerHome: lazy(providerViews, 'providerHome'), providerRfqs: lazy(providerViews, 'providerRfqs'),
  providerProposal: lazy(providerViews, 'providerProposal'), providerInvite: lazy(providerViews, 'providerInvite'),
  // Página estática: o conteúdo já está no HTML; só o shell é montado.
  ops: lazy(() => import('./src/views/ops.js'), 'opsConsole'),
  boundaries: () => null,
  // Pós-contrato e inteligência documental: as mesmas telas em todo build e
  // ambiente (Oficial, Staging, Demo). Nenhuma capability some por modo de build.
  extractions: lazy(() => import('./src/views/extractions.js'), 'extractions'),
  qualifications: lazy(() => import('./src/views/qualifications.js'), 'qualifications'),
  implementations: lazy(() => import('./src/views/implementations.js'), 'implementations'),
  spend: lazy(() => import('./src/views/spend.js'), 'spend'),
  performance: lazy(() => import('./src/views/performance.js'), 'performance'),
  covenants: lazy(() => import('./src/views/covenants.js'), 'covenants')
};
const PUBLIC_WHEN_SIGNED_OUT = new Set(['providerInvite', 'teamInvite', 'boundaries']);
// Operadores da plataforma não precisam pertencer a uma empresa.
const ORGANIZATION_OPTIONAL = new Set(['ops']);

// ------------------------------------------------------------- transporte
function retryAfterSeconds(value) {
  const text = String(value || '').trim();
  if (/^\d+$/.test(text)) return Math.min(Math.max(Number(text), 1), 3600);
  const at = Date.parse(text);
  return Number.isFinite(at) ? Math.min(Math.max(Math.ceil((at - Date.now()) / 1000), 1), 3600) : null;
}
function waitLabel(seconds) {
  return seconds < 90 ? `${seconds} segundos` : `${Math.ceil(seconds / 60)} minutos`;
}
const httpTransport = {
  mode: 'real',
  async request(path, options = {}) {
    // Sem rede ou sem resposta: mensagem em português (nunca "Failed to fetch") e,
    // em escrita, o aviso de que o resultado é desconhecido, para não repetir às cegas.
    // O prazo evita tela presa em "Carregando…" (Design Constitution §8).
    const writing = !['GET', 'HEAD'].includes(String(options.method || 'GET').toUpperCase());
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), writing ? 60000 : 30000);
    // Cancelamento pedido por quem chama (ex.: Central econômica) encerra a mesma requisição.
    if (options.signal) { if (options.signal.aborted) controller.abort(); else options.signal.addEventListener('abort', () => controller.abort(), { once: true }); }
    let response;
    try {
      response = await fetch(`/api/finance/${path}`, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, ...options, signal: controller.signal });
    } catch {
      const timedOut = controller.signal.aborted;
      const error = new Error(writing
        ? `${timedOut ? 'O servidor não respondeu a tempo' : 'Sem conexão com o servidor'}: não foi possível confirmar se a operação foi registrada. Recarregue a página e confira antes de repetir.`
        : `${timedOut ? 'O servidor não respondeu a tempo' : 'Sem conexão com o servidor'}. Verifique a conexão e tente novamente.`);
      error.status = 0;
      error.code = timedOut ? 'timeout' : 'network_error';
      throw error;
    } finally { clearTimeout(timer); }
    let payload = {};
    try { payload = await response.json(); } catch { payload = {}; }
    if (response.ok) return payload;
    // Referência curta para ditar ao suporte (o servidor registra a completa);
    // identificador inteiro não aparece na tela (Design Constitution).
    const fullReference = String(payload.requestId || response.headers.get('X-Request-ID') || response.headers.get('x-vercel-id') || '');
    const reference = fullReference ? fullReference.replace(/[^a-z0-9]/gi, '').slice(0, 8).toUpperCase() : '';
    // Sem corpo da API (página de erro da plataforma, função que estourou o
    // tempo): em vez de "Falha 504.", o que aconteceu e o que fazer. Em escrita,
    // 502/504 não dizem se a operação chegou a ser registrada.
    const gateway = !payload.error && [502, 503, 504].includes(response.status);
    const fallback = gateway
      ? (writing && response.status !== 503
        ? 'O servidor não confirmou a operação: não foi possível saber se ela foi registrada. Recarregue a página e confira antes de repetir.'
        : 'O serviço está temporariamente indisponível. Tente novamente em instantes.')
      : `Falha ${response.status}.`;
    // 429: limite legítimo. A espera vem de Retry-After quando o servidor a
    // informa; a interface nunca repete sozinha e não contorna o limite.
    const retryAfter = response.status === 429 ? retryAfterSeconds(response.headers.get('Retry-After')) : null;
    const message = response.status === 401 ? (writing ? SESSION_EXPIRED_WRITE : 'Sessão expirada ou ausente.')
      : response.status === 403 ? (payload.error || 'Acesso negado para esta organização.')
        : response.status === 429 ? `Muitas requisições em pouco tempo (limite de segurança da conta). ${retryAfter ? `Tente de novo em ${waitLabel(retryAfter)}.` : 'Aguarde um minuto antes de tentar de novo.'}${writing ? ' Nada foi registrado.' : ''}`
          : `${payload.error || fallback}${reference ? ` Referência para o suporte: ${reference}.` : ''}`;
    const error = new Error(message);
    error.status = response.status;
    if (payload.existing) error.existing = payload.existing;
    error.code = payload.code || (response.status === 429 ? 'rate_limited' : response.status === 401 ? 'session_expired' : undefined);
    if (response.status === 429) error.retryAfter = retryAfter || 60;
    if (fullReference) error.reference = reference;
    throw error;
  },
  /** Envia o arquivo direto ao Storage pela URL assinada de curta duração. */
  async putFile(url, file) {
    if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/storage\/v1\/object\/upload\/sign\//.test(String(url))) throw new Error('Endereço de envio inválido.');
    const response = await fetch(url, { method: 'PUT', headers: { 'Content-Type': file.type, 'x-upsert': 'false' }, body: file });
    if (!response.ok) { const error = new Error('O envio do arquivo falhou. Verifique a conexão e tente de novo.'); error.status = response.status; throw error; }
  }
};

async function createTransport() {
  if (!demoPage) return httpTransport;
  if (!DEMO_BUILD) return null;
  // Os dois módulos são independentes: baixar em paralelo evita uma cascata
  // de imports no primeiro acesso, especialmente no WebKit.
  const [{ createDemoEngine }, { withLocalFirst }] = await Promise.all([
    import('./demo/engine.js'),
    import('./demo/workspace/platform/local-first.js')
  ]);
  return withLocalFirst(createDemoEngine({ latency: 140 }));
}

// Camada de experiência da demonstração (laboratório de UX): mesma trava do
// motor — só em página /demo de build demonstrativo. Em produção nem entra no
// pacote; as telas reais continuam exatamente como são.
let workspace = null;
async function loadWorkspace() {
  if (!demoPage || !DEMO_BUILD) return null;
  return import('./demo/workspace/index.js');
}

// ------------------------------------------------------------------ ctx
function createContext(transport) {
  const base = demoPage ? '/demo' : '';
  const ctx = {
    mode: transport?.mode || 'real', transport, audience, view, base,
    organization: null, organizations: [], viewer: null, members: [], data: {}, persona: null, weights: {},
    href(path) {
      const value = String(path || '');
      if (!base || !value.startsWith('/') || value.startsWith(base + '/')) return value;
      return /^\/(finance|provider)\//.test(value) ? base + value : value;
    },
    api(path, options) {
      if (!navigator.onLine && options?.method && options.method !== 'GET' && ctx.mode === 'real') {
        const error = new Error('Sem conexão. Nada foi enviado; tente de novo quando a rede voltar.');
        error.status = 0;
        return Promise.reject(error);
      }
      const reading = !options?.method || options.method === 'GET';
      // Leituras de abertura já trazidas por loadOpening: cada uma serve uma vez, e qualquer escrita as descarta.
      if (!reading) ctx.opening = null;
      const ready = reading && ctx.opening?.get(path);
      if (ready) { ctx.opening.delete(path); return Promise.resolve(ready); }
      return transport.request(path, options);
    },
    // Organização ativa já codificada para query string, lida na hora da chamada
    // (troca de organização nunca reaproveita o valor anterior).
    get orgId() { return encodeURIComponent(ctx.organization.id); },
    // Escrita JSON: mesmo caminho de ctx.api (offline, transporte, erros).
    send(path, body, method = 'POST') { return ctx.api(path, { method, body: JSON.stringify(body) }); },
    putFile(url, file) { return transport.putFile(url, file); },
    can(permission) {
      return canRole(ctx.viewer?.role, permission);
    },
    approvalsPromise: null,
    loadApprovals() {
      if (ctx.audience !== 'company' || !ctx.organization) return Promise.resolve([]);
      // Falha de leitura não é "nenhuma aprovação": quem consome consulta
      // approvalsError antes de dizer que não há pendência ou de liberar decisão.
      if (!ctx.approvalsPromise) {
        ctx.approvalsError = null;
        ctx.approvalsPage = null; ctx.approvalsCoverage = null;
        ctx.approvalsPromise = ctx.api(`approvals?organization_id=${ctx.orgId}`).then((result) => {
          ctx.approvalsPage = result.page || null; ctx.approvalsCoverage = result.coverage || null;
          return result.rows || [];
        }).catch((error) => { ctx.approvalsError = error; return []; });
      }
      return ctx.approvalsPromise;
    },
    header: setHeader,
    reload: () => render({ refresh: true }),
    rerender: (options) => render(options),
    // Troca de persona só existe no sandbox legado (build demonstrativo).
    switchPersona: DEMO_BUILD ? async (key) => {
      transport.setPersona(key);
      const persona = transport.persona();
      const stay = persona.audience === audience && audience === 'company' && view !== 'newRfq';
      // Na camada de experiência a troca é instantânea: mesma página, novo papel.
      if (stay && workspace) {
        await render({ refresh: true, rebuildShell: true });
        toast(`Visualizando como ${persona.name} (${persona.title}).`, 'info');
        return;
      }
      toast(`Visualizando como ${persona.name} (${persona.title}).`, 'info');
      const target = homePath(persona.audience, ctx.mode);
      // Mesma página: recarrega (mudar só a âncora não recarregaria o conteúdo).
      setTimeout(() => (stay ? location.reload() : location.assign(ctx.href(target))), 250);
    } : null
  };
  return ctx;
}

function setHeader({ title = null, subtitle = null, crumbs = null, meta = null, actions = null } = {}) {
  const head = document.querySelector('.page-head');
  if (!head) return;
  const h1 = head.querySelector('h1');
  if (title && h1) h1.textContent = title;
  const lede = head.querySelector('.lede');
  if (lede) { lede.textContent = subtitle || ''; lede.hidden = !subtitle; }
  head.querySelector('.page-meta')?.replaceChildren(...(meta || []).filter(Boolean));
  // Seletor de recorte à parte dos botões: no celular ele ocupa a linha e os botões seguem numa faixa única, com a ação
  // principal na frente. No computador a faixa não existe como caixa e tudo fica lado a lado.
  const parts = (actions || []).filter(Boolean);
  const scope = parts.filter((node) => node.matches?.('select')), rest = parts.filter((node) => !scope.includes(node));
  if (matchMedia('(max-width:759px)').matches) rest.sort((a, b) => Number(b.matches?.('.btn-primary') ?? false) - Number(a.matches?.('.btn-primary') ?? false));
  head.querySelector('.page-actions')?.replaceChildren(...scope, ...(rest.length ? [el('div', { class: 'page-strip' }, rest)] : []));
  head.removeAttribute('data-reserve');
  const crumbsNode = document.querySelector('#breadcrumbs');
  if (crumbsNode) {
    crumbsNode.replaceChildren();
    // Sem trilha própria, a página mostra a área do menu: a pessoa sempre sabe onde está.
    const area = crumbs?.length ? null : locate(audience, view, demoPage ? 'demo' : 'real')?.areaLabel;
    if (area) crumbsNode.append(el('ol', { class: 'crumbs', 'aria-label': 'Você está em' }, el('li', {}, el('span', { class: 'crumb-area', text: area }))));
    if (crumbs?.length) {
      const list = el('ol', { class: 'crumbs', 'aria-label': 'Você está em' });
      crumbs.forEach((crumb, index) => {
        if (index) list.append(el('li', { class: 'crumb-sep', 'aria-hidden': 'true' }, icon('chevronRight', { size: 12 })));
        list.append(el('li', {}, crumb.href ? el('a', { href: crumb.href, text: crumb.label }) : el('span', { 'aria-current': 'page', text: crumb.label })));
      });
      crumbsNode.append(list);
    }
  }
}

// ---------------------------------------------------------- dados
/**
 * Abertura do espaço da empresa numa ida só ao servidor (finance-workspace.mjs). As respostas ficam à espera das leituras
 * que a tela já faz (organizações, visão geral, membros, avisos, entidades) e somem no primeiro uso, na primeira escrita
 * ou ao recarregar: não é cache. Servidor que ainda não tem a rota, ou parte que falhou: a tela lê rota por rota.
 */
async function loadOpening(ctx) {
  ctx.opening = null;
  if (audience !== 'company' || ctx.mode !== 'real') return;
  let remembered = '';
  try { remembered = sessionStorage.getItem('arandu-finance-org') || ''; } catch { /* sem memória */ }
  const params = new URLSearchParams({ ...(remembered ? { organization_id: remembered } : {}), ...(view === 'rfqs' ? { without: 'overview' } : {}) });
  let result;
  try { result = await ctx.transport.request(`workspace?${params}`); } catch (error) { if ([0, 401, 403, 429].includes(error.status)) throw error; return; }
  if (!Array.isArray(result?.organizations?.rows)) return;
  ctx.opening = new Map([['organizations', result.organizations],
    ...Object.entries(result.parts || {}).map(([part, body]) => [`${part}?organization_id=${encodeURIComponent(result.organization_id)}`, body])]);
}

async function loadSession(ctx) {
  await loadOpening(ctx);
  const listing = await ctx.api('organizations');
  const organizations = listing.rows || [];
  // Ambiente declarado pelo servidor (ARANDU_ENV=demo): só muda o selo da barra.
  ctx.environment = listing.environment || null;
  ctx.capabilities = listing.capabilities || {};
  const kind = audience === 'provider' ? 'PROVIDER' : 'BUYER';
  ctx.organizations = organizations.filter((organization) => organization.kind === kind);
  if (!ctx.organizations.length) {
    // Conta só do outro lado (ex.: provedor que entrou por /login.html): leva ao
    // espaço certo em vez de sugerir criar uma organização do tipo errado.
    const other = organizations.some((organization) => organization.kind === (kind === 'BUYER' ? 'PROVIDER' : 'BUYER'));
    if (other && !demoPage && !PUBLIC_WHEN_SIGNED_OUT.has(view)) return { empty: true, redirect: homePath(kind === 'BUYER' ? 'provider' : 'company', demoPage ? 'demo' : 'real') };
    return { empty: true };
  }
  let remembered = '';
  try { remembered = sessionStorage.getItem('arandu-finance-org') || ''; } catch { remembered = ''; }
  ctx.organization = ctx.organizations.find((organization) => organization.id === remembered) || ctx.organizations[0];
  if (demoPage) ctx.persona = ctx.transport.persona();
  if (audience === 'provider') {
    const result = await ctx.api(`assignments?organization_id=${ctx.orgId}${view === 'providerRfqs' && ctx.capabilities.operational_pagination ? '&paged=1&limit=25' : ''}`);
    ctx.data = { assignments: result.rows || [], pending_invites: result.pending_invites || [], assignment_page: result.page || null, assignment_coverage: result.coverage || null };
    if (ctx.persona) {
      ctx.viewer = { id: ctx.persona.user, name: ctx.persona.name, title: ctx.persona.title, role: ctx.persona.role };
    } else {
      // Nome e cargo de quem está no portal (sem e-mail), como no espaço da empresa.
      const members = await ctx.api(`members?organization_id=${ctx.orgId}`).catch(() => ({ rows: [], viewer_id: null }));
      const me = (members.rows || []).find((member) => member.user_id === members.viewer_id);
      ctx.viewer = { id: members.viewer_id || null, role: me?.role || 'provider_user', name: me?.display_name || null, title: me?.title || null };
    }
    return {};
  }
  const [overview, members] = await Promise.all([
    view === 'rfqs' && ctx.capabilities.operational_pagination
      ? Promise.resolve({ organization: ctx.organization, rfqs: [], contracts: [], tasks: [] })
      : ctx.api(`overview?organization_id=${ctx.orgId}`),
    // Sem a lista de membros não se sabe o papel de quem entra: mostrar a tela
    // como se a pessoa não pudesse nada seria uma falsa "falta de permissão".
    ctx.api(`members?organization_id=${ctx.orgId}`)
  ]);
  ctx.data = overview;
  ctx.organization = { ...ctx.organization, ...(overview.organization || {}) };
  ctx.members = members.rows || [];
  const me = ctx.members.find((member) => member.user_id === members.viewer_id);
  ctx.viewer = { id: members.viewer_id, role: me?.role || null, name: me?.display_name || ctx.persona?.name || null, title: me?.title || ctx.persona?.title || null, roleLabel: ROLE_LABELS[me?.role] };
  return {};
}

function counts(ctx) {
  if (audience === 'provider') {
    const rows = ctx.data.assignments || [];
    return { providerRfqs: rows.filter((row) => ['open', 'collecting'].includes(row.rfq_status) && (!row.version || row.rfq_revision > (row.submitted_rfq_revision || 0))).length || null,
      providerHome: (ctx.data.pending_invites || []).length || null };
  }
  const rfqs = ctx.data.rfqs || [];
  const contractsInWindow = (ctx.data.contracts || []).filter((row) => row.status === 'active' && needsRenewalAttention(row)).length;
  return { rfqs: rfqs.filter((rfq) => ['open', 'collecting', 'comparing'].includes(rfq.status)).length || null, contracts: contractsInWindow || null,
    // Fila de quem lê: as dela (atribuídas ou de um registro pelo qual responde) e, para quem pode concluir (mesma regra de
    // TASK_EDITORS/fin_task_edit), as sem responsável. Leitor não recebe pendência que não executa.
    tasks: (ctx.data.tasks || []).filter((task) => taskOwnerId(task) === ctx.viewer?.id || (!taskOwnerId(task) && ['admin', 'finance_manager', 'analyst'].includes(ctx.viewer?.role))).length || null };
}

// ------------------------------------------------------------ estados
function signedOutView(ctx, error) {
  const denied = error?.status === 403;
  ctx.header({ subtitle: null });
  // Depois de entrar, volta à página aberta (link compartilhado, nova aba), não ao Início.
  const here = `${location.pathname}${location.search}`;
  const destination = /^\/(?:provider|finance)\/[a-z-]+\.html(?:\?[A-Za-z0-9_.~%=&-]{1,300})?$/.test(here) ? here
    : homePath(audience, ctx.mode);
  return el('div', { class: 'gate' }, [
    el('span', { class: 'gate-icon' }, icon(denied ? 'lock' : 'shield', { size: 22 })),
    el('h2', { class: 'gate-title', text: denied ? 'Acesso negado' : 'Entre para usar o portal' }),
    el('p', { class: 'gate-text', text: denied ? 'Esta conta não é membro da organização solicitada. Peça um convite ao administrador da empresa.'
      : 'Os dados do procurement financeiro exigem sessão autenticada. Entre na sua conta para carregar organizações, solicitações e propostas.' }),
    el('div', { class: 'gate-actions' }, [
      linkButton('Entrar na conta', `/login.html?next=${encodeURIComponent(destination)}`, { variant: 'primary', iconName: 'arrowRight' }),
      DEMO_BUILD ? linkButton('Explorar a demonstração', '/demo/index.html', { iconName: 'sparkles' }) : null
    ].filter(Boolean))
  ]);
}

function createOrganizationView(ctx) {
  const buyer = audience !== 'provider';
  ctx.header({ subtitle: null });
  const form = el('form', { id: 'create-organization-form', class: 'stack' });
  const name = el('input', { name: 'legal_name', required: true, minlength: '2', maxlength: '200', 'aria-label': 'Razão social' });
  const submit = el('button', { type: 'submit', class: 'btn btn-primary' }, el('span', { class: 'btn-label', text: 'Criar organização' }));
  // As telas de dívida leem uma empresa por vez. No caso comum é a mesma que está sendo criada: um só passo cadastra as duas.
  const company = buyer ? el('input', { type: 'checkbox', name: 'company', checked: true }) : null;
  form.append(...[el('label', { class: 'field' }, [el('span', { class: 'field-label', text: buyer ? 'Razão social da empresa' : 'Razão social da instituição' }), name]),
    company ? el('label', { class: 'check-row' }, [company, el('span', { text: 'As dívidas e os contratos são desta empresa. Desmarque se são de outras empresas do grupo.' })]) : null, submit].filter(Boolean));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    submit.disabled = true;
    try {
      const result = await ctx.send('organizations', { legal_name: name.value, country: 'BR', kind: buyer ? 'BUYER' : 'PROVIDER' });
      try { sessionStorage.setItem('arandu-finance-org', result.id); } catch { /* sem memória */ }
      // Se só a empresa falhar, a organização já existe: a tela segue e cada leitura de dívida oferece o cadastro de novo.
      const missed = company?.checked ? await ctx.send('entities', { organization_id: result.id, kind: 'legal_entity', legal_name: name.value.trim(), country: 'BR', currency: 'BRL' }).then(() => false, () => true) : false;
      toast(missed ? 'Organização criada. A empresa ainda não foi cadastrada: faça isso nos primeiros passos.' : 'Organização criada. Você é o administrador dela.', missed ? 'info' : undefined);
      render({ refresh: true });
    } catch (error) {
      toast(/pilot access/i.test(error.message) ? 'Esta conta ainda não está liberada para o piloto. Peça ao responsável do Arandu para incluir o seu e-mail.' : error.message, 'error');
      submit.disabled = false;
    }
  });
  return el('div', { class: 'gate', id: 'create-organization' }, [
    el('span', { class: 'gate-icon' }, icon('building', { size: 22 })),
    el('h2', { class: 'gate-title', text: buyer ? 'Crie a organização da sua empresa' : 'Comece criando a organização da sua instituição' }),
    el('p', { class: 'gate-text', text: buyer ? 'A organização agrupa pessoas, solicitações e contratos. Quem cria vira administrador. Se você recebeu um convite para a equipe de uma empresa, abra o link dele em vez de criar outra.' : 'O convite é vinculado a uma organização provedora. Crie a sua para poder aceitar.' }),
    form
  ]);
}

// ---------------------------------------------------------- render
let shellReady = false;
let bellApi = null;
let turn = 0;
let typing = null;
async function render({ refresh = false, rebuildShell = false } = {}) {
  const ctx = window.__aranduCtx;
  const mine = ++turn;
  if (refresh) typing ??= keepTyping(root);
  // Reler é reler tudo: empresa cadastrada ou arquivada agora aparece sem recarregar a página.
  if (refresh) { ctx.approvalsPromise = null; ctx.entitiesPromise = null; }
  if (ctx.entitiesError) { ctx.entitiesPromise = null; ctx.entitiesError = null; }
  if (!refresh && view !== 'boundaries') root.replaceChildren(loading());
  let session = null;
  let failure = null;
  try { session = await loadSession(ctx); } catch (error) { failure = error; }
  if (session?.redirect) { location.replace(session.redirect); return; }

  if (!shellReady || rebuildShell) {
    if (!workspace) renderDemoBanner(ctx);
    const { searchButton, bell } = renderTopbar(ctx);
    if (!failure && !session?.empty) {
      if (!workspace) installCommandCenter(ctx, searchButton);
      if (!shellReady) installRecordPanels(ctx);
      bellApi = installNotificationCenter(ctx, bell);
      ctx.refreshBell = () => bellApi?.refresh();
    }
    workspace?.installShell(ctx);
    // Conta ainda sem organização não recebe busca, avisos nem painéis: eles entram na leitura seguinte, já com a organização criada.
    shellReady = !session?.empty;
  } else bellApi?.refresh();
  const navCounts = failure || session?.empty ? {} : counts(ctx);
  renderSidebar(ctx, navCounts);
  workspace?.decorateSidebar(ctx, navCounts);
  if (!failure && !session?.empty) renderMobileNav(ctx, navCounts);
  document.body.classList.toggle('is-signed-out', Boolean(failure));

  let node;
  try {
    if (failure && failure.status !== 401 && failure.status !== 403) node = errorState({ title: 'Não foi possível carregar o portal', error: failure, onRetry: () => render() });
    else if (failure && PUBLIC_WHEN_SIGNED_OUT.has(view)) { ctx.signedOut = true; node = await VIEWS[view](ctx); }
    else if (failure) node = signedOutView(ctx, failure);
    else if (session?.empty) node = PUBLIC_WHEN_SIGNED_OUT.has(view) || ORGANIZATION_OPTIONAL.has(view) ? await VIEWS[view](ctx) : createOrganizationView(ctx);
    else node = await VIEWS[view](ctx);
  } catch (error) {
    node = errorState({ title: 'Esta tela não pôde ser exibida', error, onRetry: () => render({ refresh: true }) });
  }
  // Uma releitura mais nova já começou: ela é quem troca a tela, com os dados mais recentes.
  if (mine !== turn) return;
  if (node) {
    typing?.before();
    root.replaceChildren(node);
    showReturn(ctx, mine);
    if (ctx.data.coverage?.possibly_incomplete) root.prepend(el('p', { class: 'muted', role: 'note', text: 'Este resumo tem cobertura limitada. Contagens e indicadores consideram apenas os registros carregados. Consulte as listas e os detalhes para conferir o contexto completo.' }));
  }
  // Lista de empresas que não foi lida: a tela que não depende dela continua, mas diz que falta. Alguma leitura termina depois da tela.
  ctx.entitiesPromise?.then(() => {
    if (mine !== turn || !ctx.entitiesError || root.querySelector('[data-entities-failed]')) return;
    root.prepend(el('p', { class: 'callout callout-warning compact', role: 'alert', 'data-entities-failed': '' }, [icon('alert', { size: 14 }),
      el('span', {}, [el('span', { text: 'A lista de empresas do grupo não carregou: os registros aparecem sem a empresa e sem esse filtro. ' }),
        el('button', { type: 'button', class: 'link-button', text: 'Ler de novo', onclick: () => render() })])]));
  });
  typing?.after();
  typing = null;
  root.setAttribute('aria-busy', 'false');
  workspace?.afterRender(ctx, { failure });
  focusDeepLink();
  openRequestedAction();
}

// Quem saiu de um estudo (Central, Cenários, Twin, Investigações) para completar um registro vê o caminho de volta. O módulo só é baixado quando há um.
function showReturn(ctx, mine) {
  let kept = null;
  try { kept = sessionStorage.getItem('arandu-volta'); } catch { /* sem armazenamento */ }
  if (kept) import('./src/views/return-point.js').then((m) => { const strip = mine === turn ? m.returnStrip(ctx) : null; if (strip) root.prepend(strip); }).catch(() => {});
}

// Intake por objetivo: `?acao=` abre o formulário do fluxo de destino uma vez
// (lista fechada em lib/finance/intent-actions.mjs; sem botão — sem permissão — nada acontece).
function openRequestedAction() {
  const action = requestedAction(location.search);
  if (!action) return;
  const url = new URL(location.href);
  url.searchParams.delete('acao');
  history.replaceState(null, '', url.pathname + url.search + url.hash);
  document.querySelector(`#main [data-intent="${action}"]`)?.click();
}

// Link direto para um item (busca, notificação, e-mail): leva o foco até ele,
// mesmo quando a lista chega depois da tela.
const DEEP_LINK = /^#(provider|task|contract|proposal|comment|document)-[0-9a-f-]{36}$/;
function focusDeepLink() {
  if (!DEEP_LINK.test(location.hash)) return;
  let tries = 0;
  const attempt = () => {
    const target = document.getElementById(location.hash.slice(1));
    if (!target) { if (++tries < 20) setTimeout(attempt, 100); return; }
    target.classList.add('highlighted');
    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
    target.scrollIntoView({ block: 'center' });
    target.focus({ preventScroll: true });
  };
  attempt();
}

async function boot() {
  // Telas exclusivas da demo (Work OS) só existem depois que a camada da demo carrega.
  if (!root || (!VIEWS[view] && !demoPage)) return;
  root.setAttribute('aria-busy', 'true');
  // Só a tela atual: sobrepor download/parse ao transporte e à sessão, sem
  // carregar todas as telas. Uma falha continua sendo exibida pelo render.
  VIEWS[view]?.preload?.().catch(() => {});
  // A camada da demo e seu transporte são independentes. Ambas preservam a
  // trava de build/página, e o portal real não importa nenhum módulo da demo.
  const [transport, loadedWorkspace] = await Promise.all([createTransport(), loadWorkspace()]);
  if (!transport) {
    // Página de demonstração servida por um build que não a habilita: falha
    // fechada, sem motor, sem dado fictício e sem acesso ao servidor.
    root.replaceChildren(emptyState({ title: 'Demonstração indisponível neste ambiente', text: 'Este ambiente não publica a demonstração interativa. Use o portal com a sua conta.', iconName: 'lock',
      action: linkButton('Entrar na conta', '/login.html', { variant: 'primary' }) }));
    return;
  }
  const ctx = createContext(transport);
  window.__aranduCtx = ctx;
  workspace = loadedWorkspace;
  if (workspace) {
    VIEWS.dashboard = VIEWS.home = workspace.dashboard;
    Object.assign(VIEWS, workspace.views || {});
    ctx.demoSettings = workspace.settingsSection(ctx);
  }
  if (!VIEWS[view]) return;
  await render();
  installConnectivityNotice(ctx, { onRefresh: () => render({ refresh: true }) });
  if ((__ARANDU_DEMO__ && ctx.mode === 'demo') && transport.recovered?.()) toast('O estado salvo da demonstração era inválido ou de outra versão e foi restaurado para o conjunto inicial.', 'info');
  if ((__ARANDU_DEMO__ && ctx.mode === 'demo') && !transport.persistent?.()) toast('Este navegador não permite guardar dados locais: a demonstração funciona, mas não sobrevive a recarregar a página.', 'info');
}

window.addEventListener('pageshow', (event) => { if (event.persisted && window.__aranduCtx) render({ refresh: true }); });
boot().catch((error) => {
  root?.replaceChildren(errorState({ title: 'Não foi possível carregar o portal', error, onRetry: () => location.reload() }));
});

