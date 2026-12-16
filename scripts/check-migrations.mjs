import fs from 'node:fs';
import path from 'node:path';
import { financialBaselineFiles } from '../lib/migration-baseline.mjs';

const root = process.cwd();
const manifestPath = path.join(root, 'docs/supabase-migrations.json');
const issues = [];
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
try { financialBaselineFiles(root, manifest); } catch (error) { issues.push(error.message); }

for (const [flow, files] of Object.entries(manifest)) {
  if (!Array.isArray(files) || !files.length) {
    issues.push(`${flow}: sequência vazia.`);
    continue;
  }
  if (new Set(files).size !== files.length) issues.push(`${flow}: contém migration duplicada.`);
  if (files.indexOf('docs/supabase-financial-di-monitor.sql') !== files.indexOf('docs/supabase-financial-economic-missions.sql') + 1) issues.push(`${flow}: monitor DI deve seguir missões econômicas.`);
  files.forEach((file) => {
    const absolute = path.join(root, file);
    if (!fs.existsSync(absolute)) issues.push(`${flow}: arquivo ausente ${file}.`);
    else if (!fs.readFileSync(absolute, 'utf8').trim()) issues.push(`${flow}: arquivo vazio ${file}.`);
  });
  if (files.indexOf('docs/supabase-financial-value-realization.sql') !== files.indexOf('docs/supabase-financial-p0-closure.sql') + 1) issues.push(`${flow}: value realization deve seguir P0 closure.`);
  if (files.indexOf('docs/supabase-financial-fee-intelligence.sql') !== files.indexOf('docs/supabase-financial-value-realization.sql') + 1) issues.push(`${flow}: fee intelligence deve seguir value realization.`);
  if (files.indexOf('docs/supabase-financial-opportunity-engine.sql') !== files.indexOf('docs/supabase-financial-fee-intelligence.sql') + 1) issues.push(`${flow}: opportunity engine deve seguir fee intelligence.`);
  if (files.indexOf('docs/supabase-financial-document-intelligence.sql') !== files.indexOf('docs/supabase-financial-opportunity-engine.sql') + 1) issues.push(`${flow}: document intelligence deve seguir opportunity engine.`);
  if (files.indexOf('docs/supabase-financial-provider-qualification.sql') !== files.indexOf('docs/supabase-financial-document-intelligence.sql') + 1) issues.push(`${flow}: provider qualification deve seguir document-intelligence.`);
  if (files.indexOf('docs/supabase-financial-covenants.sql') !== files.indexOf('docs/supabase-financial-implementation.sql') + 1) issues.push(`${flow}: covenants deve seguir implementation.`);
  if (files.indexOf('docs/supabase-financial-implementation.sql') !== files.indexOf('docs/supabase-financial-provider-qualification.sql') + 1) issues.push(`${flow}: implementation deve seguir qualification.`);
  if (files.indexOf('docs/supabase-financial-provider-performance.sql') !== files.indexOf('docs/supabase-financial-covenants.sql') + 1) issues.push(`${flow}: provider performance deve seguir covenants.`);
  if (files.indexOf('docs/supabase-financial-spend-intelligence.sql') !== files.indexOf('docs/supabase-financial-provider-performance.sql')+1) issues.push(`${flow}: spend deve seguir provider performance.`);
  if (files.indexOf('docs/supabase-financial-opportunity-discriminator.sql') !== files.indexOf('docs/supabase-financial-spend-intelligence.sql')+1) issues.push(`${flow}: discriminador de oportunidades deve seguir spend.`);
  if (files.indexOf('docs/supabase-financial-demo-workspaces.sql') !== files.indexOf('docs/supabase-financial-opportunity-discriminator.sql')+1) issues.push(`${flow}: workspaces da demo devem seguir o discriminador de oportunidades.`);
  if (files.indexOf('docs/supabase-financial-demo-pool.sql') !== files.indexOf('docs/supabase-financial-demo-workspaces.sql')+1) issues.push(`${flow}: pool da demo deve seguir os workspaces da demo.`);
  if (files.indexOf('docs/supabase-financial-security-closure.sql') !== files.indexOf('docs/supabase-financial-demo-pool.sql')+1) issues.push(`${flow}: fechamento de segurança deve seguir o pool da demo.`);
  if (files.indexOf('docs/supabase-financial-request-receipts.sql') !== files.indexOf('docs/supabase-financial-security-closure.sql')+1) issues.push(`${flow}: recibos de criação devem seguir o fechamento de segurança.`);
  if (files.indexOf('docs/supabase-financial-followup-hardening.sql') !== files.indexOf('docs/supabase-financial-request-receipts.sql')+1) issues.push(`${flow}: pendências da #178 devem seguir os recibos de criação.`);
  if (files.indexOf('docs/supabase-financial-contract-onboarding.sql') !== files.indexOf('docs/supabase-financial-followup-hardening.sql')+1) issues.push(`${flow}: contrato existente deve seguir as pendências da #178.`);
  if (files.indexOf('docs/supabase-financial-renewal-cycles.sql') !== files.indexOf('docs/supabase-financial-contract-onboarding.sql')+1) issues.push(`${flow}: ciclos de renovação devem seguir o contrato existente.`);
  if (files.indexOf('docs/supabase-financial-decision-integrity.sql') !== files.indexOf('docs/supabase-financial-renewal-cycles.sql')+1) issues.push(`${flow}: integridade da decisão deve seguir os ciclos de renovação.`);
  if (files.indexOf('docs/supabase-financial-session-revocation.sql') !== files.indexOf('docs/supabase-financial-decision-integrity.sql')+1) issues.push(`${flow}: revogação de sessão deve seguir a integridade da decisão.`);
  if (files.indexOf('docs/supabase-financial-document-upload-authorization.sql') !== files.indexOf('docs/supabase-financial-session-revocation.sql')+1) issues.push(`${flow}: autorização atual de upload deve seguir revogação de sessão.`);
  if (files.indexOf('docs/supabase-financial-implementation-task-labels.sql') !== files.indexOf('docs/supabase-financial-document-upload-authorization.sql')+1) issues.push(`${flow}: rótulos de tarefas devem seguir autorização de upload.`);
  if (files.indexOf('docs/supabase-financial-task-accountability.sql') !== files.indexOf('docs/supabase-financial-implementation-task-labels.sql')+1) issues.push(`${flow}: responsabilidade persistida deve seguir rótulos de tarefas.`);
  if (files.indexOf('docs/supabase-financial-enterprise-integrity.sql') !== files.indexOf('docs/supabase-financial-task-accountability.sql')+1) issues.push(`${flow}: integridade enterprise deve seguir responsabilidade persistida.`);
  if (files.indexOf('docs/supabase-financial-decision-authorization.sql') !== files.indexOf('docs/supabase-financial-enterprise-integrity.sql')+1) issues.push(`${flow}: autorização da decisão deve seguir integridade enterprise.`);
  if (files.indexOf('docs/supabase-financial-relationship-continuity.sql') !== files.indexOf('docs/supabase-financial-external-proposals.sql')+1) issues.push(`${flow}: continuidade deve seguir propostas externas.`);
  if (files.indexOf('docs/supabase-financial-external-proposals.sql') !== files.indexOf('docs/supabase-financial-decision-authorization.sql')+1) issues.push(`${flow}: propostas externas devem seguir autorização da decisão.`);
  if (files.indexOf('docs/supabase-financial-external-decision.sql') !== files.indexOf('docs/supabase-financial-relationship-continuity.sql')+1) issues.push(`${flow}: decisão externa deve seguir continuidade.`);
  if (files.indexOf('docs/supabase-financial-provider-intent-integrity.sql') !== files.indexOf('docs/supabase-financial-contract-import-integrity.sql')+1) issues.push(`${flow}: recibos de instituição devem seguir a intenção contratual.`);
  if (files.indexOf('docs/supabase-financial-contract-import-integrity.sql') !== files.indexOf('docs/supabase-financial-external-decision.sql')+1) issues.push(`${flow}: intenção de registro contratual deve seguir a decisão externa.`);
  if (files.indexOf('docs/supabase-financial-negotiation-continuity.sql') !== files.indexOf('docs/supabase-financial-provider-intent-integrity.sql')+1) issues.push(`${flow}: continuidade da negociação deve seguir recibos de instituição.`);
  if (files.indexOf('docs/supabase-financial-institutional-decline.sql') !== files.indexOf('docs/supabase-financial-negotiation-continuity.sql')+1) issues.push(`${flow}: recusa institucional deve seguir continuidade da negociação.`);
  if (files.indexOf('docs/supabase-financial-platform-intelligence.sql') !== files.indexOf('docs/supabase-financial-crm.sql')+1) issues.push(`${flow}: termos especializados devem seguir CRM.`);
  if (files.indexOf('docs/supabase-financial-fee-ingestion.sql') !== files.indexOf('docs/supabase-financial-platform-intelligence.sql')+1) issues.push(`${flow}: ingestão deve seguir Platform Intelligence.`);
  if (files.indexOf('docs/supabase-financial-crm.sql') !== files.indexOf('docs/supabase-financial-institutional-decline.sql')+1) issues.push(`${flow}: CRM deve seguir recusa institucional.`);
  if (files.indexOf('docs/supabase-financial-crm-view-roundtrip.sql') !== files.indexOf('docs/supabase-financial-fee-ingestion.sql')+1) issues.push(`${flow}: aliases estáveis da view devem seguir ingestão.`);
  if (files.indexOf('docs/supabase-financial-economic-missions.sql') !== files.indexOf('docs/supabase-financial-di-captures.sql')+1) issues.push(`${flow}: missões econômicas devem seguir as capturas de DI.`);
  if (files.indexOf('docs/supabase-financial-economic-mission-engine.sql') !== files.indexOf('docs/supabase-financial-di-monitor.sql')+1) issues.push(`${flow}: motor de missões deve seguir o monitor de DI.`);
  if (files.indexOf('docs/supabase-financial-facility-payments.sql') !== files.indexOf('docs/supabase-financial-economic-mission-engine.sql')+1) issues.push(`${flow}: pagamentos realizados devem seguir o motor de missões.`);
  if (files.indexOf('docs/supabase-financial-sgs-ipca.sql') !== files.indexOf('docs/supabase-financial-facility-payments.sql')+1) issues.push(`${flow}: captura IPCA deve seguir pagamentos realizados.`);
  if (files.indexOf('docs/supabase-financial-economic-investigations.sql') !== files.indexOf('docs/supabase-financial-sgs-ipca.sql')+1) issues.push(`${flow}: investigações econômicas devem seguir a captura IPCA.`);
  if (files.indexOf('docs/supabase-financial-economic-investigation-origins.sql') !== files.indexOf('docs/supabase-financial-economic-investigations.sql')+1) issues.push(`${flow}: origem por evento deve seguir as investigações econômicas.`);
  if (files.indexOf('docs/supabase-financial-operating-context.sql') !== files.indexOf('docs/supabase-financial-crm-view-roundtrip.sql')+1) issues.push(`${flow}: projeções operacionais devem seguir os aliases estáveis de CRM.`);
  const sprint2 = files.indexOf('docs/supabase-sprint2-catalog-readiness.sql');
  const collections = files.indexOf('docs/arandu-mvp-collections.sql');
  const sprint5 = files.indexOf('docs/supabase-sprint5-pilot.sql');
  const platform = files.indexOf('docs/supabase-sprint6-12-platform.sql');
  const commercial = files.indexOf('docs/supabase-commercial.sql');
  const transactions = files.indexOf('docs/supabase-transactions-rbac-audit.sql');
  const orders = files.indexOf('docs/supabase-orders.sql');
  const orderStateMachine = files.indexOf('docs/supabase-order-state-machine.sql');
  const ordersHardening = files.indexOf('docs/supabase-orders-hardening.sql');
  const emailOutbox = files.indexOf('docs/supabase-transactional-email-outbox.sql');
  const retention = files.indexOf('docs/supabase-retention-controls.sql');
  const operationalStatus = files.indexOf('docs/supabase-operational-status.sql');
  const profileAccess = files.indexOf('docs/supabase-profile-access.sql');
  const trailCompleteness = files.indexOf('docs/supabase-operational-trail-completeness.sql');
  const emailFencing = files.indexOf('docs/supabase-email-outbox-fencing.sql');
  const production = files.indexOf('docs/supabase-production.sql');
  if (sprint2 === -1) issues.push(`${flow}: migration do Sprint 2 ausente.`);
  if (sprint5 === -1) issues.push(`${flow}: migration do Sprint 5 ausente.`);
  if (platform === -1) issues.push(`${flow}: migration dos Sprints 6 a 12 ausente.`);
  if (commercial === -1) issues.push(`${flow}: migration comercial canônica ausente.`);
  if (transactions === -1) issues.push(`${flow}: migration transacional/RLS ausente.`);
  if (orders === -1) issues.push(`${flow}: migration de pedidos ausente.`);
  if (orderStateMachine === -1) issues.push(`${flow}: máquina de estados de pedidos ausente.`);
  if (ordersHardening === -1) issues.push(`${flow}: hardening de pedidos ausente.`);
  if (emailOutbox === -1) issues.push(`${flow}: outbox transacional ausente.`);
  if (retention === -1) issues.push(`${flow}: controles de retenção ausentes.`);
  if (collections === -1) issues.push(`${flow}: migration de coleções públicas ausente.`);
  if (production === -1) issues.push(`${flow}: migration de produção ausente.`);
  if (sprint2 !== -1 && production !== -1 && sprint2 < production) issues.push(`${flow}: a migration do Sprint 2 precisa vir depois da camada de produção para fechar as políticas.`);
  if (sprint5 < sprint2) issues.push(`${flow}: a migration do Sprint 5 precisa vir depois do gate de catálogo.`);
  if (collections !== -1 && sprint2 !== -1 && collections < sprint2) issues.push(`${flow}: coleções precisam vir depois do gate de catálogo.`);
  if (collections !== -1 && sprint5 !== -1 && collections > sprint5) issues.push(`${flow}: coleções precisam vir antes da telemetria do piloto.`);
  if (platform !== -1 && sprint5 !== -1 && platform < sprint5) issues.push(`${flow}: hardening da plataforma precisa vir depois da migration do piloto.`);
  if (commercial !== -1 && platform !== -1 && commercial < platform) issues.push(`${flow}: tabelas comerciais precisam vir depois do hardening da plataforma.`);
  if (transactions !== -1 && commercial !== -1 && transactions < commercial) issues.push(`${flow}: transações/RLS precisam vir depois das tabelas comerciais.`);
  if (orders !== -1 && transactions !== -1 && orders < transactions) issues.push(`${flow}: pedidos precisam vir depois da camada transacional.`);
  if (orders !== -1 && orderStateMachine !== orders + 1) issues.push(`${flow}: state machine deve vir imediatamente depois de orders.`);
  if (orderStateMachine !== -1 && ordersHardening !== orderStateMachine + 1) issues.push(`${flow}: hardening deve vir imediatamente depois da state machine da PR #38.`);
  if (ordersHardening !== -1 && emailOutbox !== ordersHardening + 1) issues.push(`${flow}: outbox deve vir imediatamente depois do hardening de pedidos.`);
  if (emailOutbox !== -1 && retention !== emailOutbox + 1) issues.push(`${flow}: retenção deve vir imediatamente depois da outbox.`);
  if (operationalStatus === -1) issues.push(`${flow}: máquina de estados operacional ausente.`);
  if (retention !== -1 && operationalStatus !== retention + 1) issues.push(`${flow}: a máquina de estados operacional deve vir imediatamente depois dos controles de retenção.`);
  if (profileAccess === -1) issues.push(`${flow}: vínculo de conta e artista ausente.`);
  if (operationalStatus !== -1 && profileAccess !== operationalStatus + 1) issues.push(`${flow}: o vínculo de conta e artista deve vir imediatamente depois da máquina de estados operacional.`);
  if (trailCompleteness === -1) issues.push(`${flow}: trilha operacional completa ausente.`);
  if (profileAccess !== -1 && trailCompleteness !== profileAccess + 1) issues.push(`${flow}: a trilha completa deve vir imediatamente depois do vínculo de conta e artista.`);
  // O fencing da outbox foi escrito quando a retenção encerrava a sequência. Como
  // as migrations dos PRs #43–#45 entraram depois dela, ele deixou de ser o
  // último, mas continua imediatamente depois da trilha operacional completa.
  if (emailFencing === -1) issues.push(`${flow}: fencing da outbox ausente.`);
  if (trailCompleteness !== -1 && emailFencing !== trailCompleteness + 1) issues.push(`${flow}: o fencing da outbox deve vir imediatamente depois da trilha operacional completa.`);
  // A ampliação do vocabulário de eventos depende da tabela criada nos Sprints
  // 6 a 12 e encerra a sequência atual.
  const betaEvents = files.indexOf('docs/supabase-beta-conversion-events.sql');
  if (betaEvents === -1) issues.push(`${flow}: eventos de conversão da beta ausentes.`);
  if (betaEvents !== -1 && platform !== -1 && betaEvents < platform) issues.push(`${flow}: os eventos da beta precisam vir depois do hardening da plataforma.`);
  // O procurement financeiro B2B é aditivo e depende apenas de auth.users, mas
  // encerra a sequência para que a instalação limpa e o upgrade tenham a mesma
  // ordem canônica.
  const financial = files.indexOf('docs/supabase-financial-procurement.sql');
  if (financial === -1) issues.push(`${flow}: migration de procurement financeiro ausente.`);
  if (betaEvents !== -1 && financial !== betaEvents + 1) issues.push(`${flow}: o procurement financeiro deve vir imediatamente depois dos eventos de conversão da beta.`);
  // O endurecimento depende das tabelas e funções criadas pela migration
  // anterior, então vem logo depois dela e encerra a sequência.
  const financialHardening = files.indexOf('docs/supabase-financial-procurement-hardening.sql');
  if (financialHardening === -1) issues.push(`${flow}: endurecimento do procurement financeiro ausente.`);
  if (financial !== -1 && financialHardening !== financial + 1) issues.push(`${flow}: o endurecimento deve vir imediatamente depois do procurement financeiro.`);
  // Os controles de piloto dependem das tabelas e funções das duas anteriores.
  const financialPilot = files.indexOf('docs/supabase-financial-pilot.sql');
  if (financialPilot === -1) issues.push(`${flow}: controles de piloto financeiro ausentes.`);
  if (financialHardening !== -1 && financialPilot !== financialHardening + 1) issues.push(`${flow}: os controles de piloto devem vir imediatamente depois do endurecimento.`);
  const approvals = files.indexOf('docs/supabase-financial-enterprise-approvals.sql');
  if (approvals === -1) issues.push(`${flow}: aprovação empresarial ausente.`);
  if (financialPilot !== -1 && approvals !== financialPilot + 1) issues.push(`${flow}: a aprovação deve vir depois dos controles de piloto.`);
  const drafts = files.indexOf('docs/supabase-financial-enterprise-drafts.sql');
  if (drafts === -1) issues.push(`${flow}: rascunhos persistidos ausentes.`);
  if (approvals !== -1 && drafts !== approvals + 1) issues.push(`${flow}: rascunhos devem vir depois de aprovações.`);
  const collaboration = files.indexOf('docs/supabase-financial-collaboration.sql');
  if (collaboration === -1) issues.push(`${flow}: colaboração financeira ausente.`);
  if (drafts !== -1 && collaboration !== drafts + 1) issues.push(`${flow}: colaboração deve vir depois dos rascunhos.`);
  const search = files.indexOf('docs/supabase-financial-operational-search.sql');
  if (search === -1) issues.push(`${flow}: busca financeira ausente.`);
  if (collaboration !== -1 && search !== collaboration + 1) issues.push(`${flow}: busca deve vir depois da colaboração.`);
  const renewals = files.indexOf('docs/supabase-financial-renewals.sql');
  if (renewals === -1) issues.push(`${flow}: renovação financeira ausente.`);
  if (search !== -1 && renewals !== search + 1) issues.push(`${flow}: renovação deve vir depois da busca.`);
  const editor = files.indexOf('docs/supabase-financial-rfq-editor.sql');
  if (editor === -1) issues.push(`${flow}: editor persistente de RFQ ausente.`);
  if (renewals !== -1 && editor !== renewals + 1) issues.push(`${flow}: editor deve vir depois da renovação.`);
  const revisions = files.indexOf('docs/supabase-financial-rfq-revisions.sql');
  if (revisions === -1) issues.push(`${flow}: revisões publicadas de RFQ ausentes.`);
  if (editor !== -1 && revisions !== editor + 1) issues.push(`${flow}: revisões devem vir depois do editor.`);
  const delivery = files.indexOf('docs/supabase-financial-delivery.sql');
  if (delivery === -1) issues.push(`${flow}: entrega operacional (threads, e-mail de aviso, agenda de renovação) ausente.`);
  if (revisions !== -1 && delivery !== revisions + 1) issues.push(`${flow}: entrega operacional deve vir depois das revisões.`);
  const pilotGrade = files.indexOf('docs/supabase-financial-pilot-grade.sql');
  if (pilotGrade === -1) issues.push(`${flow}: rodada de piloto (documentos privados, identidade, console operacional) ausente.`);
  if (delivery !== -1 && pilotGrade !== -1 && pilotGrade !== delivery + 1) issues.push(`${flow}: rodada de piloto deve vir depois da entrega operacional.`);
  const pilotOperations = files.indexOf('docs/supabase-financial-pilot-operations.sql');
  if (pilotOperations === -1) issues.push(`${flow}: operação do piloto (vínculo de convite, janela de upload) ausente.`);
  if (pilotGrade !== -1 && pilotOperations !== -1 && pilotOperations !== pilotGrade + 1) issues.push(`${flow}: operação do piloto deve vir depois da rodada de piloto.`);
  const finalHardening = files.indexOf('docs/supabase-financial-final-hardening.sql');
  if (finalHardening === -1) issues.push(`${flow}: hardening final (finance_ops e destinatário do convite) ausente.`);
  if (pilotOperations !== -1 && finalHardening !== -1 && finalHardening !== pilotOperations + 1) issues.push(`${flow}: hardening final deve vir depois da operação do piloto.`);
  const surfaceHardening = files.indexOf('docs/supabase-financial-pilot-surface-hardening.sql');
  if (surfaceHardening === -1) issues.push(`${flow}: hardening da superfície do piloto (advisors, grants diretos, views legadas) ausente.`);
  if (finalHardening !== -1 && surfaceHardening !== -1 && surfaceHardening !== finalHardening + 1) issues.push(`${flow}: hardening da superfície deve vir depois do hardening final.`);
  const approvalHandoff = files.indexOf('docs/supabase-financial-approval-handoff.sql');
  if (approvalHandoff === -1) issues.push(`${flow}: aviso ao próximo aprovador (aprovação sequencial) ausente.`);
  if (surfaceHardening !== -1 && approvalHandoff !== -1 && approvalHandoff !== surfaceHardening + 1) issues.push(`${flow}: aviso ao próximo aprovador deve vir depois do hardening da superfície.`);
  const passport = files.indexOf('docs/supabase-financial-passport.sql');
  if (passport === -1) issues.push(`${flow}: Financial Passport v2 (proveniência, histórico e snapshot do perfil) ausente.`);
  if (approvalHandoff !== -1 && passport !== -1 && passport !== approvalHandoff + 1) issues.push(`${flow}: Financial Passport deve vir depois do aviso ao próximo aprovador.`);
  const multiEntity = files.indexOf('docs/supabase-financial-multi-entity.sql');
  if (multiEntity === -1) issues.push(`${flow}: fundação multi-entity (entidades legais, escopo por membro, RLS por entidade) ausente.`);
  if (passport !== -1 && multiEntity !== -1 && multiEntity !== passport + 1) issues.push(`${flow}: multi-entity deve vir depois do Financial Passport.`);
  const contractsV2 = files.indexOf('docs/supabase-financial-contracts-v2.sql');
  if (contractsV2 === -1) issues.push(`${flow}: Contract Center v2 (termos versionados, aditivos, marcos) ausente.`);
  if (multiEntity !== -1 && contractsV2 !== -1 && contractsV2 !== multiEntity + 1) issues.push(`${flow}: Contract Center v2 deve vir depois do multi-entity.`);
  const relationshipsPortfolio = files.indexOf('docs/supabase-financial-relationships-portfolio.sql');
  if (relationshipsPortfolio === -1) issues.push(`${flow}: Relationship & Portfolio (provedores, facilities, garantias) ausente.`);
  if (contractsV2 !== -1 && relationshipsPortfolio !== -1 && relationshipsPortfolio !== contractsV2 + 1) issues.push(`${flow}: Relationship & Portfolio (provedores, facilities, garantias) deve vir depois de ${'docs/supabase-financial-contracts-v2.sql'}.`);
  if (relationshipsPortfolio !== -1 && relationshipsPortfolio !== files.indexOf('docs/supabase-financial-passport-entities.sql') - 1) issues.push(`${flow}: Relationship & Portfolio (provedores, facilities, garantias) deve preceder Passport por entidade.`);
  if (files.indexOf('docs/supabase-financial-graph.sql') !== files.indexOf('docs/supabase-financial-passport-entities.sql') + 1) issues.push(`${flow}: Graph deve seguir Passport por entidade.`);
  if (files.indexOf('docs/supabase-financial-policy-engine.sql') !== files.indexOf('docs/supabase-financial-graph.sql') + 1) issues.push(`${flow}: Policy Engine v2 deve seguir o Graph.`);
  if (files.indexOf('docs/supabase-financial-public-api.sql') !== files.indexOf('docs/supabase-financial-policy-engine.sql') + 1) issues.push(`${flow}: Public API/Webhooks deve seguir o Policy Engine v2.`);
  if (files.indexOf('docs/supabase-financial-sso.sql') !== files.indexOf('docs/supabase-financial-public-api.sql') + 1) issues.push(`${flow}: Enterprise SSO deve seguir a Public API/Webhooks.`);
  if (files.indexOf('docs/supabase-financial-operational-resilience.sql') !== files.indexOf('docs/supabase-financial-sso.sql') + 1) issues.push(`${flow}: Operational Resilience deve seguir SSO.`);
  if (files.indexOf('docs/supabase-financial-data-governance.sql') !== files.indexOf('docs/supabase-financial-operational-resilience.sql') + 1) issues.push(`${flow}: Data Governance deve seguir Operational Resilience.`);
  if (files.indexOf('docs/supabase-financial-legacy-art-decommission.sql') !== files.indexOf('docs/supabase-financial-data-governance.sql') + 1) issues.push(`${flow}: Aposentadoria da vertical de arte deve seguir Data Governance.`);
  if (files.indexOf('docs/supabase-financial-p0-closure.sql') !== files.indexOf('docs/supabase-financial-legacy-art-decommission.sql') + 1) issues.push(`${flow}: P0 closure deve seguir a aposentadoria da vertical de arte.`);
}

