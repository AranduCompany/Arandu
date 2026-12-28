// Contrato de paridade Demo × Oficial (missão de consolidação; Guideline v3.3).
//
// A Demo canônica (ARANDU_ENV=demo) é o MESMO build da `main` servido com
// outro banco: rotas, telas, APIs, RLS e permissões não mudam. Este manifesto
// não repete o que já tem fonte canônica — páginas vêm de
// scripts/generate-finance-pages.mjs, o menu de lib/finance/navigation.mjs e
// os papéis de lib/finance/permissions.mjs. Ele acrescenta só o que não existe
// em outro lugar: a que capacidade cada tela pertence, quais recursos reais da
// API ela usa e qual verificação de sanidade do seed (scripts/demo/seed.mjs)
// prova que a Demo tem dados para demonstrá-la.
//
// O estado de cada capacidade é CALCULADO por scripts/check-demo-parity.mjs,
// nunca escrito à mão:
//   PARITY_VERIFIED       rota canônica + recurso real + cobertura no seed (ou
//                         estado vazio legítimo declarado) — verificação LOCAL
//   PARITY_PARTIAL        existe no produto e na Demo, mas falta cobertura do
//                         dataset (lacuna declarada em `gap`)
//   ENVIRONMENT_LIMITED   depende de serviço externo que a Demo não tem
//   NOT_REPRESENTED       sem rota na Demo canônica (nunca deve ocorrer)
//   NOT_IMPLEMENTED_IN_PRODUCT  existe só no sandbox legado
// A publicação HOSPEDADA é outro eixo (hostedState): depende da atribuição ativa
// do Supabase DEMO em lib/deployment-topology.mjs e de evidência de deploy.

/**
 * @typedef {object} Capability
 * @property {string} id
 * @property {string} name
 * @property {'platform'|'work'|'sourcing'|'portfolio'|'relationships'|'governance'|'provider'} area
 * @property {string[]} views      chaves de view (PAGES em generate-finance-pages)
 * @property {string[]} api        recursos reais (/api/finance/<recurso>[/ação]) ou auth/<ação>
 * @property {string[]} sanity     trechos literais de rótulos de check() em scripts/demo/seed.mjs
 * @property {string} [emptyState] estado vazio legítimo, com a ação que cria dados
 * @property {string} [envLimit]   limitação de ambiente honesta
 * @property {string} [gap]        lacuna de dataset conhecida (obrigatória sem sanity/emptyState)
 */

