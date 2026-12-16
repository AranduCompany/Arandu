// Cobertura econômica da Demo canônica, por categoria (ARA-58). Função pura: recebe o que o seed leu pela API real
// (missões) e pelo banco (capturas oficiais do SGS já gravadas) e diz o que está COMPROVADO, o que NÃO foi coberto e o
// que está INCONSISTENTE. Ausência de captura oficial é lacuna declarada, nunca sucesso silencioso nem falha do produto;
// nunca se fabrica captura para fechar a lacuna.
export const ECONOMIC_COVERAGE_VERSION = 1;

const states = (rows) => rows.map((row) => row.state).sort().join(',');

/**
 * @param {{ cdiMissions: Array<{state:string,task_id?:string|null}>, divergenceMissions: Array<{state:string}>,
 *           capture: { count: number, latest_collected_at: string|null } | null }} input
 * `capture === null` significa que a leitura das capturas falhou (não se sabe): nunca é tratado como "zero capturas".
 */
export function classifyDemoEconomicCoverage({ cdiMissions, divergenceMissions, capture }) {
  const categories = {};

  // Divergência: fixture sintética declarada da própria Demo, determinística e independente do BCB. Sempre obrigatória.
  const divergence = states(divergenceMissions);
  categories.payment_divergence_mission = divergence === 'proposed'
    ? { status: 'covered', evidence: 'uma missão aguardando decisão (diferença sintética declarada da Demo)' }
    : { status: 'failed', reason: divergenceMissions.length ? 'unexpected_divergence_missions' : 'divergence_mission_missing', observed: divergence || 'nenhuma' };

  // CDI: depende da captura OFICIAL do SGS 12 (rota de ingestão existente). Sem ela a Demo não propõe missão.
  const cdi = states(cdiMissions);
  const completed = cdiMissions.find((row) => row.state === 'completed');
  const captureKnown = capture !== null;
  const hasCapture = captureKnown && capture.count > 0;
  if (cdi === 'completed,proposed' && completed?.task_id) {
    categories.cdi_debt_service_mission = { status: 'covered', evidence: 'uma missão concluída com tarefa e uma aguardando decisão, sobre captura oficial do SGS 12' };
  } else if (cdi === '') {
    categories.cdi_debt_service_mission = !captureKnown
      ? { status: 'not_covered', reason: 'official_capture_unknown', note: 'a leitura das capturas falhou; a cobertura do CDI não é afirmada' }
      : hasCapture
        ? { status: 'failed', reason: 'capture_present_but_no_cdi_mission', observed: 'nenhuma' }
        : { status: 'not_covered', reason: 'official_capture_unavailable', note: 'sem captura oficial do SGS 12 a Demo não propõe missão de CDI; nenhuma captura foi fabricada' };
  } else {
    categories.cdi_debt_service_mission = { status: 'failed', reason: 'unexpected_cdi_missions', observed: cdi };
  }

  const values = Object.values(categories);
  const result = values.some((c) => c.status === 'failed') ? 'FAIL' : values.some((c) => c.status === 'not_covered') ? 'GAP' : 'PASS';
  return {
    version: ECONOMIC_COVERAGE_VERSION,
    result,
    official_capture: captureKnown ? { series: 12, count: capture.count, latest_collected_at: capture.latest_collected_at ?? null } : { series: 12, count: null, latest_collected_at: null },
    categories
  };
}

export const COVERAGE_LINE = 'ARANDU_ECONOMIC_COVERAGE ';

/** Lê as linhas ARANDU_ECONOMIC_COVERAGE de um log e valida a forma. Linha malformada é erro, nunca "ok". */
export function parseCoverageLines(text) {
  const reports = [];
  for (const line of String(text).split('\n')) {
    const at = line.indexOf(COVERAGE_LINE);
    if (at < 0) continue;
    let report;
    try { report = JSON.parse(line.slice(at + COVERAGE_LINE.length)); } catch { throw new Error('coverage_line_malformed'); }
    if (report?.version !== ECONOMIC_COVERAGE_VERSION || !['PASS', 'GAP', 'FAIL'].includes(report.result) || typeof report.categories !== 'object') throw new Error('coverage_line_invalid');
    reports.push(report);
  }
  return reports;
}

/** Resultado do conjunto: qualquer FAIL reprova; GAP é declarado; sem nenhuma linha reprova (a prova não existe). */
export function summarizeCoverage(reports) {
  if (!reports.length) return { result: 'FAIL', reason: 'no_coverage_report' };
  const result = reports.some((r) => r.result === 'FAIL') ? 'FAIL' : reports.some((r) => r.result === 'GAP') ? 'GAP' : 'PASS';
  const names = [...new Set(reports.flatMap((r) => Object.keys(r.categories)))].sort();
  const byCategory = Object.fromEntries(names.map((name) => [name, reports.map((r) => r.categories[name]?.status ?? 'absent')]));
  return { result, reports: reports.length, by_category: byCategory };
}

/**
 * Resultado da ingestão pela rota existente do cron (/api/jobs/sgs). Separa três coisas que não podem se confundir:
 *  - ingested: a captura oficial da série 12 foi gravada agora, com o instante real de coleta;
 *  - source_unavailable: a rota respondeu mas o BCB/ingestão falhou (indisponibilidade da fonte: declarada, nunca positiva);
 *  - route_error: a rota em si não funcionou (segredo, banco, roteamento): falha de infraestrutura, reprova.
 */
export function classifySgsIngestion({ http, body }) {
  if ([401, 403, 404, 405, 503].includes(Number(http)) || !body || typeof body !== 'object' || !body.jobs || typeof body.jobs !== 'object') {
    return { status: 'route_error', http: Number(http) || null, code: body?.code ?? null };
  }
  const di = body.jobs['12'];
  if (di?.status === 'succeeded') return { status: 'ingested', http: Number(http), series: 12, processed: di.processed ?? null, content_hash: di.hash ?? null };
  return { status: 'source_unavailable', http: Number(http), series: 12, job_status: di?.status ?? 'absent', error_code: di?.error_code ?? null };
}
