#!/usr/bin/env node
// Gera as páginas-casca do espaço financeiro a partir de uma única
// especificação: portal real (`/finance`, `/provider`) e o espelho da
// demonstração (`/demo/...`). Com `--check`, falha se algum arquivo publicado
// divergir do que seria gerado — assim navegação e rótulos não se desalinham.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';

import { areasFor } from '../lib/finance/navigation.mjs';

// Menu: fonte única em lib/finance/navigation.mjs (também lida pelo shell em runtime).
const BRAND_MARK = '<svg class="brand-mark" viewBox="0 0 32 32" aria-hidden="true"><rect class="brand-mark-bg" width="32" height="32" rx="7"/><path class="brand-mark-a" d="M9.5 23 16 9.5 22.5 23"/><path class="brand-mark-bar" d="M12.2 18.4h7.6"/></svg>';

// Telas que trazem botões no cabeçalho (e seletor de recorte): a casca guarda a altura deles no celular e o conteúdo não desce
// quando chegam. A tela tira a reserva ao montar o próprio cabeçalho.
const RESERVE = { dashboard: 'acoes', contracts: 'recorte', portfolio: 'recorte', providers: 'acoes', covenants: 'acoes', spend: 'acoes', fees: 'acoes', value: 'acoes', extractions: 'acoes', qualifications: 'acoes', implementations: 'acoes', performance: 'acoes', economicImpact: 'acoes', rfqs: 'acoes' };