/** @type {readonly Capability[]} */
export const CAPABILITIES = Object.freeze([
  // ------------------------------------------------------------ plataforma
  { id: 'PLT-ENV', name: 'Ambiente identificado (selo e marcador do banco)', area: 'platform', views: [], api: ['organizations'],
    sanity: ['Aplicação em ARANDU_ENV=demo', 'Banco marcado como demonstração'] },
  { id: 'PLT-ORG', name: 'Organização, membros e papéis', area: 'platform', views: ['settings', 'teamInvite'], api: ['organizations', 'members', 'approval-policy'],
    sanity: ['Organização Vitta Foods visível para a tesouraria'] },
  { id: 'PLT-PERSONA', name: 'Entrada por persona (sessão real do Supabase DEMO)', area: 'platform', views: [], api: ['auth/demo-personas', 'auth/demo-login'],
    sanity: [], emptyState: 'Sem dado próprio: autentica contas sintéticas criadas pelo seed; coberto por scripts/test-demo-personas.mjs' },
  // ------------------------------------------------------------ meu trabalho
  { id: 'WRK-DASH', name: 'Início: pendências, prazos e atividade', area: 'work', views: ['dashboard'], api: ['overview', 'dashboard'],
    sanity: ['Aprovação pendente na etapa da CFO', 'Contrato de crédito em janela de renovação'] },
  { id: 'WRK-TASKS', name: 'Tarefas', area: 'work', views: ['tasks'], api: ['tasks'], sanity: ['Tarefas abertas'] },
  { id: 'WRK-APPROVALS', name: 'Aprovações sequenciais', area: 'work', views: ['approvals'], api: ['approvals', 'approvals/request'],
    sanity: ['Aprovação pendente na etapa da CFO', 'Aprovações concluídas'] },
  { id: 'WRK-NOTIFY', name: 'Notificações', area: 'work', views: ['notifications'], api: ['notifications'],
    sanity: ['CFO com aprovação pendente nos avisos', 'Tesouraria com avisos não lidos'] },
  // ------------------------------------------------------------ contratações
  { id: 'SRC-RFQS', name: 'Solicitações (lista e estados)', area: 'sourcing', views: ['rfqs'], api: ['rfqs'], sanity: ['RFQ "'] },
  { id: 'SRC-NEW', name: 'Nova solicitação por objetivo, com perfil financeiro', area: 'sourcing', views: ['newRfq'], api: ['rfqs', 'rfq-passport'],
    sanity: ['RFQ de crédito com fotografia do Passport'] },
  { id: 'SRC-RFQ', name: 'Detalhe da solicitação: convites, propostas, comentários', area: 'sourcing', views: ['rfq'], api: ['rfqs', 'invites/send', 'comments'],
    sanity: ['RFQ "', 'Comentários na negociação de crédito'] },
  { id: 'SRC-COMPARE', name: 'Comparação financeira com pesos do comprador', area: 'sourcing', views: ['rfq'], api: ['comparison'],
    sanity: ['Comparação ponderada da adquirência', 'Comparação de crédito com CET ausente, premissas distintas e estimativa recusada'] },
  { id: 'SRC-DECISION', name: 'Decisão registrada com justificativa', area: 'sourcing', views: ['rfq'], api: ['decisions'], sanity: ['Decisões com justificativa'] },
  { id: 'SRC-PROPOSALS', name: 'Propostas recebidas e versões', area: 'sourcing', views: ['proposals'], api: ['proposals'], sanity: ['RFQ "', 'Portal do provedor (Lumina Pay) com histórico'] },
  { id: 'SRC-EXTRACT', name: 'Documentos e fatos extraídos com proveniência', area: 'sourcing', views: ['extractions'], api: ['extractions/start', 'extractions/review'],
    sanity: ['Documento lido com fatos e proveniência'] },
  { id: 'SRC-IMPL', name: 'Implantação dos contratos', area: 'sourcing', views: ['implementations'], api: ['implementations/open', 'implementations/milestone'],
    sanity: ['Implantação pós-award em andamento com bloqueio'] },
  // ------------------------------------------------------------ portfólio
  { id: 'PRT-CONTRACTS', name: 'Contratos e renovações', area: 'portfolio', views: ['contracts'], api: ['contracts', 'contract-terms', 'contract-fact-suggestions', 'contract-operations'],
    sanity: ['Contrato de adquirência vigente', 'Contrato de crédito em janela de renovação', 'Marco de renovação D-90 registrado pelo cron'] },
  { id: 'PRT-DEBT', name: 'Dívida, limites, garantias e saldos', area: 'portfolio', views: ['portfolio'], api: ['facilities', 'facility-balances', 'facility-imports', 'facility-payments', 'payment-imports', 'portfolio', 'schedule-imports'],
    sanity: ['Portfolio com limite, uso e saldo documentados'] },
  { id: 'PRT-COVENANTS', name: 'Covenants e obrigações', area: 'portfolio', views: ['covenants'], api: ['covenants/open'],
    sanity: ['Covenants: conforme, aguardando dados e waiver'] },
  { id: 'PRT-ECO-TWIN', name: 'Visão do Digital Twin: estrutura da dívida, vencimentos, covenants, custos pagos, cobertura e exposição ao CDI por grupo e entidade', area: 'portfolio', views: ['economicTwin'], api: ['economic-twin'], sanity: [],
    gap: 'A tela lê os registros criados pelo seed (economic-twin/structure e di-exposures); nenhuma sessão na Demo hospedada observou esta tela' },
  { id: 'PRT-ECO-CALENDAR', name: 'Calendário financeiro: principal, vencimentos, covenants, contratos, garantias e prazos da equipe por mês', area: 'portfolio', views: ['financialCalendar'], api: ['economic-twin'], sanity: [],
    gap: 'A tela lê os registros criados pelo seed (economic-twin/calendar); nenhuma sessão na Demo hospedada observou esta tela' },
  { id: 'PRT-DATA-QUALITY', name: 'Qualidade dos dados: o que falta por operação, o efeito e o formulário que resolve', area: 'portfolio', views: ['dataQuality'], api: ['data-quality'], sanity: [],
    gap: 'A tela lê os registros criados pelo seed (data-quality); nenhuma sessão na Demo hospedada observou esta tela' },
  { id: 'PRT-RECORD-AGREEMENT', name: 'Documento, contrato e cadastro lado a lado: o que não concorda, quanto a diferença de juros representa e onde conferir', area: 'portfolio', views: ['dataQuality', 'economicCenter', 'contracts'], api: ['record-agreement'], sanity: ['Documento lido com fatos e proveniência'],
    gap: 'O seed já traz a diferença de spread entre a cédula lida e o cadastro da linha vigente; nenhuma sessão na Demo hospedada observou esta tela' },
  { id: 'PRT-BALANCE-RECONCILIATION', name: 'Saldos e pagamentos: do saldo anterior ao novo, contra o principal lançado e o cronograma, com o período e o mês em que a conta não fecha', area: 'portfolio', views: ['dataQuality', 'economicCenter', 'portfolio'], api: ['balance-reconciliation'], sanity: [],
    gap: 'O seed já traz a operação de equipamentos em que o saldo acompanha o cronograma e não os lançamentos; nenhuma sessão na Demo hospedada observou esta tela' },
  { id: 'PRT-ECO-REPORT', name: 'Relatório executivo configurável, da entidade ou do grupo, sem modelo de IA', area: 'portfolio', views: ['economicReport'], api: ['economic-report'], sanity: [],
    gap: 'A tela lê os registros criados pelo seed; nenhuma sessão na Demo hospedada observou esta tela' },
  { id: 'PRT-ECO-MONITOR', name: 'Eventos materiais do CDI por entidade', area: 'portfolio', views: ['economicImpact'], api: ['economic-twin'], sanity: [],
    gap: 'O seed verifica a política pausada. O replay material sintético requer duas capturas e exposição elegível.' },
  { id: 'PRT-ECO-EVENTS', name: 'Acontecimentos econômicos (IPCA, dólar, Meta Selic e CDI) ligados às operações registradas, com o efeito estimado e a investigação', area: 'portfolio', views: ['economicCenter'], api: ['economic-twin', 'economic-investigations'], sanity: [],
    gap: 'As operações em dólar, IPCA e CDI vêm do seed; as leituras vêm das capturas diárias do Banco Central feitas pelo cron, não do seed. Nenhuma sessão na Demo hospedada observou esta tela' },
  { id: 'PRT-ECO-CHANGES', name: 'O que mudou no Digital Twin entre dois momentos: saldos, condições, cronogramas, covenants, pagamentos e referências de mercado', area: 'portfolio', views: ['economicTwin'], api: ['economic-twin'], sanity: [],
    gap: 'O seed registra saldo no início e na data de corte, então a comparação por data tem o que mostrar; a partir da última análise, só depois de novas capturas ou registros. Nenhuma sessão na Demo hospedada observou esta tela' },
  { id: 'PRT-ECO-TRANSMISSION', name: 'Transmissão do impacto: do acontecimento econômico à exposição, contrato, operação, parcelas, risco, alternativas e decisão, por entidade', area: 'portfolio', views: ['economicTwin'], api: ['economic-twin', 'economic-investigations'], sanity: [],
    gap: 'As operações, contratos e cronogramas vêm do seed; o acontecimento vem das capturas diárias do Banco Central. Os covenants financeiros do seed estão num contrato do grupo, então a leitura por entidade não mostra covenant ligado. Nenhuma sessão na Demo hospedada observou esta tela' },
  { id: 'PRT-ECO-EXPECTATIONS', name: 'Expectativas de mercado (Focus): resultado contra o esperado, o que se espera para dólar, IPCA e Selic, efeito nas parcelas como hipótese e cenário preenchido', area: 'portfolio', views: ['economicTwin', 'economicCenter', 'economicImpact'], api: ['economic-twin'], sanity: [],
    gap: 'As operações em dólar e IPCA vêm do seed; a pesquisa é lida na hora na API do Banco Central, então depende de a rede do ambiente alcançar olinda.bcb.gov.br. Nenhuma sessão na Demo hospedada observou esta tela' },
  { id: 'PRT-ECO-IMPACT', name: 'Impacto econômico da dívida: cenários de CDI, IPCA, câmbio, EBITDA, liquidez e condições de crédito com premissas declaradas', area: 'portfolio', views: ['economicImpact'], api: ['economic-twin', 'economic-scenarios'], sanity: [],
    gap: 'Dataset de impacto (facilities em CDI com termos, série SGS capturada e premissas) entra no seed da Demo canônica (Onda 2)' },
  { id: 'PRT-ECO-MISSION', name: 'Missão econômica supervisionada, de um cenário de CDI, de mudança do dólar, do IPCA ou do CDI ou de divergência de pagamento: proposta, aprovação, tarefa interna verificada e hipótese conferida com a leitura publicada depois', area: 'portfolio', views: ['economicImpact', 'economicMissions'], api: ['economic-missions'], sanity: [],
    gap: 'Depende do dataset de impacto da Demo canônica (Onda 2); a migration fin_economic_missions também não está aplicada na Demo hospedada. As missões do seed nascem na data de corte: estimado e observado só compara depois de uma captura nova do Banco Central' },
  { id: 'PRT-ECO-MISSION-ENGINE', name: 'Missões propostas automaticamente a partir de eventos materiais do CDI, para decisão humana', area: 'portfolio', views: ['economicImpact'], api: ['economic-missions'], sanity: [],
    gap: 'Depende do replay material sintético do monitor de DI (PRT-ECO-MONITOR) e das migrations de missões, que não estão aplicadas na Demo hospedada' },
  { id: 'PRT-ECO-INVESTIGATIONS', name: 'Investigações econômicas persistentes: etapas executadas pelo servidor, premissas versionadas, retomada, reprodução e exportação', area: 'work', views: ['economicCenter', 'economicInvestigations'], api: ['economic-investigations'], sanity: ['Investigações salvas coerentes com a carteira (custos consolidada, compromissos em aberto)'],
    gap: 'A Demo canônica semeia duas investigações salvas (ARA-53), validadas no seed real da Demo local da CI (baseline e quatro sementes, 49 checagens cada) e em banco local descartável; sem evidência de que a migration esteja aplicada na Demo hospedada, e nada foi validado no ambiente hospedado' },
  { id: 'PRT-ECO-AGENT', name: 'Central econômica: agente de IA com ferramentas determinísticas, fontes e missões preparadas para revisão humana', area: 'work', views: ['economicCenter'], api: ['economic-agent'], sanity: [],
    gap: 'Depende de modelo habilitado só para dados sintéticos na Demo (decisão do proprietário) e do dataset de impacto da Demo canônica' },
  { id: 'PRT-FEES', name: 'Tarifas bancárias contratadas × observadas', area: 'portfolio', views: ['fees'], api: ['fees/schedules', 'fees/observe', 'fees/verify'],
    sanity: ['Fee Intelligence com observação e referência contratada'] },
  { id: 'PRT-SPEND', name: 'Custos pagos, cronograma e gasto por tipo', area: 'portfolio', views: ['spend'], api: ['spend'],
    sanity: ['Spend por moeda/tipo, com e sem reconciliação', 'Spend preserva USD estimado sem conversão'] },
  { id: 'PRT-VALUE', name: 'Valor e savings com metodologia', area: 'portfolio', views: ['value'], api: ['value'],
    sanity: ['Valor de procurement com metodologia e registro sem cálculo'] },
  { id: 'PRT-OPPS', name: 'Oportunidades por regra da empresa', area: 'portfolio', views: ['opportunities'], api: ['opportunities/rules', 'signals'],
    sanity: ['Oportunidades detectadas pelas regras da empresa'] },
  // ------------------------------------------------------------ relacionamentos
  { id: 'REL-INSTITUTIONS', name: 'Instituições e relacionamento contextual (#161, #164)', area: 'relationships', views: ['providers'], api: ['providers', 'provider-relationship'],
    sanity: ['Relacionamento do Atlas com contrato, facility e saldo', 'Instituição sem contrato com histórico de convites'] },
  { id: 'REL-QUALIFY', name: 'Qualificação de instituições', area: 'relationships', views: ['qualifications'], api: ['qualifications/open', 'qualifications/requirement', 'qualifications/transition'],
    sanity: ['Qualificação do Atlas aguardando decisão humana'] },
  { id: 'REL-PERF', name: 'Performance da instituição', area: 'relationships', views: ['performance'], api: ['performance/open', 'performance/dimension'],
    sanity: ['Performance do provedor com período aberto'] },
  // ------------------------------------------------------------ governança
  { id: 'GOV-PASSPORT', name: 'Perfil financeiro (Financial Passport)', area: 'governance', views: ['passport'], api: ['profile', 'profile/confirm'],
    sanity: ['Passport com cobertura e campo a revisar'] },
  { id: 'GOV-OPS', name: 'Console operacional', area: 'governance', views: ['ops'], api: ['ops'], sanity: [],
    emptyState: 'Mostra a saúde real de jobs e outbox do próprio ambiente; não há dado de negócio a semear' },
  { id: 'GOV-BOUNDS', name: 'Limites do produto', area: 'governance', views: ['boundaries'], api: [], sanity: [],
    emptyState: 'Página estática e idêntica nos dois ambientes' },
  // ------------------------------------------------------------ portal do provedor
  { id: 'PRV-HOME', name: 'Portal do provedor: início e oportunidades', area: 'provider', views: ['providerHome', 'providerRfqs'], api: ['assignments'],
    sanity: ['Portal do provedor (Lumina Pay) com histórico', 'Provedor não vê concorrentes'] },
  { id: 'PRV-PROPOSAL', name: 'Rascunho, envio e versões da proposta', area: 'provider', views: ['providerProposal'], api: ['proposal-draft'],
    sanity: ['Portal do provedor (Lumina Pay) com histórico'] },
  { id: 'PRV-INVITE', name: 'Aceite de convite', area: 'provider', views: ['providerInvite'], api: ['invites/send', 'members/accept'],
    sanity: ['Provedor não vê concorrentes'] }
]);

