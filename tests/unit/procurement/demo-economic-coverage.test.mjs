import test from 'node:test';
import assert from 'node:assert/strict';
import { classifySgsIngestion, classifyDemoEconomicCoverage, parseCoverageLines, summarizeCoverage, COVERAGE_LINE } from '../../../lib/finance/demo-economic-coverage.mjs';

const divergence = [{ state: 'proposed' }];
const cdi = [{ state: 'completed', task_id: 't1' }, { state: 'proposed' }];
const captured = { count: 3, latest_collected_at: '2026-12-16T17:50:00Z' };

test('as duas categorias semeadas sobre captura oficial: PASS', () => {
  const r = classifyDemoEconomicCoverage({ cdiMissions: cdi, divergenceMissions: divergence, capture: captured });
  assert.equal(r.result, 'PASS');
  assert.equal(r.categories.cdi_debt_service_mission.status, 'covered');
  assert.equal(r.categories.payment_divergence_mission.status, 'covered');
  assert.equal(r.official_capture.count, 3);
});

test('sem captura oficial e sem missão de CDI: lacuna declarada (GAP), não sucesso nem falha', () => {
  const r = classifyDemoEconomicCoverage({ cdiMissions: [], divergenceMissions: divergence, capture: { count: 0, latest_collected_at: null } });
  assert.equal(r.result, 'GAP');
  assert.deepEqual([r.categories.cdi_debt_service_mission.status, r.categories.cdi_debt_service_mission.reason], ['not_covered', 'official_capture_unavailable']);
  assert.equal(r.categories.payment_divergence_mission.status, 'covered', 'a divergência independe do BCB');
});

test('leitura da captura falhou: desconhecido nunca vira zero nem cobertura', () => {
  const r = classifyDemoEconomicCoverage({ cdiMissions: [], divergenceMissions: divergence, capture: null });
  assert.equal(r.result, 'GAP');
  assert.equal(r.categories.cdi_debt_service_mission.reason, 'official_capture_unknown');
  assert.equal(r.official_capture.count, null);
});

test('captura existe mas nenhuma missão de CDI: inconsistência reprova', () => {
  const r = classifyDemoEconomicCoverage({ cdiMissions: [], divergenceMissions: divergence, capture: captured });
  assert.equal(r.result, 'FAIL');
  assert.equal(r.categories.cdi_debt_service_mission.reason, 'capture_present_but_no_cdi_mission');
});

test('duplicação ou estado inesperado reprova, inclusive na divergência', () => {
  assert.equal(classifyDemoEconomicCoverage({ cdiMissions: [...cdi, { state: 'proposed' }], divergenceMissions: divergence, capture: captured }).categories.cdi_debt_service_mission.reason, 'unexpected_cdi_missions');
  assert.equal(classifyDemoEconomicCoverage({ cdiMissions: [{ state: 'completed' }, { state: 'proposed' }], divergenceMissions: divergence, capture: captured }).result, 'FAIL', 'concluída sem tarefa');
  const missing = classifyDemoEconomicCoverage({ cdiMissions: cdi, divergenceMissions: [], capture: captured });
  assert.equal(missing.result, 'FAIL');
  assert.equal(missing.categories.payment_divergence_mission.reason, 'divergence_mission_missing');
  assert.equal(classifyDemoEconomicCoverage({ cdiMissions: cdi, divergenceMissions: [{ state: 'proposed' }, { state: 'proposed' }], capture: captured }).categories.payment_divergence_mission.reason, 'unexpected_divergence_missions');
});

test('relatório do log: forma validada; sem linha não há prova; GAP não mascara FAIL', () => {
  const pass = classifyDemoEconomicCoverage({ cdiMissions: cdi, divergenceMissions: divergence, capture: captured });
  const gap = classifyDemoEconomicCoverage({ cdiMissions: [], divergenceMissions: divergence, capture: { count: 0, latest_collected_at: null } });
  const fail = classifyDemoEconomicCoverage({ cdiMissions: cdi, divergenceMissions: [], capture: captured });
  const log = (...rs) => rs.map((r) => `2026-12-16T00:00:00Z ${COVERAGE_LINE}${JSON.stringify(r)}`).join('\nruído\n');
  assert.equal(summarizeCoverage(parseCoverageLines(log(pass, pass))).result, 'PASS');
  assert.equal(summarizeCoverage(parseCoverageLines(log(pass, gap))).result, 'GAP');
  assert.equal(summarizeCoverage(parseCoverageLines(log(gap, fail))).result, 'FAIL');
  assert.deepEqual(summarizeCoverage(parseCoverageLines('nada aqui')), { result: 'FAIL', reason: 'no_coverage_report' });
  assert.throws(() => parseCoverageLines(`${COVERAGE_LINE}{nao json`), /coverage_line_malformed/);
  assert.throws(() => parseCoverageLines(`${COVERAGE_LINE}{"version":1,"result":"OK","categories":{}}`), /coverage_line_invalid/);
  assert.deepEqual(summarizeCoverage(parseCoverageLines(log(pass, gap))).by_category.cdi_debt_service_mission, ['covered', 'not_covered']);
});

test('ingestão do SGS pela rota do cron: fonte indisponível não é positivo nem falha de infraestrutura', () => {
  assert.deepEqual(classifySgsIngestion({ http: 200, body: { jobs: { 12: { status: 'succeeded', processed: 250, hash: 'a'.repeat(64) } } } }),
    { status: 'ingested', http: 200, series: 12, processed: 250, content_hash: 'a'.repeat(64) });
  const down = classifySgsIngestion({ http: 502, body: { jobs: { 12: { status: 'failed', error_code: 'upstream' } } } });
  assert.deepEqual([down.status, down.job_status, down.error_code], ['source_unavailable', 'failed', 'upstream']);
  assert.equal(classifySgsIngestion({ http: 202, body: { jobs: {} } }).status, 'source_unavailable');
  for (const http of [401, 404, 503]) assert.equal(classifySgsIngestion({ http, body: { ok: false, code: 'x' } }).status, 'route_error');
  assert.equal(classifySgsIngestion({ http: 200, body: null }).status, 'route_error');
});
