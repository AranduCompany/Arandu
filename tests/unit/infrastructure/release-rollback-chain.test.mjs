import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { rollbackContract, planRollbackChain, executeRollbackChain, RollbackChainError } from '../../../lib/release-rollback-chain.mjs';
import { selectPendingSections } from '../../../lib/release-migration-guard.mjs';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'docs/supabase-migrations.json'), 'utf8')).existingDatabase;
const rollbackOf = (file) => file.replace(/^docs\//, 'docs/rollback/').replace(/\.sql$/, '.rollback.sql');
const readSql = (file) => fs.readFileSync(path.join(root, file), 'utf8');
// Migrations pendentes a partir de um marcador, pela mesma seleção do executor.
const pendingFrom = (schema) => selectPendingSections(manifest.map((file) => ({ file, content: readSql(file).trim() })), schema)
  .map((s) => ({ file: s.file, rollback: rollbackOf(s.file), expectedBefore: s.expectedBefore, expectedAfter: s.expectedAfter }));
const realRollback = (m) => readSql(m.rollback);

test('contratos dos catorze rollbacks reais: doze versionados e dois legados', () => {
  const expected = {
    'docs/rollback/supabase-financial-di-monitor.rollback.sql': { mode: 'versioned', target: 'financial-economic-missions-1' },
    'docs/rollback/supabase-financial-di-captures.rollback.sql': { mode: 'versioned', target: 'financial-award-group-contracts-1' },
    'docs/rollback/supabase-financial-invite-integrity.rollback.sql': { mode: 'legacy', target: null },
    'docs/rollback/supabase-financial-demo-pool-integrity.rollback.sql': { mode: 'legacy', target: null },
    'docs/rollback/supabase-financial-split-award.rollback.sql': { mode: 'versioned', target: 'financial-demo-pool-integrity-1' },
    'docs/rollback/supabase-financial-negotiation-rounds.rollback.sql': { mode: 'versioned', target: 'financial-split-award-1' },
    'docs/rollback/supabase-financial-negotiation-rounds-list.rollback.sql': { mode: 'versioned', target: 'financial-negotiation-rounds-1' },
    'docs/rollback/supabase-financial-negotiation-sod.rollback.sql': { mode: 'versioned', target: 'financial-negotiation-rounds-list-1' },
    'docs/rollback/supabase-financial-negotiation-corporate-decision.rollback.sql': { mode: 'versioned', target: 'financial-negotiation-sod-1' },
    'docs/rollback/supabase-financial-lab-scenarios.rollback.sql': { mode: 'versioned', target: 'financial-negotiation-corporate-decision-1' },
    'docs/rollback/supabase-financial-split-award-approval.rollback.sql': { mode: 'versioned', target: 'financial-lab-scenarios-1' },
    'docs/rollback/supabase-financial-award-group-contracts.rollback.sql': { mode: 'versioned', target: 'financial-split-award-approval-1' },
    'docs/rollback/supabase-financial-economic-missions.rollback.sql': { mode: 'versioned', target: 'financial-di-captures-1' },
    'docs/rollback/supabase-financial-economic-mission-engine.rollback.sql': { mode: 'versioned', target: 'financial-di-monitor-1' },
    'docs/rollback/supabase-financial-economic-investigations.rollback.sql': { mode: 'versioned', target: 'financial-sgs-ipca-1' },
    'docs/rollback/supabase-financial-economic-notifications.rollback.sql': { mode: 'versioned', target: 'financial-mission-followups-1' },
    'docs/rollback/supabase-financial-mission-followups.rollback.sql': { mode: 'versioned', target: 'financial-divergence-missions-1' },
    'docs/rollback/supabase-financial-divergence-missions.rollback.sql': { mode: 'versioned', target: 'financial-economic-investigation-origins-1' },
    'docs/rollback/supabase-financial-economic-investigation-origins.rollback.sql': { mode: 'versioned', target: 'financial-economic-investigations-1' },
    'docs/rollback/supabase-financial-sgs-ipca.rollback.sql': { mode: 'versioned', target: 'financial-facility-payments-1' },
    'docs/rollback/supabase-financial-facility-payments.rollback.sql': { mode: 'versioned', target: 'financial-economic-mission-engine-1' }
  };
  for (const [file, contract] of Object.entries(expected)) assert.deepEqual(rollbackContract(readSql(file), file), contract, file);
});

test('cadeia atual (demo-pool-integrity-1): rollbacks em ordem inversa com marcadores encadeados', () => {
  const pending = pendingFrom('financial-demo-pool-integrity-1');
  assert.equal(pending.length, 19);
  const plan = planRollbackChain({ pending, origin: 'financial-demo-pool-integrity-1', rollbackSql: realRollback });
  assert.deepEqual(plan.steps.map(({ rollback, before, after, mode }) => [path.basename(rollback), before, after, mode]), [
    ['supabase-financial-economic-notifications.rollback.sql', 'financial-economic-notifications-1', 'financial-mission-followups-1', 'versioned'],
    ['supabase-financial-mission-followups.rollback.sql', 'financial-mission-followups-1', 'financial-divergence-missions-1', 'versioned'],
    ['supabase-financial-divergence-missions.rollback.sql', 'financial-divergence-missions-1', 'financial-economic-investigation-origins-1', 'versioned'],
    ['supabase-financial-economic-investigation-origins.rollback.sql', 'financial-economic-investigation-origins-1', 'financial-economic-investigations-1', 'versioned'],
    ['supabase-financial-economic-investigations.rollback.sql', 'financial-economic-investigations-1', 'financial-sgs-ipca-1', 'versioned'],
    ['supabase-financial-sgs-ipca.rollback.sql', 'financial-sgs-ipca-1', 'financial-facility-payments-1', 'versioned'],
    ['supabase-financial-facility-payments.rollback.sql', 'financial-facility-payments-1', 'financial-economic-mission-engine-1', 'versioned'],
    ['supabase-financial-economic-mission-engine.rollback.sql', 'financial-economic-mission-engine-1', 'financial-di-monitor-1', 'versioned'],
    ['supabase-financial-di-monitor.rollback.sql', 'financial-di-monitor-1', 'financial-economic-missions-1', 'versioned'],
    ['supabase-financial-economic-missions.rollback.sql', 'financial-economic-missions-1', 'financial-di-captures-1', 'versioned'],
    ['supabase-financial-di-captures.rollback.sql', 'financial-di-captures-1', 'financial-award-group-contracts-1', 'versioned'],
    ['supabase-financial-award-group-contracts.rollback.sql', 'financial-award-group-contracts-1', 'financial-split-award-approval-1', 'versioned'],
    ['supabase-financial-split-award-approval.rollback.sql', 'financial-split-award-approval-1', 'financial-lab-scenarios-1', 'versioned'],
    ['supabase-financial-lab-scenarios.rollback.sql', 'financial-lab-scenarios-1', 'financial-negotiation-corporate-decision-1', 'versioned'],
    ['supabase-financial-negotiation-corporate-decision.rollback.sql', 'financial-negotiation-corporate-decision-1', 'financial-negotiation-sod-1', 'versioned'],
    ['supabase-financial-negotiation-sod.rollback.sql', 'financial-negotiation-sod-1', 'financial-negotiation-rounds-list-1', 'versioned'],
    ['supabase-financial-negotiation-rounds-list.rollback.sql', 'financial-negotiation-rounds-list-1', 'financial-negotiation-rounds-1', 'versioned'],
    ['supabase-financial-negotiation-rounds.rollback.sql', 'financial-negotiation-rounds-1', 'financial-split-award-1', 'versioned'],
    ['supabase-financial-split-award.rollback.sql', 'financial-split-award-1', 'financial-demo-pool-integrity-1', 'versioned']
  ]);
  assert.equal(plan.predicted_final, 'financial-demo-pool-integrity-1');
  assert.equal(plan.reset_required, false, 'origem e estado final coincidem: sem reset');
});

test('cadeia real a partir de arandu-10-1: dois legados no fim (invite, demo-pool) e doze versionados', () => {
  const pending = pendingFrom('financial-arandu-10-1');
  assert.deepEqual(pending.map((p) => path.basename(p.file)), ['supabase-financial-invite-integrity.sql', 'supabase-financial-demo-pool-integrity.sql',
    'supabase-financial-split-award.sql', 'supabase-financial-negotiation-rounds.sql', 'supabase-financial-negotiation-rounds-list.sql', 'supabase-financial-negotiation-sod.sql',
    'supabase-financial-negotiation-corporate-decision.sql', 'supabase-financial-lab-scenarios.sql', 'supabase-financial-split-award-approval.sql', 'supabase-financial-award-group-contracts.sql', 'supabase-financial-di-captures.sql', 'supabase-financial-economic-missions.sql', 'supabase-financial-di-monitor.sql', 'supabase-financial-economic-mission-engine.sql', 'supabase-financial-facility-payments.sql', 'supabase-financial-sgs-ipca.sql', 'supabase-financial-economic-investigations.sql', 'supabase-financial-economic-investigation-origins.sql', 'supabase-financial-divergence-missions.sql', 'supabase-financial-mission-followups.sql', 'supabase-financial-economic-notifications.sql']);
  const plan = planRollbackChain({ pending, origin: 'financial-arandu-10-1', rollbackSql: realRollback });
  assert.deepEqual(plan.steps.map(({ rollback, mode, before, after }) => [path.basename(rollback), mode, before, after]), [
    ['supabase-financial-economic-notifications.rollback.sql', 'versioned', 'financial-economic-notifications-1', 'financial-mission-followups-1'],
    ['supabase-financial-mission-followups.rollback.sql', 'versioned', 'financial-mission-followups-1', 'financial-divergence-missions-1'],
    ['supabase-financial-divergence-missions.rollback.sql', 'versioned', 'financial-divergence-missions-1', 'financial-economic-investigation-origins-1'],
    ['supabase-financial-economic-investigation-origins.rollback.sql', 'versioned', 'financial-economic-investigation-origins-1', 'financial-economic-investigations-1'],
    ['supabase-financial-economic-investigations.rollback.sql', 'versioned', 'financial-economic-investigations-1', 'financial-sgs-ipca-1'],
    ['supabase-financial-sgs-ipca.rollback.sql', 'versioned', 'financial-sgs-ipca-1', 'financial-facility-payments-1'],
    ['supabase-financial-facility-payments.rollback.sql', 'versioned', 'financial-facility-payments-1', 'financial-economic-mission-engine-1'],
    ['supabase-financial-economic-mission-engine.rollback.sql', 'versioned', 'financial-economic-mission-engine-1', 'financial-di-monitor-1'],
    ['supabase-financial-di-monitor.rollback.sql', 'versioned', 'financial-di-monitor-1', 'financial-economic-missions-1'],
    ['supabase-financial-economic-missions.rollback.sql', 'versioned', 'financial-economic-missions-1', 'financial-di-captures-1'],
    ['supabase-financial-di-captures.rollback.sql', 'versioned', 'financial-di-captures-1', 'financial-award-group-contracts-1'],
    ['supabase-financial-award-group-contracts.rollback.sql', 'versioned', 'financial-award-group-contracts-1', 'financial-split-award-approval-1'],
    ['supabase-financial-split-award-approval.rollback.sql', 'versioned', 'financial-split-award-approval-1', 'financial-lab-scenarios-1'],
    ['supabase-financial-lab-scenarios.rollback.sql', 'versioned', 'financial-lab-scenarios-1', 'financial-negotiation-corporate-decision-1'],
    ['supabase-financial-negotiation-corporate-decision.rollback.sql', 'versioned', 'financial-negotiation-corporate-decision-1', 'financial-negotiation-sod-1'],
    ['supabase-financial-negotiation-sod.rollback.sql', 'versioned', 'financial-negotiation-sod-1', 'financial-negotiation-rounds-list-1'],
    ['supabase-financial-negotiation-rounds-list.rollback.sql', 'versioned', 'financial-negotiation-rounds-list-1', 'financial-negotiation-rounds-1'],
    ['supabase-financial-negotiation-rounds.rollback.sql', 'versioned', 'financial-negotiation-rounds-1', 'financial-split-award-1'],
    ['supabase-financial-split-award.rollback.sql', 'versioned', 'financial-split-award-1', 'financial-demo-pool-integrity-1'],
    ['supabase-financial-demo-pool-integrity.rollback.sql', 'legacy', 'financial-demo-pool-integrity-1', 'financial-demo-pool-integrity-1'],
    ['supabase-financial-invite-integrity.rollback.sql', 'legacy', 'financial-demo-pool-integrity-1', 'financial-demo-pool-integrity-1']
  ]);
  assert.equal(plan.predicted_final, 'financial-demo-pool-integrity-1');
  assert.equal(plan.reset_required, true, 'o estado final previsto difere da origem: a cópia volta à origem, condicionalmente');
});

test('cadeia só legada (sintética, dois arquivos): marcador estagnado e reset só na cópia', () => {
  const pending = [
    { file: 'L1', rollback: 'L1.rollback.sql', expectedBefore: 'financial-o-1', expectedAfter: 'financial-l1-1' },
    { file: 'L2', rollback: 'L2.rollback.sql', expectedBefore: 'financial-l1-1', expectedAfter: 'financial-l2-1' }
  ];
  const plan = planRollbackChain({ pending, origin: 'financial-o-1', rollbackSql: () => 'drop table if exists public.x;' });
  assert.deepEqual(plan.steps.map(({ mode, before, after }) => [mode, before, after]), [
    ['legacy', 'financial-l2-1', 'financial-l2-1'],
    ['legacy', 'financial-l2-1', 'financial-l2-1']
  ]);
  assert.equal(plan.reset_required, true);
});

test('rollback que grava marcador diferente do predecessor é recusado antes de qualquer escrita', () => {
  const pending = pendingFrom('financial-demo-pool-integrity-1');
  const tampered = (m) => (m.file.endsWith('negotiation-rounds-list.sql') ? readSql(m.rollback).replace("'financial-negotiation-rounds-1'", "'financial-outro-1'") : realRollback(m));
  assert.throws(() => planRollbackChain({ pending, origin: 'financial-demo-pool-integrity-1', rollbackSql: tampered }),
    (e) => e instanceof RollbackChainError && e.code === 'ROLLBACK_TARGET_MISMATCH');
});

test('SQL de rollback fora do contrato é recusado (escrita dupla, escrita sem where, insert, marcador inválido)', () => {
  const ok = "update public.fin_settings set value = 'financial-a-1', updated_at = now() where key = 'schema_version';";
  assert.equal(rollbackContract(ok, 'x').mode, 'versioned');
  const cases = {
    'escrita dupla': `${ok}\n${ok}`,
    'insert de marcador': "insert into public.fin_settings(key,value) values('schema_version','financial-a-1');",
    'delete de marcador': "delete from public.fin_settings where key = 'schema_version';",
    'marcador fora do padrão': "update public.fin_settings set value = 'x y', updated_at = now() where key = 'schema_version';"
  };
  for (const [name, sql] of Object.entries(cases)) {
    assert.throws(() => rollbackContract(sql, name), (e) => e instanceof RollbackChainError && e.code === 'ROLLBACK_CONTRACT_UNKNOWN', name);
  }
  // Comentário com a palavra não conta como escrita.
  assert.equal(rollbackContract("-- schema_version: não mexer\nselect 1;", 'x').mode, 'legacy');
});

test('versionado depois de legado estagnado é divergência (fail-closed)', () => {
  const pending = [
    { file: 'A', rollback: 'A.rollback.sql', expectedBefore: 'financial-o-1', expectedAfter: 'financial-a-1' },
    { file: 'L', rollback: 'L.rollback.sql', expectedBefore: 'financial-a-1', expectedAfter: 'financial-l-1' },
    { file: 'B', rollback: 'B.rollback.sql', expectedBefore: 'financial-l-1', expectedAfter: 'financial-b-1' }
  ];
  const sql = {
    'A.rollback.sql': "update public.fin_settings set value = 'financial-o-1', updated_at = now() where key = 'schema_version';",
    'L.rollback.sql': 'drop table if exists public.x;',
    'B.rollback.sql': "update public.fin_settings set value = 'financial-l-1', updated_at = now() where key = 'schema_version';"
  };
  assert.throws(() => planRollbackChain({ pending, origin: 'financial-o-1', rollbackSql: (m) => sql[m.rollback] }),
    (e) => e instanceof RollbackChainError && e.code === 'ROLLBACK_CHAIN_DIVERGENT');
});

test('cadeia direta quebrada ou origem inválida são recusadas', () => {
  const pending = pendingFrom('financial-demo-pool-integrity-1');
  assert.throws(() => planRollbackChain({ pending, origin: 'financial-arandu-10-1', rollbackSql: realRollback }), (e) => e.code === 'ROLLBACK_CHAIN_INVALID');
  assert.throws(() => planRollbackChain({ pending, origin: 'x', rollbackSql: realRollback }), (e) => e.code === 'PLAN_INVALID');
  const broken = pending.map((p, i) => (i === 2 ? { ...p, expectedBefore: 'financial-outra-1' } : p));
  assert.throws(() => planRollbackChain({ pending: broken, origin: 'financial-demo-pool-integrity-1', rollbackSql: realRollback }), (e) => e.code === 'ROLLBACK_CHAIN_INVALID');
});

test('execução confere o marcador observado após cada arquivo e registra a trilha', () => {
  const pending = pendingFrom('financial-demo-pool-integrity-1');
  const plan = planRollbackChain({ pending, origin: 'financial-demo-pool-integrity-1', rollbackSql: realRollback });
  let marker = 'financial-economic-notifications-1';
  const calls = [];
  const clock = (() => { let t = 0; return () => new Date(Date.UTC(2026, 11, 6, 0, 0, t++)); })();
  const trace = executeRollbackChain({ plan, now: clock,
    rollbackAtomic: (step) => { calls.push(['rollback', step.before]); if (step.before !== marker) throw new Error('guard'); marker = step.after; },
    resetAtomic: () => { throw new Error('não deveria resetar'); },
    readMarker: () => marker });
  assert.deepEqual(calls.map(([, b]) => b), ['financial-economic-notifications-1', 'financial-mission-followups-1', 'financial-divergence-missions-1', 'financial-economic-investigation-origins-1', 'financial-economic-investigations-1', 'financial-sgs-ipca-1', 'financial-facility-payments-1', 'financial-economic-mission-engine-1', 'financial-di-monitor-1', 'financial-economic-missions-1', 'financial-di-captures-1', 'financial-award-group-contracts-1', 'financial-split-award-approval-1', 'financial-lab-scenarios-1', 'financial-negotiation-corporate-decision-1', 'financial-negotiation-sod-1', 'financial-negotiation-rounds-list-1', 'financial-negotiation-rounds-1', 'financial-split-award-1']);
  assert.equal(trace.length, 19);
  assert.ok(trace.every((t) => t.result === 'PASS' && t.started_at && t.finished_at && t.expected_before && t.expected_after && t.observed_after === t.expected_after));
});

test('marcador observado diferente do previsto interrompe a cadeia', () => {
  const pending = pendingFrom('financial-demo-pool-integrity-1');
  const plan = planRollbackChain({ pending, origin: 'financial-demo-pool-integrity-1', rollbackSql: realRollback });
  // Rollback "silencioso" que não grava o marcador previsto: o executor precisa parar.
  assert.throws(() => executeRollbackChain({ plan, rollbackAtomic: () => {}, resetAtomic: () => {}, readMarker: () => 'financial-negotiation-corporate-decision-1' }),
    (e) => e instanceof RollbackChainError && e.code === 'ROLLBACK_MARKER_MISMATCH');
});

test('reset na cópia executa e confere o retorno à origem', () => {
  const pending = [
    { file: 'L1', rollback: 'L1.rollback.sql', expectedBefore: 'financial-o-1', expectedAfter: 'financial-l1-1' },
    { file: 'L2', rollback: 'L2.rollback.sql', expectedBefore: 'financial-l1-1', expectedAfter: 'financial-l2-1' }
  ];
  const plan = planRollbackChain({ pending, origin: 'financial-o-1', rollbackSql: () => 'drop table if exists public.x;' });
  let marker = 'financial-l2-1';
  const trace = executeRollbackChain({ plan, rollbackAtomic: () => {}, readMarker: () => marker,
    resetAtomic: (from, to) => { assert.equal(from, 'financial-l2-1'); marker = to; } });
  assert.equal(trace.at(-1).migration, 'copy-reset-to-origin');
  assert.equal(marker, 'financial-o-1');
});