/**
 * Telas que existem SÓ no sandbox legado (/demo). Cada uma tem uma decisão
 * registrada; nenhuma pode ser publicada como parte da Demo canônica.
 */
export const SANDBOX_ONLY = Object.freeze({
  workIntake: 'Promovida ao produto: botão "Começar" do Início (lib/finance/intents.mjs, #160). A tela do sandbox é retirada com o sandbox.',
  workPolicies: 'Equivalente canônico: política de aprovação em Configurações (approval-policy). Retirar com o sandbox.',
  workIntegrations: 'Conectores simulados: não promover. O produto mostra integrações reais (finance-integrations) e estado honesto quando não há fornecedor.',
  workUsage: 'Telemetria local da sessão de demonstração: não é capacidade do produto. Retirar com o sandbox.'
});

/** Pontos conhecidos onde o código canônico ainda carrega o sandbox (sob demanda, só em data-mode="demo"). Só podem diminuir. */
export const SANDBOX_COUPLING_BUDGET = Object.freeze({ 'finance/app.js': 3 });

/** Únicos arquivos do servidor que podem decidir comportamento pelo runtime de demonstração. */
export const SERVER_DEMO_BRANCH_ALLOWLIST = Object.freeze(['lib/api/domains/auth.mjs', 'lib/api/domains/finance.mjs']);