export const PAGES = [
  { path: 'finance/spend.html', view: 'spend', audience: 'company', title: 'Custos financeiros', h1: 'Custos financeiros', description: 'O que foi pago por componente, contra o cronograma e contra o período anterior.', subtitle: 'O que foi pago por componente, contra o cronograma e contra o período anterior.', sandboxExcluded: true },
  { path: 'finance/performance.html', view: 'performance', audience: 'company', title: 'Performance da instituição', h1: 'Performance da instituição', description: 'Metas da empresa, fontes, cobertura e revisão independente.', subtitle: 'Metas da empresa, fontes, cobertura e revisão independente.', sandboxExcluded: true },
  { path: 'finance/covenants.html', view: 'covenants', audience: 'company', title: 'Covenants e obrigações', h1: 'Covenants e obrigações', description: 'Medições, prazos e evidência com revisão humana independente.', subtitle: 'O medido contra o limite de cada cláusula, o próximo prazo e o que falta fazer.', sandboxExcluded: true },
  { path: 'finance/implementations.html', view: 'implementations', audience: 'company', title: 'Implantação dos contratos', h1: 'Implantação dos contratos', description: 'Marcos, responsáveis, prazos e aceite humano da entrada em operação.', subtitle: 'Responsáveis, prazos, dependências, evidência e aceite humano da entrada em operação.', sandboxExcluded: true },
  { path: 'finance/index.html', view: 'dashboard', audience: 'company', title: 'Painel', h1: 'Painel', description: 'O que precisa da atenção da equipe financeira.' },
  { path: 'finance/dashboard.html', view: 'dashboard', audience: 'company', title: 'Painel', h1: 'Painel', description: 'Aprovações, prazos, renovações e tarefas da equipe financeira.' },
  { path: 'finance/rfqs.html', view: 'rfqs', audience: 'company', title: 'Solicitações', h1: 'Solicitações', description: 'Solicitações de crédito empresarial e adquirência com status, prazo e respostas.', subtitle: 'Todas as concorrências de crédito e adquirência da empresa.' },
  { path: 'finance/new-rfq.html', view: 'newRfq', audience: 'company', title: 'Nova solicitação', h1: 'Nova solicitação', description: 'Estruture uma necessidade financeira em quatro etapas com salvamento automático.', subtitle: 'Quatro etapas. O rascunho é salvo automaticamente enquanto você preenche.' },
  { path: 'finance/rfq.html', view: 'rfq', audience: 'company', title: 'Solicitação', h1: 'Detalhe da solicitação', description: 'Demanda, propostas, comparação factual, aprovações e decisão.' },
  { path: 'finance/approvals.html', view: 'approvals', audience: 'company', title: 'Aprovações', h1: 'Aprovações', description: 'Caixa de aprovação com o contexto completo de cada pedido.', subtitle: 'Decisões que dependem de você e pedidos que você acompanha.' },
  { path: 'finance/proposals.html', view: 'proposals', audience: 'company', title: 'Propostas', h1: 'Propostas recebidas', description: 'Propostas recebidas de provedores, com versão e revisão respondida.', subtitle: 'Respostas das instituições convidadas, com versão, validade e cobertura dos campos pedidos.' },
  { path: 'finance/contracts.html', view: 'contracts', audience: 'company', title: 'Contratos', h1: 'Contratos e renovações', description: 'Ciclo de vida dos contratos: vigência, marcos de renovação e aviso prévio.', subtitle: 'Termos versionados, aditivos, marcos próprios, aviso prévio e próxima ação de cada contrato.' },
  // sandboxExcluded: presente em todo build e ambiente (Oficial, Staging e Demo
  // canônica ARANDU_ENV=demo); só não é espelhada no sandbox legado /demo, cujo
  // motor no navegador está congelado (docs/FINANCIAL_DEPLOYMENT_WORKFLOW.md).
  { path: 'finance/extractions.html', view: 'extractions', audience: 'company', title: 'Documentos e fatos extraídos', h1: 'Documentos e fatos extraídos', description: 'Fatos lidos de propostas, contratos e tabelas de tarifas, com a origem de cada campo e confirmação humana.', subtitle: 'Fatos lidos de propostas, contratos e tabelas, com origem por campo e confirmação humana. Extrair não é decidir.', sandboxExcluded: true },
  { path: 'finance/qualifications.html', view: 'qualifications', audience: 'company', title: 'Qualificação de instituições', h1: 'Qualificação de instituições', description: 'Exigências da empresa, evidências com origem e validade, exceções e a decisão humana sobre cada instituição.', subtitle: 'Exigências da sua empresa, evidências com origem e validade, exceções e decisão humana. Qualificar não é escolher.', sandboxExcluded: true },
  { path: 'finance/opportunities.html', view: 'opportunities', audience: 'company', title: 'Sinais da empresa', h1: 'Sinais da empresa', description: 'Fatos que pedem atenção, com a regra da empresa que disparou, a fonte e uma ação possível para uma pessoa avaliar.', subtitle: 'Fatos que pedem atenção, a regra da sua empresa que disparou, a fonte e uma ação possível para uma pessoa avaliar. Sem ranking e sem decisão automática.' },
  { path: 'finance/fees.html', view: 'fees', audience: 'company', title: 'Tarifas bancárias', h1: 'Tarifas bancárias', description: 'Tarifa contratada versus cobrança observada, com fonte, comparabilidade e revisão humana.', subtitle: 'Tarifa contratada × cobrança observada, com fonte, comparabilidade e revisão humana. Diferença não é acusação nem economia.' },
  { path: 'finance/value.html', view: 'value', audience: 'company', title: 'Valor e savings', h1: 'Valor e savings', description: 'Economia negociada, realizada e custo evitado, com linha de base, método e evidência.', subtitle: 'Quanto a contratação mudou o custo: antes, no contrato e o que foi verificado, com a evidência de cada número.' },
  { path: 'finance/portfolio.html', view: 'portfolio', audience: 'company', title: 'Portfólio financeiro', h1: 'Dívida, limites e garantias', description: 'Facilities, limites aprovados e usados, vencimentos, indexadores, concentração por provedor e garantias, por moeda e com a origem de cada dado.', subtitle: 'Quanto a empresa deve, a quem e até quando, por moeda.' },
  // sandboxExcluded: a leitura chama a API real de impacto; o sandbox legado /demo não a espelha.
  // sandboxExcluded: depende da API do agente e dos motores reais; o sandbox legado /demo não a espelha.
  { path: 'finance/economic-center.html', view: 'economicCenter', audience: 'company', title: 'Central econômica', h1: 'Central econômica', description: 'O que mudou na economia e na empresa, o que pede decisão e o que já foi feito, com fontes e cobertura de cada análise.', subtitle: 'O que precisa de alguém, quanto está em jogo e qual é o próximo passo.', action: 'Relatório executivo', sandboxExcluded: true },
  { path: 'finance/economic-impact.html', view: 'economicImpact', audience: 'company', title: 'Impacto econômico', h1: 'Impacto econômico da dívida', description: 'Quanto juros, inflação, câmbio, EBITDA e condições de crédito mudariam a dívida, com premissas declaradas e a data de coleta de cada dado. Estimativa, não valor contratual.', subtitle: 'Quanto juros, inflação, câmbio e outras hipóteses mudariam a dívida. Estimativa sob premissas declaradas, com a data de coleta de cada dado.', sandboxExcluded: true },
  // sandboxExcluded: as duas áreas leem as APIs reais de investigações e missões; o sandbox legado /demo não as espelha.
  // sandboxExcluded: lê o snapshot real do Twin (economic-twin/di-exposures); o sandbox legado /demo não o espelha.
  { path: 'finance/twin.html', view: 'economicTwin', audience: 'company', title: 'Visão do Twin', h1: 'Visão do Digital Twin', description: 'O que a empresa tem registrado, por entidade e operação, com a origem de cada dado e o que falta para calcular.', subtitle: 'A dívida registrada, o que depende dela e o que falta.', sandboxExcluded: true },
  { path: 'finance/calendar.html', view: 'financialCalendar', audience: 'company', title: 'Calendário financeiro', h1: 'Calendário financeiro', description: 'Parcelas de principal, vencimentos, covenants, contratos, garantias e prazos da equipe na mesma linha do tempo.', subtitle: 'Parcelas, vencimentos, covenants, contratos e prazos da equipe na mesma linha do tempo.', sandboxExcluded: true },
  { path: 'finance/data-quality.html', view: 'dataQuality', audience: 'company', title: 'Qualidade dos dados', h1: 'Qualidade dos dados', description: 'O que falta registrar em cada operação, contrato e covenant, o que isso impede e onde resolver.', subtitle: 'O que falta registrar, o que isso impede e onde resolver.', sandboxExcluded: true },
  { path: 'finance/executive-report.html', view: 'economicReport', audience: 'company', title: 'Relatório executivo', h1: 'Relatório executivo', description: 'Dívida, vencimentos, covenants, custos, decisões e lacunas de registro num documento configurável, montado dos registros da empresa.', subtitle: 'A dívida, os limites, os custos e o que está pendente num documento só. Você escolhe o que entra.', sandboxExcluded: true },
  { path: 'finance/investigations.html', view: 'economicInvestigations', audience: 'company', title: 'Investigações', h1: 'Investigações econômicas', description: 'Análises guardadas etapa por etapa: objetivo, premissas, ferramentas executadas, fontes, lacunas e missões originadas.', subtitle: 'Cada uma guarda premissas, análises, fontes e lacunas. Nada é decidido por ela.', sandboxExcluded: true },
  { path: 'finance/missions.html', view: 'economicMissions', audience: 'company', title: 'Missões', h1: 'Missões econômicas', description: 'Propostas de ação, decisão humana, execução interna autorizada e verificação do resultado.', subtitle: 'Propostas de ação com decisão humana e resultado verificado. O Arandu não executa ação externa nem financeira.', sandboxExcluded: true },
  { path: 'finance/providers.html', view: 'providers', audience: 'company', title: 'Instituições', h1: 'Instituições', description: 'Bancos, fintechs e adquirentes com quem a empresa se relaciona: contratos, vencimentos e processos.', subtitle: 'Dívida, contratos, processos e pendências com cada banco, fintech e adquirente.' },
  { path: 'finance/passport.html', view: 'passport', audience: 'company', title: 'Perfil financeiro', h1: 'Perfil financeiro', sandboxTitle: 'Financial Passport', description: 'Perfil financeiro reutilizável da empresa, com origem, responsável, data e revisão de cada dado.', subtitle: 'Cada dado com origem, responsável, data e revisão, pronto para reaproveitar nas solicitações. São informações declaradas ou anexadas pela empresa; nenhuma instituição as valida aqui.' },
  { path: 'finance/tasks.html', view: 'tasks', audience: 'company', title: 'Tarefas', h1: 'Tarefas', description: 'Pendências da equipe financeira.', subtitle: 'Pendências da equipe: quem responde, até quando e de onde cada uma vem.' },
  { path: 'finance/notifications.html', view: 'notifications', audience: 'company', title: 'Notificações', h1: 'Notificações', description: 'Central de avisos: missões econômicas para decidir, aprovações, propostas, menções, prazos e renovações.', subtitle: 'Aprovações, propostas, menções, prazos e renovações — o que é prioritário vem primeiro.' },
  { path: 'finance/settings.html', view: 'settings', audience: 'company', title: 'Configurações', h1: 'Configurações', description: 'Empresa, perfil financeiro, política de aprovação, notificações e equipe.', subtitle: 'Sua conta, a empresa, quem aprova, as integrações e os dados.' },
  // sandboxExcluded: o aceite é da API real; o sandbox legado /demo não a espelha. Sem referrer: o convite chega no endereço.
  { path: 'finance/invite.html', view: 'teamInvite', audience: 'company', title: 'Entrar na equipe', h1: 'Entrar na equipe', description: 'Aceite o convite para a equipe de uma empresa.', subtitle: 'Convite para acompanhar a empresa no Arandu.', referrer: true, sandboxExcluded: true },
  { path: 'finance/boundaries.html', view: 'boundaries', audience: 'company', title: 'Limites do produto', h1: 'Limites do produto', description: 'O que o Arandu faz e o que deliberadamente não faz.', lede: 'Esta página descreve, em linguagem direta, o que o Arandu faz e o que ele deliberadamente não faz na vertical de procurement financeiro B2B.', staticBody: 'boundaries' },
  { path: 'finance/ops.html', view: 'ops', audience: 'company', title: 'Console operacional', h1: 'Console operacional', description: 'Saúde de jobs, outbox de e-mail e envios de documentos, sem dados de clientes.', lede: 'Saúde da plataforma para operadores com segundo fator. Mostra estados, contagens e identificadores; nunca valores, termos, documentos ou conteúdo de clientes.' },
  { path: 'provider/index.html', view: 'providerHome', audience: 'provider', title: 'Portal da instituição', h1: 'Portal da instituição', description: 'Oportunidades, convites e propostas da sua instituição.' },
  { path: 'provider/rfqs.html', view: 'providerRfqs', audience: 'provider', title: 'Oportunidades', h1: 'Oportunidades', description: 'Solicitações para as quais a sua instituição foi convidada.', subtitle: 'Solicitações para as quais a sua instituição foi convidada.' },
  { path: 'provider/proposal.html', view: 'providerProposal', audience: 'provider', title: 'Responder proposta', h1: 'Responder proposta', description: 'Responda à solicitação com as condições da sua instituição.' },
  { path: 'provider/invite.html', view: 'providerInvite', audience: 'provider', title: 'Aceitar convite', h1: 'Aceitar convite', description: 'Aceite o convite recebido para responder a uma solicitação.', subtitle: 'Aceite para ver a solicitação e preparar proposta, ou recuse sem acessar o conteúdo.', referrer: true }
];

