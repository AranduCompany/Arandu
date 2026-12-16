// Jornada guiada de cenário econômico (ARA-59). Função pura que só ORIENTA: lê o que já existe (leitura de impacto, investigação
// persistida, missão) e diz em que estágio a pessoa está. Não calcula nada (os motores continuam sendo os de sempre), não grava
// e não toma decisão. Cenário é hipótese declarada; evento observado é outra coisa e nunca é rotulado como cenário.
export const SCENARIO_NOTICE = 'Cenário declarado: o choque é uma hipótese sua sobre a taxa oficial registrada. Não é um evento observado e não prova nada sobre o mercado.';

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
 *                       exposures?: {counts?: {eligible?:number, incomplete?:number, excluded?:number}} } | null,
 *           investigation?: { id: string, compared?: boolean } | null,
 *           mission?: { id: string, state: string } | null }} facts
 * @returns {{ stages: Array<{id:string,label:string,state:'done'|'current'|'pending'|'blocked',detail:string}>, current: string|null, notice: string }}
 */
export function scenarioJourney({ entity = null, shock = null, reading = null, investigation = null, mission = null } = {}) {
  const counts = reading?.exposures?.counts ?? null;
  const calculated = reading?.calculation?.status === 'calculated';
  const facts = {
    entity: entity ? ['done', 'Entidade escolhida.'] : ['pending', 'Escolha a entidade que será lida.'],
    exposure: !reading ? ['pending', 'Calcule o impacto para ver quais operações em CDI entram.']
      : counts?.eligible > 0 ? ['done', `${counts.eligible} operação(ões) elegível(is); ${counts.incomplete ?? 0} incompleta(s) e ${counts.excluded ?? 0} excluída(s). Ausência de dado não vira zero.`]
      : ['blocked', 'Nenhuma exposição elegível: não é impacto zero, é ausência de exposição calculável. Declare as premissas que faltam.'],
    reference: !reading ? ['pending', 'A referência é a taxa oficial registrada do Banco Central (SGS 12).']
      : reading.baseline ? ['done', 'Referência oficial registrada, com a data da coleta.']
      : ['blocked', 'Sem referência oficial para este corte. Isso não é zero: nenhum cenário é calculado sem ela.'],
    shock: validShock(shock) ? ['done', 'Choque declarado como hipótese; o servidor recalcula.'] : ['pending', 'Informe o choque em pontos percentuais.'],
    impact: !reading ? ['pending', 'Calcular não grava dados.'] : calculated ? ['done', 'Impacto calculado pelo motor determinístico sobre a taxa oficial registrada.'] : ['blocked', 'O cálculo não foi concluído; veja o estado do cálculo.'],
    limits: calculated ? ['done', 'Leia a cobertura e o que ficou fora do cálculo antes de levar adiante.'] : ['pending', 'Disponível depois do cálculo.'],
    investigation: investigation ? ['done', 'Investigação persistente com etapa atestada.'] : calculated ? ['pending', 'Registre para guardar premissas, evidência e versão.'] : ['pending', 'Depende do cálculo.'],
    compare: investigation?.compared ? ['done', 'Cenários comparados com o mesmo motor e as mesmas premissas.'] : investigation ? ['pending', 'Compare com outro choque, se fizer sentido.'] : ['pending', 'Depende da investigação.'],
    mission: mission ? ['done', 'Proposta preparada; nada é executado sem decisão humana.'] : investigation ? ['pending', 'Prepare a proposta a partir da etapa atestada.'] : ['pending', 'Depende da investigação.'],
    decision: !mission ? ['pending', 'Depende da proposta.'] : MISSION_DECIDED.has(mission.state) ? ['done', 'Decisão humana registrada.'] : mission.state === 'proposed' ? ['pending', 'Aguardando decisão de quem não propôs.'] : ['pending', 'Proposta encerrada sem decisão de execução.'],
    follow_up: mission?.state === 'completed' ? ['done', 'Executada e verificada; o resultado econômico só existe com metodologia.'] : ['pending', 'Depois da decisão e da execução.']
  };
  let current = null;
  const stages = SCENARIO_STAGES.map(([id, label]) => {
    let [state, detail] = facts[id];
    if (state === 'pending' && current === null) { current = id; state = 'current'; }
    else if (state === 'blocked' && current === null) current = id;
    return { id, label, state, detail };
  });
  return { stages, current, notice: SCENARIO_NOTICE };
}
