// Arquitetura de informação do workspace (docs/ARANDU_PRODUCT_CONVERGENCE.md §3,
// Design Constitution §7). Fonte ÚNICA do menu: a casca estática gerada por
// scripts/generate-finance-pages.mjs e o menu montado em runtime por
// finance/src/shell.js leem esta lista. Seis áreas seguem o ciclo econômico
// (entender → investigar → simular → agir → governar); a sétima, secundária e
// recolhida por padrão, guarda as ferramentas operacionais de procurement, que
// uma missão pode acionar. Nenhuma rota muda; deep links continuam valendo.
//
// sandboxExcluded: presente em todo build real; só não é espelhada no sandbox
// legado /demo, cujo motor no navegador está congelado.
// mobileOnly: entra na folha "Mais" do celular, não na barra lateral (o sino
// já dá acesso às notificações no desktop).
// secondary: área recolhida por padrão; não compete com as seis áreas principais.

export const COMPANY_AREAS = Object.freeze([
  {
    key: 'central', label: 'Central econômica', hint: 'O que mudou, o que importa e o que pede decisão',
    items: [
      { key: 'economicCenter', label: 'Central econômica', short: 'Central', path: '/finance/economic-center.html', icon: 'sparkles', sandboxExcluded: true, views: ['economicCenter', 'economicReport', 'financialCalendar'] },
      { key: 'dashboard', label: 'Painel da equipe', short: 'Painel', path: '/finance/dashboard.html', icon: 'home' },
      { key: 'notifications', label: 'Notificações', path: '/finance/notifications.html', icon: 'bell', mobileOnly: true }
    ]
  },
  {
    key: 'twin', label: 'Digital Twin', hint: 'Entidades, dívida, contratos, garantias, contrapartes e custos observados',
    items: [
      { key: 'economicTwin', label: 'Visão do Twin', short: 'Twin', path: '/finance/twin.html', icon: 'layers', views: ['dataQuality'], sandboxExcluded: true },
      { key: 'portfolio', label: 'Carteira de dívida', short: 'Carteira', path: '/finance/portfolio.html', icon: 'layers' },
      { key: 'contracts', label: 'Contratos', short: 'Contratos', hint: 'Contratos e renovações', path: '/finance/contracts.html', icon: 'briefcase' },
      { key: 'covenants', label: 'Covenants', path: '/finance/covenants.html', icon: 'calendar', sandboxExcluded: true },
      { key: 'providers', label: 'Contrapartes', path: '/finance/providers.html', icon: 'building' },
      { key: 'fees', label: 'Tarifas observadas', path: '/finance/fees.html', icon: 'scale' },
      { key: 'spend', label: 'Custos financeiros', path: '/finance/spend.html', icon: 'layers', sandboxExcluded: true }
    ]
  },
  {
    key: 'investigations', label: 'Investigações', hint: 'Análises persistentes com plano, premissas, fontes e lacunas',
    items: [
      { key: 'economicInvestigations', label: 'Investigações', path: '/finance/investigations.html', icon: 'file', sandboxExcluded: true },
      { key: 'opportunities', label: 'Sinais da empresa', path: '/finance/opportunities.html', icon: 'flag' }
    ]
  },
  {
    key: 'scenarios', label: 'Cenários', hint: 'Choques no CDI, sensibilidades e premissas declaradas',
    items: [
      { key: 'economicImpact', label: 'Cenários e impacto', short: 'Cenários', path: '/finance/economic-impact.html', icon: 'layers', sandboxExcluded: true }
    ]
  },
  {
    key: 'missions', label: 'Missões', hint: 'Propostas de ação, decisões, execução autorizada e verificação',
    items: [
      { key: 'economicMissions', label: 'Missões', path: '/finance/missions.html', icon: 'flag', sandboxExcluded: true },
      { key: 'approvals', label: 'Aprovações', path: '/finance/approvals.html', icon: 'checkCircle' },
      { key: 'tasks', label: 'Tarefas', path: '/finance/tasks.html', icon: 'tasks' }
    ]
  },
  {
    key: 'data', label: 'Dados e governança', hint: 'Documentos, fatos, perfil da empresa, políticas e equipe',
    items: [
      { key: 'extractions', label: 'Documentos e fatos', path: '/finance/extractions.html', icon: 'file', sandboxExcluded: true },
      { key: 'passport', label: 'Perfil financeiro', path: '/finance/passport.html', icon: 'shield' },
      { key: 'settings', label: 'Configurações', path: '/finance/settings.html', icon: 'settings' }
    ]
  },
  {
    key: 'operations', label: 'Operações financeiras', secondary: true,
    hint: 'Ferramentas de execução: solicitar condições a instituições, comparar propostas e implantar',
    items: [
      { key: 'rfqs', label: 'Solicitações', path: '/finance/rfqs.html', icon: 'file', views: ['rfqs', 'rfq', 'newRfq'] },
      { key: 'proposals', label: 'Propostas', path: '/finance/proposals.html', icon: 'inbox' },
      { key: 'implementations', label: 'Implantação', path: '/finance/implementations.html', icon: 'tasks', sandboxExcluded: true },
      { key: 'qualifications', label: 'Qualificação', path: '/finance/qualifications.html', icon: 'checkCircle', sandboxExcluded: true },
      { key: 'performance', label: 'Performance', path: '/finance/performance.html', icon: 'scale', sandboxExcluded: true },
      { key: 'value', label: 'Valor e savings', path: '/finance/value.html', icon: 'layers' }
    ]
  }
]);

