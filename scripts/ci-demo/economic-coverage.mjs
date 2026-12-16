#!/usr/bin/env node
// Relatório de cobertura econômica da Demo canônica (ARA-58). Dois modos, ambos sem rede e sem segredo:
//   sgs <http> <corpo.json> <saida.json>     classifica a ingestão do SGS feita pela rota existente do cron
//   report <seed-check.txt> <saida.json>     resume as linhas ARANDU_ECONOMIC_COVERAGE do seed canônico
// Regras: indisponibilidade do BCB é declarada (aviso), nunca positiva; falha de rota ou categoria inconsistente reprova;
// sem relatório não há prova (reprova).
import fs from 'node:fs';
import { classifySgsIngestion, parseCoverageLines, summarizeCoverage } from '../../lib/finance/demo-economic-coverage.mjs';

const [mode, ...args] = process.argv.slice(2);
const summary = process.env.GITHUB_STEP_SUMMARY;
const note = (text) => { if (summary) fs.appendFileSync(summary, `${text}\n`); };
const write = (file, value) => fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);

if (mode === 'sgs' && args.length === 3) {
  const [http, bodyFile, out] = args;
  let body = null;
  try { body = JSON.parse(fs.readFileSync(bodyFile, 'utf8')); } catch { /* corpo ausente ou inválido: route_error */ }
  const result = { ...classifySgsIngestion({ http, body }), checked_at: new Date().toISOString() };
  write(out, result);
  console.log(`SGS_INGESTION ${JSON.stringify(result)}`);
  note(`### Ingestão do SGS 12 pela rota do cron\n- resultado: **${result.status}**${result.status === 'ingested' ? ` (${result.processed} linhas, hash ${String(result.content_hash).slice(0, 12)})` : ''}`);
  if (result.status === 'source_unavailable') console.log(`::warning title=SGS indisponível::captura oficial do CDI não ingerida (${result.job_status}); a categoria CDI NÃO será dada como coberta nesta execução.`);
  process.exit(result.status === 'route_error' ? 1 : 0);
} else if (mode === 'report' && args.length === 2) {
  const [logFile, out] = args;
  const sgsFile = process.env.CI_DEMO_SGS_INGESTION;
  const reports = parseCoverageLines(fs.readFileSync(logFile, 'utf8'));
  const result = summarizeCoverage(reports);
  const sgs = sgsFile && fs.existsSync(sgsFile) ? JSON.parse(fs.readFileSync(sgsFile, 'utf8')) : null;
  write(out, { ...result, sgs_ingestion: sgs, reports });
  console.log(`ECONOMIC_COVERAGE ${JSON.stringify({ result: result.result, by_category: result.by_category ?? null, sgs_ingestion: sgs?.status ?? 'not_run' })}`);
  const rows = Object.entries(result.by_category ?? {}).map(([name, states]) => `| ${name} | ${states.join(', ')} |`).join('\n');
  note(`### Cobertura econômica da Demo canônica: **${result.result}**\n| categoria | estado |\n|---|---|\n${rows || '| (sem relatório) | — |'}\n- ingestão SGS: ${sgs?.status ?? 'não executada'}`);
  if (result.result === 'GAP') console.log('::warning title=Cobertura econômica::há categoria NÃO coberta nesta execução (ver relatório); não é regressão do produto, mas a prova não existe.');
  process.exit(result.result === 'FAIL' ? 1 : 0);
} else {
  console.error('uso: economic-coverage.mjs sgs <http> <corpo.json> <saida.json> | report <seed-check.txt> <saida.json>');
  process.exit(2);
}
