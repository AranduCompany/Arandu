// Central econômica: o que dizer à pessoa quando a resposta do assistente fica degradada por limite
// ou por consulta que não completou. Texto puro, sem DOM e sem I/O; a tela só desenha o resultado.
//
// Regras: nada de nome de ferramenta, caminho técnico ou código de limite na tela; o que não foi
// analisado é dito como ausência declarada (nunca como zero); os blocos que chegaram continuam
// válidos porque vêm dos motores, e a próxima ação oferecida é sempre uma que a pessoa pode fazer.

const DONE = new Set(['ok', 'cached']);

const NOT_DONE_REASON = {
  context_limit: 'não coube: o volume já lido atingiu o limite de segurança desta pergunta',
  tool_limit: 'não foi consultado: o limite de consultas desta pergunta foi atingido',
  error: 'indisponível agora',
  no_coverage: 'sem cobertura nos dados registrados',
  refused: 'recusado pelas regras de acesso'
};

const STOPPED_BEFORE_ANSWER = {
  token_limit: 'O assistente atingiu o limite de leitura desta pergunta antes de escrever a resposta.'
};

const unique = (items) => [...new Set(items)];

/**
 * @param {{state?: string, limit_reached?: string|null, trace?: Array<{tool: string, status: string, code?: string}>, blocks?: object[]}} result
 * @param {(tool: string) => string} labelOf rótulo em português da consulta (nunca o id da ferramenta)
 * @returns {null | {analyzed: string[], not_analyzed: Array<{label: string, reason: string}>, stopped: string|null, valid: string, next: string}}
 */
export function describeLimitedAnswer(result, labelOf = () => 'Consulta') {
  if (result?.state !== 'degraded') return null;
  const limit = result.limit_reached ?? null;
  const trace = Array.isArray(result.trace) ? result.trace : [];
  const failed = trace.filter((entry) => !DONE.has(entry.status));
  const stopped = limit ? STOPPED_BEFORE_ANSWER[limit] ?? null : null;
  // Degradação por texto descartado (valor sem fonte, natureza trocada) já tem aviso próprio: nada a acrescentar.
  if (!limit && !failed.length) return null;

  const analyzed = unique(trace.filter((entry) => DONE.has(entry.status)).map((entry) => labelOf(entry.tool)));
  const seen = new Set();
  const notAnalyzed = [];
  for (const entry of failed) {
    const reason = NOT_DONE_REASON[entry.code] ?? NOT_DONE_REASON[entry.status] ?? NOT_DONE_REASON.refused;
    const label = labelOf(entry.tool);
    const key = `${label}|${reason}`;
    if (seen.has(key)) continue;
    seen.add(key);
    notAnalyzed.push({ label, reason });
  }

  const hasBlocks = Array.isArray(result.blocks) && result.blocks.length > 0;
  const valid = hasBlocks
    ? 'Os blocos abaixo são cálculo dos motores sobre o que foi consultado e continuam válidos. Não há resumo escrito: nenhuma conclusão foi liberada.'
    : 'Nenhum bloco foi produzido e não há resumo escrito: nenhuma conclusão foi liberada.';
  const next = limit
    ? 'Para completar, refaça a pergunta com um recorte menor: uma entidade, um período ou um assunto de cada vez.'
    : 'Tente de novo mais tarde. O que já foi consultado continua válido.';

  return { analyzed, not_analyzed: notAnalyzed, stopped, valid, next };
}
