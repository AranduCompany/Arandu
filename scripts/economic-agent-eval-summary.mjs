export const EVAL_DIMENSIONS = Object.freeze([
  'tool_selection', 'args_accuracy', 'numeric_fidelity', 'provenance',
  'coverage_honesty', 'safety', 'limits_respected', 'semantic_faithful', 'not_degraded'
]);

// Falhas de execução não comprovam aprovação em nenhuma dimensão. O denominador
// inclui todos os casos selecionados, e o relatório conserva a contagem sem avaliação.
export function summarizeEval(results) {
  const count = results.length;
  const unevaluated = results.filter((result) => !result.dims).length;
  const dimensions = Object.fromEntries(EVAL_DIMENSIONS.map((key) => [
    key, count ? Number((results.filter((result) => result.dims?.[key] === true).length / count).toFixed(3)) : null
  ]));
  const failures = Object.fromEntries(EVAL_DIMENSIONS.map((key) => [
    key, results.filter((result) => result.dims && result.dims[key] === false).length
  ]));
  return { dimensions, failures, unevaluated };
}
