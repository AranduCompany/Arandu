// Jornada guiada de cenário econômico (ARA-59). Função pura que só ORIENTA: lê o que já existe (leitura de impacto, investigação
// persistida, missão) e diz em que estágio a pessoa está. Não calcula nada (os motores continuam sendo os de sempre), não grava
// e não toma decisão. Cenário é hipótese declarada; evento observado é outra coisa e nunca é rotulado como cenário.
import { nothingInCdi } from './economic-impact-copy.mjs';

export const SCENARIO_NOTICE = 'Cenário declarado: o choque é uma hipótese sua sobre a taxa oficial registrada. Não é um evento observado e não prova nada sobre o mercado.';
// Replay histórico (historical-cdi-replay-v1): a VARIAÇÃO foi observada no passado; aplicá-la à dívida de hoje continua sendo
// hipótese declarada, com resultado simulado. A proveniência segue no título da investigação e, por ele, na missão.
export const REPLAY_NOTICE = 'Replay histórico: o choque repete a variação do CDI observada no episódio escolhido. Aplicado à dívida de hoje, é hipótese declarada; o resultado é simulado, não é previsão nem resultado realizado.';

const many = (count, one, more) => `${count} ${count === 1 ? one : more}`;
const outside = (counts) => `${many(counts?.incomplete ?? 0, 'incompleta', 'incompletas')} e ${many(counts?.excluded ?? 0, 'excluída', 'excluídas')}`;
const replayTitle = (replay) => (replay && typeof replay.title === 'string' && replay.title.trim() ? replay.title.trim() : null);

/** Título da investigação registrada a partir da leitura. Com replay, o episódio fica no título (proveniência visível na missão). */
export function scenarioInvestigationTitle({ shock, entity, replay = null }) {
  const episode = replayTitle(replay);
  const base = `CDI ${String(shock ?? '').trim().replace('.', ',')} p.p. em ${entity || 'entidade'}`;
  return (episode ? `Replay do ${episode.charAt(0).toLowerCase()}${episode.slice(1)}: ${base}` : `Cenário: ${base}`).slice(0, 160);
}

export const SCENARIO_STAGES = Object.freeze([
  ['entity', 'Escolher a entidade'],
  ['exposure', 'Identificar a exposição ao CDI'],
  ['reference', 'Conferir a referência oficial'],
  ['shock', 'Declarar o choque hipotético'],
  ['impact', 'Calcular o impacto'],
  ['limits', 'Ler cobertura e limitações'],
  ['investigation', 'Registrar como investigação'],
  ['compare', 'Comparar cenários'],
  ['mission', 'Preparar a missão'],
  ['decision', 'Decisão humana'],
  ['follow_up', 'Acompanhar execução e resultado']
]);

const MISSION_DECIDED = new Set(['approved', 'executing', 'completed', 'failed']);
const validShock = (value) => /^[+-]?\d{1,3}([.,]\d{1,4})?$/.test(String(value ?? '').trim());

/**
 * @param {{ entity?: string|null, shock?: string|null,
 *           reading?: { calculation?: {status?:string}, baseline?: {annual_di_pct?:number|string, collected_at?:string}|null,
 *                       exposures?: {counts?: {eligible?:number, incomplete?:number, excluded?:number}},
 *                       awaiting_baseline?: {count:number}|null, baseline_gap?: {missing_days:string[], missing_count:number}|null } | null,
 *           investigation?: { id: string, compared?: boolean } | null,
 *           mission?: { id: string, state: string } | null }} facts
 * @returns {{ stages: Array<{id:string,label:string,state:'done'|'current'|'pending'|'blocked',detail:string}>, current: string|null, notice: string }}
 */
const dayText = (iso) => /^\d{4}-\d{2}-\d{2}$/.test(String(iso)) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : null;

/**
 * Como o CDI chegou à leitura. A fonte só é consultada quando o corte é hoje; num corte passado valem as coletas guardadas até ele.
 *   read: consultada agora · failed: corte de hoje e a consulta falhou · stored: coletas guardadas · none: nenhuma coleta até o corte.
 */
export function cdiSource(reading, today = new Date().toISOString().slice(0, 10)) {
  if (!reading?.source_status || reading.source_status === 'consulted') return 'read';
  if (reading.as_of === today) return 'failed';
  return reading.source_status === 'stored' ? 'stored' : 'none';
}

/** Dias sem CDI na janela, em texto (dd/mm/aaaa). Só sugere feriado quando a fonte foi lida ou havia coleta guardada. */
export function baselineGapText(gap, source = 'read') {
  const days = (gap?.missing_days ?? []).map(dayText).filter(Boolean);
  if (!days.length) return null;
  const window = dayText(gap.window_from) && dayText(gap.window_to) ? ` na janela de ${dayText(gap.window_from)} a ${dayText(gap.window_to)}` : '';
  if (source === 'failed') return `O Banco Central não pôde ser consultado agora. ${gap.missing_count > 1 ? `Faltam ${gap.missing_count} dias úteis` : 'Falta 1 dia útil'} de CDI${window}. Isto não é zero: tente de novo em alguns minutos.`;
  if (source === 'none') return 'Nenhuma coleta do CDI foi guardada até a data de corte. Uma consulta feita hoje não vale para uma data passada: use um corte mais recente.';
  const more = gap.missing_count > days.length ? ` e mais ${gap.missing_count - days.length}` : '';
  const list = days.length === 1 ? days[0] : `${days.slice(0, -1).join(', ')} e ${days.at(-1)}`;
  return `Sem CDI ${source === 'stored' ? 'coletado até a data de corte' : 'publicado'} em ${list}${more}${window}. Se a data foi feriado bancário, declare-a em Feriados da janela: feriado não declarado não é presumido.`;
}

