// Primeiros passos econômicos (ARA-58, fase de onboarding): o que falta para a Central responder sobre a
// dívida de uma entidade. Mesmas regras do primeiro valor (first-value.mjs):
//  - "feito" só quando o que o servidor devolveu prova o fato;
//  - leitura ausente ou que falhou => "não verificado", nunca "feito" nem "a fazer";
//  - o próximo passo é o primeiro não comprovado que a própria pessoa pode fazer, com o caminho de uma tela que já existe;
//    o que o papel dela não permite aparece com quem faz, nunca como tarefa dela.
// Função pura; a tela só monta o DOM.

import { portfolioHref } from './intent-actions.mjs';
import { canRole } from './permissions.mjs';

const WHO = { edit_profile: 'Quem analisa, gerencia ou administra as finanças do grupo', admin: 'Administrador do grupo' };

/**
 * facts: { twin, investigations, briefing } como vieram do servidor para a entidade e a data escolhidas.
 * twin: snapshot de economic-twin/di-exposures (ou null se a leitura falhou);
 * investigations: lista de investigações da entidade (ou null);
 * briefing: resumo da Central (ou null);
 * role: papel de quem lê. Sem ele nada é atribuído a outra pessoa; o servidor continua conferindo cada ação.
 */
export function economicFirstSteps({ entity, twin = null, investigations = null, briefing = null, role = null } = {}) {
  const q = entity ? `?entidade=${encodeURIComponent(entity)}` : '';
  const exposures = Array.isArray(twin?.exposures) ? twin.exposures : null;
  // Contratada que ainda não começou já está registrada: não falta cadastrá-la.
  const active = exposures?.filter((row) => row.classification !== 'out_of_scope' || row.begins_on) ?? null;
  const calculable = twin?.summary?.counts ? Number(twin.summary.counts.calculable_di_252 ?? 0) : null;
  const di = twin?.summary ? Number(twin.summary.di_rows ?? 0) : null;
  const ipca = twin?.ipca?.coverage ?? null;
  const monitor = typeof briefing?.monitor?.enabled === 'boolean' ? briefing.monitor.enabled : null;
  const saved = Array.isArray(investigations) ? investigations : null;
  return [
    { key: 'facility', title: 'Registre as operações de dívida da entidade', detail: 'Importe a planilha que você já tem, com prévia antes de gravar, ou registre uma a uma. Sem operação registrada não há exposição a ler.',
      needs: 'edit_profile', path: active === null || (role && !canRole(role, 'edit_profile')) ? portfolioHref(entity) : portfolioHref(entity, 'importar-dividas'), state: active === null ? 'unknown' : active.length ? 'done' : 'todo' },
    { key: 'calculable', title: 'Complete termos e saldo de uma operação em CDI', detail: 'Percentual do CDI, spread, convenção, calendário e saldo na data. A Visão do Twin mostra o que falta em cada operação.',
      needs: 'edit_profile', path: `/finance/twin.html${q}#cdi`, state: calculable === null ? 'unknown' : calculable > 0 ? 'done' : 'todo', applies: di === null || di > 0 },
    { key: 'calculable_ipca', title: 'Complete termos e saldo de uma operação em IPCA', detail: 'Spread, defasagem do índice, regra para inflação negativa, amortização, datas e saldo na data. A Visão do Twin mostra o que falta em cada operação.',
      needs: 'edit_profile', path: `/finance/twin.html${q}#cdi`, state: Number(ipca?.calculable ?? 0) > 0 ? 'done' : 'todo', applies: Number(ipca?.total ?? 0) > 0 },
    { key: 'monitor', title: 'Ative o monitor do CDI', detail: 'O monitor avisa quando uma mudança no CDI é material para a entidade, pelo limiar que a empresa define. Só um administrador pode ativar.',
      needs: 'admin', path: `/finance/economic-impact.html${q}#monitoramento`, state: monitor === null ? 'unknown' : monitor ? 'done' : 'todo', applies: di === null || di > 0 },
    { key: 'investigation', title: 'Abra a primeira investigação', detail: 'Uma pergunta guardada com etapas, fontes e lacunas, que funciona sem modelo de IA.',
      needs: 'edit_profile', path: `/finance/investigations.html${q}`, state: saved === null ? 'unknown' : saved.length ? 'done' : 'todo' }
  // Sem operação naquele índice, os termos dele (e o monitor, no CDI) não se aplicam: não viram pendência inventada.
  ].filter((step) => step.applies !== false).map(({ applies, needs, ...step }) => ({ ...step, who: role && step.state !== 'done' && !canRole(role, needs) ? WHO[needs] : null }));
}

/** Resumo: passos comprovados, o próximo que a pessoa pode fazer, os que dependem de outra e se todos foram verificáveis. */
export function economicFirstStepsProgress(steps) {
  const done = steps.filter((step) => step.state === 'done').length;
  const unknown = steps.filter((step) => step.state === 'unknown').length;
  return { done, total: steps.length, unknown, complete: done === steps.length, next: steps.find((step) => step.state !== 'done' && !step.who) ?? null, waiting: steps.filter((step) => step.who) };
}
