// Primeiros passos econômicos (ARA-58, fase de onboarding): o que falta para a Central responder sobre a
// dívida de uma entidade. Mesmas regras do primeiro valor (first-value.mjs):
//  - "feito" só quando o que o servidor devolveu prova o fato;
//  - leitura ausente ou que falhou => "não verificado", nunca "feito" nem "a fazer";
//  - o próximo passo é o primeiro não comprovado, com o caminho de uma tela que já existe.
// Função pura; a tela só monta o DOM.

import { portfolioHref } from './intent-actions.mjs';

/**
 * facts: { twin, investigations, briefing } como vieram do servidor para a entidade e a data escolhidas.
 * twin: snapshot de economic-twin/di-exposures (ou null se a leitura falhou);
 * investigations: lista de investigações da entidade (ou null);
 * briefing: resumo da Central (ou null).
 */
export function economicFirstSteps({ entity, twin = null, investigations = null, briefing = null } = {}) {
  const q = entity ? `?entidade=${encodeURIComponent(entity)}` : '';
  const exposures = Array.isArray(twin?.exposures) ? twin.exposures : null;
  const active = exposures?.filter((row) => row.classification !== 'out_of_scope') ?? null;
  const calculable = twin?.summary?.counts ? Number(twin.summary.counts.calculable_di_252 ?? 0) : null;
  const di = twin?.summary ? Number(twin.summary.di_rows ?? 0) : null;
  const ipca = twin?.ipca?.coverage ?? null;
  const monitor = typeof briefing?.monitor?.enabled === 'boolean' ? briefing.monitor.enabled : null;
  const saved = Array.isArray(investigations) ? investigations : null;
  return [
    { key: 'facility', title: 'Registre as operações de dívida da entidade', detail: 'Importe a planilha que você já tem, com prévia antes de gravar, ou registre uma a uma. Sem operação registrada não há exposição a ler.',
      path: portfolioHref(entity, 'importar-dividas'), state: active === null ? 'unknown' : active.length ? 'done' : 'todo' },
    { key: 'calculable', title: 'Complete termos e saldo de uma operação em CDI', detail: 'Percentual do CDI, spread, convenção, calendário e saldo na data. A Visão do Twin mostra o que falta em cada operação.',
      path: `/finance/twin.html${q}#cdi`, state: calculable === null ? 'unknown' : calculable > 0 ? 'done' : 'todo', applies: di === null || di > 0 },
    { key: 'calculable_ipca', title: 'Complete termos e saldo de uma operação em IPCA', detail: 'Spread, defasagem do índice, regra para inflação negativa, amortização, datas e saldo na data. A Visão do Twin mostra o que falta em cada operação.',
      path: `/finance/twin.html${q}#cdi`, state: Number(ipca?.calculable ?? 0) > 0 ? 'done' : 'todo', applies: Number(ipca?.total ?? 0) > 0 },
    { key: 'monitor', title: 'Ative o monitor do CDI', detail: 'O monitor avisa quando uma mudança no CDI é material para a entidade, pelo limiar que a empresa define. Só um administrador pode ativar.',
      path: `/finance/economic-impact.html${q}#monitoramento`, state: monitor === null ? 'unknown' : monitor ? 'done' : 'todo', applies: di === null || di > 0 },
    { key: 'investigation', title: 'Abra a primeira investigação', detail: 'Uma pergunta guardada com etapas, fontes e lacunas, que funciona sem modelo de IA.',
      path: `/finance/investigations.html${q}`, state: saved === null ? 'unknown' : saved.length ? 'done' : 'todo' }
  // Sem operação naquele índice, os termos dele (e o monitor, no CDI) não se aplicam: não viram pendência inventada.
  ].filter((step) => step.applies !== false).map(({ applies, ...step }) => step);
}

/** Resumo: passos comprovados, o próximo e se todos foram verificáveis. */
export function economicFirstStepsProgress(steps) {
  const done = steps.filter((step) => step.state === 'done').length;
  const unknown = steps.filter((step) => step.state === 'unknown').length;
  return { done, total: steps.length, unknown, complete: done === steps.length, next: steps.find((step) => step.state !== 'done') ?? null };
}
