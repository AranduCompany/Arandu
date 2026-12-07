// Política de recuperação proporcional da Demo (issue #366, docs/ops/DEMO_REMOTE_RELEASE.md).
//
// Dois caminhos, decididos só por fatos verificados, nunca por flag:
//   FULL_RECOVERY   Production, staging, Pilot legado, dados reais ou desconhecidos.
//                   Exige o recovery integral (#365: export criptografado, custódia,
//                   restore isolado, drill). Nada aqui o relaxa.
//   DEMO_PROPORTIONAL  Somente a Demo canônica (ref, ARANDU_ENV e banco conferidos),
//                   com TODOS os dados classificados como fictícios. Evidência exigida:
//                   snapshot remoto restaurado em PostgreSQL 17 descartável (mesmo
//                   hash), migrations ensaiadas na cópia (apply, probes, rollback,
//                   reaplicação) e, se houver estado de visitante que o seed não
//                   regenera, preservação em ciphertext num destino privado aprovado.
//
// Puro: sem I/O. Toda incerteza vira NO-GO com código específico.
import { DEMO_REF } from './release-migration-guard.mjs';

export const POLICY_VERSION = 1;
export const PATHS = Object.freeze({ full: 'FULL_RECOVERY', demo: 'DEMO_PROPORTIONAL' });
export const MAX_EVIDENCE_AGE_HOURS = 6;

const int = (v) => Number.isSafeInteger(v) && v >= 0;

/**
 * Caminho de recuperação. Só retorna DEMO_PROPORTIONAL quando ambiente
 * declarado, ref da conexão e marcador do banco concordam em Demo. Qualquer
 * outro ambiente — inclusive "demo" com ref de outro projeto — é FULL_RECOVERY.
 */
export function recoveryPath({ declaredEnvironment, connectionRef, databaseEnvironment } = {}) {
  const demo = declaredEnvironment === 'demo' && connectionRef === DEMO_REF && databaseEnvironment === 'demo';
  return demo ? PATHS.demo : PATHS.full;
}

/** Classificação dos dados a partir do inventário (ops/sql/demo-recovery-inventory.sql). */
export function classifyData(inventory) {
  const problems = [];
  const u = inventory?.users, o = inventory?.organizations, a = inventory?.auth, s = inventory?.storage, w = inventory?.workspaces;
  if (!u || !int(u.total) || !int(u.fictitious) || !int(u.unclassified)) problems.push(['DATA_INVENTORY_INVALID', 'Inventário de usuários ausente ou inválido.']);
  else if (u.unclassified > 0 || u.fictitious !== u.total) problems.push(['DATA_UNCLASSIFIED_USERS', `${u.unclassified} conta(s) fora dos domínios fictícios: dados reais ou desconhecidos.`]);
  if (!o || !int(o.total) || !int(o.unclassified)) problems.push(['DATA_INVENTORY_INVALID', 'Inventário de organizações ausente ou inválido.']);
  else if (o.unclassified > 0) problems.push(['DATA_UNCLASSIFIED_ORGANIZATIONS', `${o.unclassified} organização(ões) com membro ou criador não fictício.`]);
  if (!a || !int(a.non_email_identities) || !int(a.mfa_factors) || !int(a.sso_providers)) problems.push(['DATA_INVENTORY_INVALID', 'Inventário de Auth ausente ou inválido.']);
  else if (a.non_email_identities + a.mfa_factors + a.sso_providers > 0) problems.push(['AUTH_STATE_NOT_REGENERABLE', 'Identidades externas, MFA ou SSO não são recriados pelo seed.']);
  if (!s || !int(s.objects) || !int(s.objects_outside_fictitious_orgs) || !int(s.public_buckets)) problems.push(['DATA_INVENTORY_INVALID', 'Inventário de Storage ausente ou inválido.']);
  else {
    if (s.objects_outside_fictitious_orgs > 0) problems.push(['STORAGE_UNCLASSIFIED', `${s.objects_outside_fictitious_orgs} objeto(s) fora de organizações fictícias.`]);
    if (s.public_buckets > 0) problems.push(['STORAGE_PUBLIC_BUCKET', 'Bucket público na Demo.']);
  }
  if (!w || !int(w.claimed_valid) || !int(w.provisioning)) problems.push(['DATA_INVENTORY_INVALID', 'Inventário de workspaces ausente ou inválido.']);
  return { fictitious: problems.length === 0, problems };
}

/**
 * Estado que a reconstrução canônica NÃO recria: workspaces reivindicados
 * válidos (sessões de visitantes e o que criaram). Conteúdo de visitante não é
 * "fictício descartável" só por estar na Demo.
 */