/** As seis áreas do ciclo econômico (sem a área secundária de operações). */
export const PRIMARY_AREAS = Object.freeze(COMPANY_AREAS.filter((area) => !area.secondary));

/** Destinos da barra inferior do celular: os quatro primeiros presentes no modo (o sandbox /demo não tem as páginas econômicas). */
const MOBILE_TAB_ORDER = { company: ['economicCenter', 'portfolio', 'economicMissions', 'approvals', 'dashboard', 'contracts'], provider: ['providerHome', 'providerRfqs', 'providerInvite'] };
export function mobileTabs(audience, mode = 'real') {
  const keys = new Set(navItems(audience, mode).map((item) => item.key));
  return MOBILE_TAB_ORDER[audience === 'provider' ? 'provider' : 'company'].filter((key) => keys.has(key)).slice(0, 4);
}

export const PROVIDER_AREAS = Object.freeze([
  {
    key: 'provider', label: 'Portal da instituição', hint: 'Convites e propostas da sua instituição',
    items: [
      { key: 'providerHome', label: 'Início', path: '/provider/index.html', icon: 'home' },
      { key: 'providerRfqs', label: 'Oportunidades', path: '/provider/rfqs.html', icon: 'inbox', views: ['providerRfqs', 'providerProposal'] },
      { key: 'providerInvite', label: 'Código de convite', path: '/provider/invite.html', icon: 'send' }
    ]
  }
]);

/** Áreas visíveis para o público e o modo (o sandbox /demo não espelha páginas excluídas). */
export function areasFor(audience, mode = 'real') {
  const areas = audience === 'provider' ? PROVIDER_AREAS : COMPANY_AREAS;
  return areas
    .map((area) => ({ ...area, items: area.items.filter((item) => !(mode === 'demo' && item.sandboxExcluded)) }))
    .filter((area) => area.items.length);
}

/**
 * Página de entrada de cada público. A empresa entra pela Central econômica: o que aconteceu, o que pede decisão e o
 * que já foi feito. Onde a Central não existe (sandbox legado /demo), entra pelo Painel da equipe.
 */
export function homePath(audience, mode = 'real') {
  if (audience === 'provider') return '/provider/index.html';
  return mode === 'demo' ? '/finance/dashboard.html' : '/finance/economic-center.html';
}

/** Lista plana na ordem do menu (busca, folha "Mais", contagens). */
export function navItems(audience, mode = 'real') {
  return areasFor(audience, mode).flatMap((area) => area.items.map((item) => ({ ...item, area: area.key, areaLabel: area.label })));
}

/** Área e item ativos para uma view (inclusive views internas como `rfq`). */
export function locate(audience, view, mode = 'real') {
  const target = view === 'home' ? (audience === 'provider' ? 'providerHome' : 'dashboard') : view;
  return navItems(audience, mode).find((item) => item.key === target || item.views?.includes(target)) || null;
}