// Telas que existem SÓ na demonstração (Work OS): nunca geradas em /finance.
export const DEMO_ONLY_PAGES = [
  { path: 'finance/intake.html', view: 'workIntake', audience: 'company', title: 'O que você precisa fazer?', h1: 'O que você precisa fazer?', description: 'Comece pelo trabalho: crédito, adquirência, renovação ou comparação — com modelos e perguntas relevantes.' },
  { path: 'finance/policies.html', view: 'workPolicies', audience: 'company', title: 'Políticas de aprovação', h1: 'Políticas de aprovação', description: 'Regras versionadas de quem aprova o quê, com condições, etapas e pré-visualização.' },
  { path: 'finance/integrations.html', view: 'workIntegrations', audience: 'company', title: 'Integrações', h1: 'Integrações', description: 'Comunicação, ERP, identidade, arquivos, Open Finance e analytics — conectores simulados na demonstração.' },
  { path: 'finance/usage.html', view: 'workUsage', audience: 'company', title: 'Uso da demonstração', h1: 'Uso da demonstração', description: 'Funil, linha do tempo da sessão, auditoria, feature flags e desempenho — tudo local.' }
];

const BOUNDARIES = `
<section class="card"><div class="card-body prose-block">
  <h2>O que o Arandu faz</h2>
  <ul>
    <li>ajuda a empresa a estruturar uma necessidade financeira em campos padronizados;</li>
    <li>organiza a solicitação de propostas a múltiplos provedores;</li>
    <li>normaliza as condições recebidas para que sejam comparáveis;</li>
    <li>apresenta diferenças factuais entre as propostas;</li>
    <li>aplica os pesos que a própria empresa definir, identificando o resultado como dela;</li>
    <li>registra a decisão humana com autor, data, critérios e fotografia das propostas existentes;</li>
    <li>guarda o contrato decorrente e avisa sobre a janela de renovação.</li>
  </ul>
</div></section>
<section class="card"><div class="card-body prose-block">
  <h2>O que o Arandu não faz nesta fase</h2>
  <ul>
    <li>não concede crédito e não empresta recursos próprios;</li>
    <li>não decide crédito e não faz underwriting;</li>
    <li>não garante nem promete aprovação de crédito;</li>
    <li>não recebe recursos, não mantém saldo e não faz custódia;</li>
    <li>não executa pagamentos nem transferências;</li>
    <li>não distribui valores mobiliários e não executa investimentos;</li>
    <li>não faz gestão discricionária de recursos;</li>
    <li>não atua como banco, corretora, gestora ou plataforma de crowdfunding;</li>
    <li>não é fundo de venture capital e não intermedeia participação societária;</li>
    <li>não dá recomendação financeira individualizada nem automática;</li>
    <li>não classifica instituições como "melhores" de forma subjetiva;</li>
    <li>não executa nem assina contratos financeiros automaticamente.</li>
  </ul>
</div></section>
<section class="card"><div class="card-body prose-block">
  <h2>Comparação e neutralidade</h2>
  <p>O Arandu nunca afirma que uma instituição é a melhor. Ele afirma apenas o que é verificável na proposta recebida: menor taxa informada, menor CET informado, maior prazo, maior carência, menor MDR, menor custo fixo, menor prazo de liquidação, proposta mais recente, maior validade.</p>
  <p>Quando a empresa define critérios e pesos, o resultado aparece rotulado como <b>"Resultado conforme os pesos definidos por você"</b>, nunca como recomendação do Arandu.</p>
  <p>Valores calculados pelo Arandu — como uma estimativa de custo total — só aparecem quando todos os insumos existem, e sempre acompanhados de fórmula, insumos e premissas. O CET é exibido apenas quando informado pelo provedor; o Arandu não o infere.</p>
</div></section>
<section class="card"><div class="card-body prose-block">
  <h2>Revisão jurídica obrigatória</h2>
  <p><b>LEGAL_REVIEW_REQUIRED.</b> Esta página descreve a intenção de produto e o comportamento do software. Ela não é parecer jurídico e não afirma que a atividade descrita seja ou deixe de ser regulada em qualquer jurisdição. O enquadramento regulatório do Arandu, os contratos com empresas e provedores, a política de dados e qualquer modelo de remuneração ligado a sucesso na contratação precisam de análise jurídica humana antes de operação real.</p>
  <p>O detalhamento está em <code>docs/FINANCIAL_PRODUCT_BOUNDARIES.md</code> e <code>docs/FINANCIAL_LEGAL_REVIEW_REQUIRED.md</code> no repositório.</p>
</div></section>
<section class="card"><div class="card-body prose-block">
  <h2>Provedores e afirmações regulatórias</h2>
  <p>Um provedor cadastrado aparece como <b>não verificado</b> até que autoridade, número de registro, evidência e data de consulta sejam informados. O Arandu não afirma que um provedor é regulado apenas porque ele foi cadastrado.</p>
</div></section>`;