export function nonRegenerableState(inventory) {
  const claimed = inventory?.workspaces?.claimed_valid ?? null;
  const orgs = inventory?.visitor_state?.organizations ?? null;
  if (!int(claimed) || !int(orgs)) return { known: false, present: true };
  return { known: true, present: claimed > 0 || orgs > 0, claimed_valid: claimed, next_expiry: inventory.workspaces.claimed_valid_next_expiry || null };
}

// Estado de visitante comparável: organizações/eventos de sessões válidas e
// distribuição de status dos workspaces (claim muda o status). Chaves ordenadas
// para não depender da ordem do agregado SQL.
const canonicalJson = (value) => JSON.stringify(value, (_, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v));
export function visitorFingerprint(inventory) {
  return canonicalJson({ visitor_state: inventory?.visitor_state ?? null, by_status: inventory?.workspaces?.by_status ?? null, provisioning: inventory?.workspaces?.provisioning ?? null });
}
// `before` é o inventário lido ANTES do dump do snapshot; `inventory` é o lido na
// decisão. Qualquer mudança entre os dois significa dado fora do ciphertext.
export function visitorBaselineProblems(before, inventory) {
  if (!before) return [['VISITOR_BASELINE_MISSING', 'Linha de base do estado de visitante ausente: não há como provar que nada mudou após o snapshot.']];
  if (!inventory?.visitor_state || !before.visitor_state) return [['VISITOR_STATE_UNKNOWN', 'Estado de visitante não determinado no inventário.']];
  if (visitorFingerprint(before) !== visitorFingerprint(inventory)) return [['VISITOR_STATE_CHANGED_SINCE_SNAPSHOT', 'Estado de visitante mudou entre a leitura anterior ao snapshot e a decisão: dado pode estar fora do ciphertext custodiado.']];
  return [];
}

/**
 * Decisão para APLICAR migrations na Demo pelo caminho proporcional.
 * `evidence` vem do ensaio remoto (scripts/demo/remote-release.mjs rehearse);
 * `preservation` do passo de ciphertext (destino aprovado e transferência verificada);
 * `before` é a linha de base do visitante lida antes do dump.
 */