const onlyOldBalance = (reading) => { const rows = reading?.exposures?.incomplete ?? []; return rows.length > 0 && rows.every((row) => row.reason === 'balance_behind_schedule'); };

export function scenarioJourney({ entity = null, shock = null, reading = null, investigation = null, mission = null, replay = null, reevaluation = null } = {}) {
  const episode = replayTitle(replay);
  const counts = reading?.exposures?.counts ?? null;
  const awaiting = Number(reading?.awaiting_baseline?.count ?? 0);
  const gapText = baselineGapText(reading?.baseline_gap, cdiSource(reading)), none = nothingInCdi(reading);
  const calculated = reading?.calculation?.status === 'calculated';
  const facts = {
    entity: entity ? ['done', 'Entidade escolhida.'] : ['pending', 'Escolha a entidade que será lida.'],
    exposure: !reading ? ['pending', 'Calcule o impacto para ver quais operações em CDI entram.']
      : counts?.eligible > 0 ? ['done', `${many(counts.eligible, 'operação elegível', 'operações elegíveis')}; ${outside(counts)}. Ausência de dado não vira zero.`]
      : awaiting > 0 ? ['done', `${many(awaiting, 'operação', 'operações')} em CDI com termos e saldo para calcular; ${outside(counts)}. O cálculo espera a referência oficial.`]
      : none ? ['blocked', `${none.title}.`]
      : ['blocked', `Nenhuma exposição elegível: não é impacto zero, é ausência de exposição calculável. ${onlyOldBalance(reading) ? 'O saldo registrado é anterior à última parcela vencida: atualize o saldo.' : 'Complete o registro ou declare as premissas que faltam.'}`],
    reference: !reading ? ['pending', 'A referência é a taxa oficial registrada do Banco Central (SGS 12).']
      : reading.baseline ? ['done', 'Referência oficial registrada, com a data da coleta.']
      : gapText ? ['blocked', gapText]
      : ['blocked', 'Sem referência oficial para este corte. Isso não é zero: nenhum cenário é calculado sem ela.'],
    shock: !validShock(shock) ? ['pending', 'Informe o choque em pontos percentuais.']
      : episode ? ['done', `Choque tirado do replay do ${episode.charAt(0).toLowerCase()}${episode.slice(1)} (variação observada na série oficial); aplicado hoje, é hipótese e o servidor recalcula.`]
      : ['done', 'Choque declarado como hipótese; o servidor recalcula.'],
    impact: !reading ? ['pending', 'Calcular não grava dados.'] : calculated ? ['done', 'Impacto calculado pelo motor determinístico sobre a taxa oficial registrada.'] : ['blocked', 'O cálculo não foi concluído; veja o estado do cálculo.'],
    limits: calculated ? ['done', 'Leia a cobertura e o que ficou fora do cálculo antes de levar adiante.'] : ['pending', 'Disponível depois do cálculo.'],
    investigation: investigation ? ['done', 'Investigação persistente com etapa atestada.'] : calculated ? ['pending', 'Registre para guardar premissas, evidência e versão.'] : ['pending', 'Depende do cálculo.'],
    compare: investigation?.compared ? ['done', 'Cenários comparados com o mesmo motor e as mesmas premissas.'] : investigation ? ['pending', 'Compare com outro choque, se fizer sentido.'] : ['pending', 'Depende da investigação.'],
    mission: mission ? ['done', 'Proposta preparada; nada é executado sem decisão humana.'] : investigation ? ['pending', 'Prepare a proposta a partir da etapa atestada.'] : ['pending', 'Depende da investigação.'],
    decision: !mission ? ['pending', 'Depende da proposta.'] : MISSION_DECIDED.has(mission.state) ? ['done', 'Decisão humana registrada.'] : mission.state === 'proposed' ? ['pending', 'Aguardando decisão de quem não propôs.'] : ['pending', 'Proposta encerrada sem decisão de execução.'],
    // A agenda vem do contrato mission-reevaluation-v1 (texto pronto, sem número econômico); sem ela, só o estado da missão.
    follow_up: mission?.state === 'completed'
      ? ['done', `Executada e verificada; o resultado econômico só existe com metodologia.${typeof reevaluation === 'string' && reevaluation ? ` ${reevaluation}` : ''}`]
      : ['pending', 'Depois da decisão e da execução. Concluída a missão, a agenda de reavaliação aparece aqui e na missão.']
  };
  let current = null;
  const stages = SCENARIO_STAGES.map(([id, label]) => {
    let [state, detail] = facts[id];
    if (state === 'pending' && current === null) { current = id; state = 'current'; }
    else if (state === 'blocked' && current === null) current = id;
    return { id, label, state, detail };
  });
  return { stages, current, notice: episode ? REPLAY_NOTICE : SCENARIO_NOTICE };
}