// Só as cascas /demo carregam a camada de experiência (tema, densidade,
// quick view, painel personalizável…). As páginas reais não mudam.
const DEMO_HEAD = '<link rel="stylesheet" href="/finance/demo/experience.css">\n<script type="module" src="/finance/demo/workspace/boot.js"></script>\n';

const escape = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function renderPage(page, { demo = false } = {}) {
  const prefix = demo ? '/demo' : '';
  // `subtitle` é o mesmo texto que a tela põe no cabeçalho: já vem na casca para o conteúdo não descer quando a tela carrega.
  // O espelho /demo está congelado e fica como estava, título incluído.
  if (demo && page.sandboxTitle) page = { ...page, title: page.sandboxTitle, h1: page.sandboxTitle };
  const lede = page.lede || (demo ? '' : page.subtitle) || '';
  const link = (href) => (demo && /^\/(finance|provider)\//.test(href) ? prefix + href : href);
  const current = (href) => `/${page.path}` === href || (page.path === 'finance/index.html' && href === '/finance/dashboard.html');
  const nav = areasFor(page.audience === 'provider' ? 'provider' : 'company', demo ? 'demo' : 'real')
    .map((area) => {
      const items = area.items.filter((item) => !item.mobileOnly)
        .map((item) => `<li><a class="side-link" href="${link(item.path)}"${current(item.path) ? ' aria-current="page"' : ''}>${item.label}</a></li>`).join('');
      return `<div class="side-area" data-area="${area.key}">${page.audience === 'provider' ? '' : `<p class="side-area-label">${area.label}</p>`}<ul role="list">${items}</ul></div>`;
    }).join('');
  const home = page.audience === 'provider' ? '/provider/index.html' : '/finance/dashboard.html';
  const banner = demo ? `<div class="demo-banner" role="region" aria-label="Ambiente demonstrativo"><p class="demo-text"><strong>Ambiente demonstrativo</strong> <span class="demo-sub">Dados fictícios. Nenhuma operação financeira real será executada.</span></p></div>\n` : '';
  const body = page.staticBody === 'boundaries' ? BOUNDARIES : '<noscript><p class="empty">Este painel depende de JavaScript para carregar dados da sua organização. A navegação entre as páginas continua funcionando sem ele.</p></noscript>';
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
${page.referrer ? '<meta name="referrer" content="no-referrer">\n' : ''}<meta name="robots" content="noindex,nofollow">
<title>${escape(page.title)}${demo ? ' — Demonstração' : ''} | Arandu</title>
<meta name="description" content="${escape(page.description)}">
<meta name="theme-color" content="#f6f7f9">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/finance/style.css">
${demo ? DEMO_HEAD : ''}</head>
<body data-view="${page.view}" data-audience="${page.audience}"${demo ? ' data-mode="demo"' : ''}>
<a class="skip-link" href="#main">Pular para o conteúdo</a>
${banner}<div class="app-shell">
  <aside class="sidebar">
    <a class="brand" href="${link(home)}">${BRAND_MARK}<span class="brand-text"><span class="brand-name">Arandu</span><span class="brand-sub">${page.audience === 'provider' ? 'Portal da instituição' : 'Inteligência econômica'}</span></span></a>
    <nav class="side-nav" aria-label="Navegacao do portal">${nav}</nav>
  </aside>
  <div class="workspace">
    <header class="topbar"></header>
    <main id="main" tabindex="-1">
      <header class="page-head"${RESERVE[page.view] && !demo ? ` data-reserve="${RESERVE[page.view]}"` : ''}>
        <div class="page-head-main"><h1>${escape(page.h1)}</h1><p class="lede"${lede ? '' : ' hidden'}>${escape(lede)}</p><div class="page-meta"></div></div>
        <div class="page-actions">${page.action && !demo ? `<a class="btn btn-secondary"><span class="btn-label">${escape(page.action)}</span></a>` : ''}</div>
      </header>
      <p id="message" class="sr-only" role="status" aria-live="polite"></p>
      <div id="view">${body}</div>
    </main>
    <footer class="app-footer"><p>Arandu — ${page.audience === 'provider' ? 'procurement financeiro B2B' : 'inteligência econômica B2B'}. <a href="${link(page.audience === 'provider' ? '/finance/dashboard.html' : '/provider/index.html')}">${page.audience === 'provider' ? 'Portal da empresa' : 'Portal da instituição'}</a> · <a href="${demo ? '/demo/index.html' : '/'}">${demo ? 'Início da demonstração' : 'Site institucional'}</a> · <a href="${link('/finance/boundaries.html')}">Limites do produto</a></p></footer>
  </div>
</div>
<script type="module" src="/finance/app.js"></script>
</body>
</html>
`;
}

export function expectedFiles() {
  const files = new Map();
  for (const page of PAGES) {
    files.set(page.path, renderPage(page));
    if (!page.sandboxExcluded) files.set(`demo/${page.path}`, renderPage(page, { demo: true }));
  }
  for (const page of DEMO_ONLY_PAGES) files.set(`demo/${page.path}`, renderPage(page, { demo: true }));
  return files;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const check = process.argv.includes('--check');
  const drift = [];
  for (const [path, content] of expectedFiles()) {
    const current = existsSync(path) ? readFileSync(path, 'utf8') : null;
    if (current === content) continue;
    if (check) { drift.push(path); continue; }
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
  if (drift.length) {
    console.error(`Páginas financeiras fora da especificação (rode node scripts/generate-finance-pages.mjs):\n  ${drift.join('\n  ')}`);
    process.exit(1);
  }
  console.log(check ? `Páginas financeiras: ${expectedFiles().size} cascas conferidas com a especificação.` : `Páginas financeiras: ${expectedFiles().size} cascas geradas.`);
}