// Catraca de inventário: todo .sql direto em docs/ é migration do manifesto,
// e todo rollback aponta para uma migration do manifesto. Um SQL fora dos dois
// (ex.: hotfix substituído que voltou por merge tardio) seria aplicável por
// engano. Arquivos SQL que não são migration moram fora de docs/ (ops/sql, tests).
const NON_MIGRATION_SQL = new Set([]);
const listed = new Set(Object.values(manifest).flat());
for (const file of fs.readdirSync(path.join(root, 'docs')).filter((name) => name.endsWith('.sql'))) {
  const relative = `docs/${file}`;
  if (!listed.has(relative) && !NON_MIGRATION_SQL.has(relative)) issues.push(`inventário: ${relative} não está em supabase-migrations.json (migration órfã ou substituída — remova ou registre).`);
}
for (const file of fs.readdirSync(path.join(root, 'docs/rollback')).filter((name) => name.endsWith('.sql'))) {
  const target = `docs/${file.replace(/\.rollback\.sql$/, '.sql')}`;
  if (!file.endsWith('.rollback.sql') || !listed.has(target)) issues.push(`inventário: rollback docs/rollback/${file} sem migration correspondente no manifesto.`);
}

console.log('Arandu Migration Order Check');
console.log(`Fluxos: ${Object.keys(manifest).length}`);
console.log(`Erros: ${issues.length}`);
issues.forEach((issue) => console.error(`- ${issue}`));
if (issues.length) process.exit(1);