/** Únicos arquivos do frontend canônico que podem ler `ctx.environment` (selo do ambiente). */
export const CLIENT_ENVIRONMENT_ALLOWLIST = Object.freeze(['finance/src/shell.js', 'finance/app.js']);

/** Lacunas de publicação/operação que o gate local não resolve. */
export const OPEN_ITEMS = Object.freeze([
  { id: 'OPS-CONCURRENCY', text: 'Isolamento por visitante implementado e validado localmente (pool de workspaces montados pelo seed real, docs/demo/VISITOR_ISOLATION.md); falta reabastecimento automático do pool e validação hospedada.' },
  { id: 'OPS-PERSONA-RATE', text: 'Resolvido localmente: cada workspace tem contas próprias, então limites por conta e por usuário deixam de ser compartilhados entre visitantes; a criação de workspace é limitada por origem.' },
  { id: 'OPS-HOSTED', text: 'Supabase DEMO sem atribuição ativa aprovada (lib/deployment-topology.mjs): a Demo canônica não pode ser publicada até o cutover com recuperação comprovada.' },
  { id: 'OPS-SANDBOX', text: 'arandu-demo ainda publica o sandbox legado (ARANDU_DEPLOYMENT_KIND=demo); retirar só depois da Demo canônica hospedada e validada.' }
]);