export function decideDemoRelease({ declaredEnvironment, connectionRef, inventory, before, evidence, preservation, lock, authorization, now = Date.now() } = {}) {
  const nogo = [];
  const add = (code, message) => nogo.push({ code, message });
  const path = recoveryPath({ declaredEnvironment, connectionRef, databaseEnvironment: inventory?.deployment_environment });
  if (path !== PATHS.demo) {
    add('FULL_RECOVERY_REQUIRED', 'Ambiente não comprovadamente Demo: use o recovery integral (scripts/recovery/orchestrate.mjs).');
    return { path, go: false, nogo };
  }
  if (inventory.postgres_major !== 17) add('SOURCE_MAJOR_MISMATCH', 'Origem não é PostgreSQL 17.');
  if (!/^financial-[a-z0-9-]+$/.test(String(inventory.schema_version || ''))) add('SOURCE_SCHEMA_UNKNOWN', 'Marcador de schema ausente.');
  for (const [code, message] of classifyData(inventory).problems) add(code, message);
  if (inventory.workspaces?.provisioning > 0) add('POOL_PROVISIONING_ACTIVE', 'Há workspace em provisionamento: aguarde o seed ou rode a reconciliação canônica (workflow do pool, ação cleanup; órfão legado sem heartbeat só após 6 h).');

  // Evidência do ensaio: mesmo artefato, recente, completa.
  const age = (now - Date.parse(evidence?.generated_at || '')) / 3600000;
  if (!evidence || evidence.result !== 'passed') add('REHEARSAL_MISSING', 'Ensaio remoto ausente ou reprovado.');
  else {
    if (!(age >= 0 && age <= MAX_EVIDENCE_AGE_HOURS)) add('EVIDENCE_STALE', `Evidência fora da janela de ${MAX_EVIDENCE_AGE_HOURS} h.`);
    if (evidence.source_ref !== DEMO_REF || evidence.source_schema !== inventory.schema_version) add('EVIDENCE_SOURCE_MISMATCH', 'Evidência é de outra origem ou outro marcador de schema.');
    if (!/^[a-f0-9]{64}$/.test(evidence.snapshot_sha256 || '') || evidence.restore?.backup_sha256 !== evidence.snapshot_sha256) add('EVIDENCE_HASH_MISMATCH', 'Restore não é do mesmo snapshot.');
    for (const check of ['restore', 'migrations_applied', 'post_migration_probes', 'rollback', 'reapply', 'isolation_canary']) {
      if (evidence.checks?.[check] !== 'PASS') add('REHEARSAL_INCOMPLETE', `Ensaio sem ${check} aprovado.`);
    }
  }
  // Ponto de recuperação hospedado: o snapshot pré-apply é SEMPRE custodiado em
  // ciphertext verificado num destino privado, com ou sem visitante. Sem ele não
  // existe retorno ao estado anterior (ver decideDemoRecovery).
  const state = nonRegenerableState(inventory);
  if (!state.known) add('STATE_UNKNOWN', 'Não foi possível determinar sessões de visitante válidas.');
  const p = preservation || {};
  if (!p.destination_approved) add('PRESERVATION_DESTINATION_MISSING', state.present
    ? `${state.claimed_valid} sessão(ões) de visitante válida(s) e nenhum destino privado aprovado para o ciphertext.`
    : 'Ponto de recuperação hospedado sem destino privado aprovado para o ciphertext.');
  else if (p.ciphertext_sha256 !== p.uploaded_sha256 || !/^[a-f0-9]{64}$/.test(p.ciphertext_sha256 || '')) add('PRESERVATION_TRANSFER_UNVERIFIED', 'Integridade da transferência do ciphertext não comprovada.');
  else if (p.plaintext_sha256 !== evidence?.snapshot_sha256) add('PRESERVATION_SNAPSHOT_MISMATCH', 'Ciphertext não é do snapshot ensaiado.');
  for (const [code, message] of visitorBaselineProblems(before, inventory)) add(code, message);
  if (!lock?.held || lock.holder_matches !== true) add('LOCK_NOT_HELD', 'Lease do pool não está com este release: manutenção concorrente possível.');
  if (!authorization || !/^[A-Za-z0-9][A-Za-z0-9._:/#-]{7,119}$/.test(authorization) || /eyJ|postgres|@/.test(authorization)) add('AUTHORIZATION_MISSING', 'Referência de autorização específica ausente ou inválida.');
  return { path, go: nogo.length === 0, nogo, non_regenerable: state };
}

/**
 * Reconstrução canônica (seed/manifesto) como recuperação: alternativa de
 * política, NUNCA equivalente ao restore do snapshot. Só elegível se o estado
 * não regenerável estiver ausente (ou preservado) e o owner aprovar janela e risco.
 */
export function reconstructionEligibility({ inventory, preservationVerified = false, ownerApproval } = {}) {
  const reasons = [];
  if (inventory?.deployment_environment !== 'demo') reasons.push('Somente na Demo canônica.');
  if (!classifyData(inventory).fictitious) reasons.push('Dados não comprovadamente fictícios.');
  const state = nonRegenerableState(inventory);
  if (!state.known || (state.present && !preservationVerified)) reasons.push('Há sessões de visitante válidas sem preservação verificada.');
  if (!ownerApproval || !/^[A-Za-z0-9][A-Za-z0-9._:/#-]{7,119}$/.test(ownerApproval)) reasons.push('Aprovação do owner (janela e risco residual) ausente.');
  return { eligible: reasons.length === 0, reasons, equivalence: 'NOT_EQUIVALENT_TO_SNAPSHOT_RESTORE' };
}

export const RECOVERY_CHECKS = Object.freeze(['snapshot_restore_marker', 'snapshot_restore_state', 'hosted_rollback_marker', 'hosted_rollback_state', 'post_restore_probes']);
const REHEARSAL_MAX_AGE_HOURS = 6;

/**
 * Decisão para RETORNAR a Demo hospedada ao snapshot pré-apply (recuperação
 * in-place). Fail-closed em tudo que não for comprovado:
 * - banco atual é exatamente o estado que o apply deixou (`afterSchema`);
 * - nenhuma sessão de visitante válida existe agora (o restore descartaria dado
 *   de visitante posterior ao snapshot, que não é regenerável sem preservação);
 * - snapshot: hash do plaintext = hash esperado do custodiado; ciphertext verificado
 *   contra o hash do manifesto de custódia; marcador do snapshot = `custody.schema_version`;
 * - ensaio da recuperação na cópia descartável, recente, do MESMO snapshot, com
 *   todas as verificações de RECOVERY_CHECKS aprovadas;
 * - lease do pool com este release; autorização específica da recuperação,
 *   distinta da autorização de release.
 */
export function decideDemoRecovery({ inventory, afterSchema, custody, rehearsal, lock, authorization, releaseAuthorization, newData, now = Date.now() } = {}) {
  const nogo = [];
  const add = (code, message) => nogo.push({ code, message });
  const path = recoveryPath({ declaredEnvironment: 'demo', connectionRef: DEMO_REF, databaseEnvironment: inventory?.deployment_environment });
  if (path !== PATHS.demo) { add('FULL_RECOVERY_REQUIRED', 'Ambiente não comprovadamente Demo: use o recovery integral.'); return { path, go: false, nogo }; }
  if (!/^financial-[a-z0-9-]+$/.test(String(afterSchema || '')) || inventory.schema_version !== afterSchema) add('CURRENT_STATE_UNEXPECTED', `Banco atual em ${inventory?.schema_version ?? 'marcador ausente'}; recuperação só parte do estado deixado pelo apply (${afterSchema}).`);
  for (const [code, message] of classifyData(inventory).problems) add(code, message);
  const state = nonRegenerableState(inventory);
  if (!state.known) add('STATE_UNKNOWN', 'Não foi possível determinar sessões de visitante válidas.');
  else if (state.present) add('VISITOR_STATE_PRESENT', `${state.claimed_valid} sessão(ões) de visitante válida(s): o restore as descartaria. Aguarde a expiração ou a janela sem visitantes.`);

  const c = custody || {};
  if (!/^financial-[a-z0-9-]+$/.test(String(c.schema_version || '')) || c.schema_version === afterSchema) add('CUSTODY_SCHEMA_INVALID', 'Marcador do snapshot ausente ou igual ao estado pós-apply.');
  if (!/^[a-f0-9]{64}$/.test(c.expected_plaintext_sha256 || '') || c.verified_plaintext_sha256 !== c.expected_plaintext_sha256) add('CUSTODY_PLAINTEXT_MISMATCH', 'Hash do snapshot descriptografado não confere com a custódia.');
  if (!/^[a-f0-9]{64}$/.test(c.expected_ciphertext_sha256 || '') || c.verified_ciphertext_sha256 !== c.expected_ciphertext_sha256) add('CUSTODY_CIPHERTEXT_MISMATCH', 'Hash do ciphertext baixado não confere com o manifesto de custódia.');

  const age = (now - Date.parse(rehearsal?.generated_at || '')) / 3600000;
  if (!rehearsal || rehearsal.result !== 'passed') add('RECOVERY_REHEARSAL_MISSING', 'Ensaio da recuperação ausente ou reprovado.');
  else {
    if (!(age >= 0 && age <= REHEARSAL_MAX_AGE_HOURS)) add('RECOVERY_REHEARSAL_STALE', `Ensaio fora da janela de ${REHEARSAL_MAX_AGE_HOURS} h.`);
    if (rehearsal.snapshot_sha256 !== c.expected_plaintext_sha256) add('RECOVERY_REHEARSAL_SNAPSHOT_MISMATCH', 'Ensaio não é do snapshot custodiado.');
    for (const check of RECOVERY_CHECKS) if (rehearsal.checks?.[check] !== 'PASS') add('RECOVERY_REHEARSAL_INCOMPLETE', `Ensaio sem ${check} aprovado.`);
  }
  // Linhas nas tabelas criadas pelas migrations: o rollback as descarta. Exige aceite explícito do owner.
  const valid0 = (v) => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/#-]{7,119}$/.test(v) && !/eyJ|postgres|@/.test(v);
  if (!Number.isSafeInteger(newData?.rows)) add('NEW_DATA_UNKNOWN', 'Contagem das tabelas criadas pelas migrations ausente.');
  else if (newData.rows > 0 && !valid0(newData.accepted_reference)) add('NEW_DATA_NOT_ACCEPTED', `${newData.rows} linha(s) em ${newData.tables?.length ?? 0} tabela(s) criadas pelas migrations: o rollback as descartaria. Exige aceite explícito do owner.`);
  if (!lock?.held || lock.holder_matches !== true) add('LOCK_NOT_HELD', 'Lease do pool não está com esta recuperação.');
  const valid = (v) => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/#-]{7,119}$/.test(v) && !/eyJ|postgres|@/.test(v);
  if (!valid(authorization)) add('RECOVERY_AUTHORIZATION_MISSING', 'Autorização específica da recuperação ausente ou inválida.');
  else if (authorization === releaseAuthorization) add('RECOVERY_AUTHORIZATION_NOT_DISTINCT', 'A recuperação exige autorização própria, não a do release.');
  return { path, go: nogo.length === 0, nogo, non_regenerable: state };
}
