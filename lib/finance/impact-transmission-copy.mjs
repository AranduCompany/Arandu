// Texto da transmissão de impacto: o nome de cada elo, o que ele achou em uma linha e o que falta nele. Puro, sem DOM.
import { EVENT_OF, eventChange, eventHeadline, impactReason, operationReason } from './economic-event-copy.mjs';
import { missionStateLabel } from './mission-state.mjs';
import { signedAmount } from './twin-changes-copy.mjs';
import { moneyText } from './display-text.mjs';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export const STAGE = Object.freeze({
  event: ['Acontecimento', 'Fato publicado'], exposure: ['Exposição', 'Registro'], contract: ['Contrato', 'Registro'], operation: ['Operação', 'Registro'],
  flow: ['Parcelas e saldo', 'Estimativa calculada'], risk: ['Risco', 'Registro e hipótese'], alternative: ['Alternativas', 'Simulação'], decision: ['Decisão', 'Decisão humana']
});
/** O estado em palavra. Elo sem ressalva não precisa de rótulo: a marca basta e o leitor de tela recebe "Com registro". */
export const STAGE_STATE = Object.freeze({ done: 'Com registro', partial: 'Com lacunas', hypothesis: 'Só hipótese', missing: 'Falta dado', empty: 'Sem ligação', idle: 'Sem mudança', unread: 'Não lido', todo: 'Em aberto', active: 'Em andamento', na: 'Não se aplica' });

const EXPOSED = Object.freeze({ fx: 'em dólar', ipca: 'em IPCA', cdi: 'em CDI', selic: 'na Selic' });
const direct = (data) => data.operations.filter((row) => row.link === 'direct');
const related = (data) => data.operations.filter((row) => row.link === 'indirect');

/** Covenant do contrato e covenant que mede a dívida toda são vínculos diferentes: contados à parte. */
function covenantFinding(covenants) {
  if (covenants === undefined) return 'Covenants não lidos';
  const wide = covenants.filter((row) => row.link === 'scope').length, own = covenants.length - wide;
  const includes = `${wide === 1 ? 'inclui' : 'incluem'} esta dívida na conta`;
  if (!own) return wide ? `${plural(wide, 'covenant', 'covenants')} ${includes}` : 'Nenhum covenant ligado';
  return `${plural(own, 'covenant ligado', 'covenants ligados')}${wide ? ` e ${wide} que ${includes}` : ''}`;
}

const FINDING = {
  event: (d) => [eventHeadline(d.event), d.event.state === 'changed' && d.event.kind !== 'ipca' ? eventChange(d.event) : null].filter(Boolean).join(', '),
  exposure(d) {
    const rows = direct(d);
    if (rows.length) return `${plural(rows.length, 'operação', 'operações')} ${EXPOSED[d.event.kind]}`;
    if (related(d).length) return `Relação indireta com ${plural(related(d).length, 'operação', 'operações')} em CDI`;
    return d.undetermined.length ? `${plural(d.undetermined.length, 'operação', 'operações')} sem ${d.event.kind === 'fx' ? 'moeda' : 'indexador'} informado` : `Nenhuma operação depende ${EVENT_OF[d.event.kind]}`;
  },
  contract(d) {
    const rows = direct(d), proved = rows.filter((row) => row.contract_basis === 'contract').length, conflict = rows.filter((row) => row.contract_basis === 'conflict').length;
    if (conflict) return `${plural(conflict, 'contrato diverge', 'contratos divergem')} do cadastro`;
    if (rows.every((row) => row.contract_basis === 'none')) return 'Nenhum contrato vinculado';
    return proved === rows.length ? 'Vínculo confirmado em contrato' : `${proved} de ${plural(rows.length, 'vínculo confirmado', 'vínculos confirmados')} em contrato`;
  },
  operation: (d) => d.exposed.map((row) => (row.outstanding === null ? 'Saldo não informado' : `${moneyText(row.outstanding, row.currency)}${row.without_balance ? `, ${plural(row.without_balance, 'operação', 'operações')} sem saldo` : ''}`)).join(' e '),
  flow(d) {
    if (d.flow.status !== 'calculated') return d.flow.reason === 'no_change' ? 'O indicador não mudou' : 'Efeito não calculado';
    return d.flow.total !== null ? `${signedAmount(d.flow.total, 'BRL')} nas parcelas` : `${signedAmount(d.flow.stock, 'BRL')} no saldo`;
  },
  risk(d) {
    const { covenants, liquidity, limit } = d.risk;
    return [limit.state === 'above' ? 'Atinge o limite da empresa' : null, covenantFinding(covenants),
      liquidity === undefined ? 'plano de caixa não lido' : liquidity === null ? 'sem plano de caixa' : 'plano de caixa guardado'].filter(Boolean).join(', ');
  },
  alternative(d) {
    const { saved, renegotiations } = d.alternatives;
    if (saved === undefined && renegotiations === undefined) return 'Não lidas agora';
    const signed = (renegotiations ?? []).filter((row) => row.status === 'contracted').length, going = (renegotiations?.length ?? 0) - signed;
    const found = [saved?.length ? plural(saved.length, 'cenário guardado', 'cenários guardados') : null, going ? plural(going, 'renegociação em curso', 'renegociações em curso') : null, signed ? plural(signed, 'renegociação contratada', 'renegociações contratadas') : null].filter(Boolean);
    return found.length ? [found.slice(0, -1).join(', '), found.at(-1)].filter(Boolean).join(' e ') : 'Nenhuma estudada ainda';
  },
  decision(d) {
    const { investigation, missions } = d.decision, open = missions?.find((row) => row.id === d.next.mission_id) ?? missions?.[0];
    if (open) return `Missão: ${missionStateLabel(open.state).toLowerCase()}`;
    if (investigation === undefined) return 'Não lida agora';
    return investigation ? (investigation.active ? 'Investigação em curso' : 'Investigação encerrada') : missions === undefined ? 'Sem investigação; missões não lidas' : 'Sem investigação nem missão';
  }
};
/** O que o elo achou, em uma linha. Elo depois do ponto em que a cadeia parou diz por que não há o que dizer. */
export const stageFinding = (data, { key, state }) => (state === 'na' ? 'Sem operação ligada' : FINDING[key](data));

const GAP = Object.freeze({
  event_unavailable: () => ['O Arandu ainda não leu esta série.'], event_unreadable: () => ['Não foi possível ler a série agora.'], event_stale: () => ['A última leitura está velha demais para comparar.'],
  indexer_missing: (g) => [`${g.name ?? 'Operação sem nome'}: sem indexador, não dá para dizer se ela depende disto.`, 'indexer'], currency_missing: (g) => [`${g.name ?? 'Operação sem nome'}: sem moeda, não dá para dizer se ela depende disto.`, 'indexer'],
  currency_unsupported: (g) => [`${g.name ?? 'Operação sem nome'}: em outra moeda, sem cotação oficial lida aqui.`],
  contract_missing: (g) => [`${g.name ?? 'Operação sem nome'}: sem contrato vinculado. O vínculo vem só do cadastro.`, 'contract'],
  contract_conflict: (g) => [`${g.name ?? 'Operação sem nome'}: contrato e cadastro dizem coisas diferentes. Confira antes de usar o número.`, 'terms'],
  contract_silent: (g) => [`${g.name ?? 'Operação sem nome'}: o contrato registrado não traz este termo.`, 'terms'],
  balance_missing: (g) => [`${g.name ?? 'Operação sem nome'}: saldo não informado.`, 'balance'],
  not_calculated: (g) => [`${g.name ?? 'Operação sem nome'}: ${operationReason(g.reason)}.`, g.reason === 'terms_missing' ? 'terms' : g.reason === 'balance_missing' ? 'balance' : 'schedule'],
  engine_unavailable: (g) => [impactReason(g.reason)],
  plan_missing: () => ['Sem plano de caixa guardado, não dá para dizer em que mês isto pesa.', 'plan'], plan_before_change: () => ['O plano de caixa guardado é anterior à mudança. Refaça para ver o caixa com o valor atual.', 'plan'],
  covenant_unmeasured: (g) => [g.measured ? `${g.name}: há medição vencida. A folga conhecida é a da última medida.` : `${g.name}: sem medição registrada, não há folga a mostrar.`, 'covenant']
});
/** Texto da lacuna e o tipo de passo que a resolve (chave de `dataStep`, plano ou covenant); sem passo quando não depende da empresa. */
export function gapText(gap) {
  const [text, fix = null] = GAP[gap.code]?.(gap) ?? ['Falta um dado para completar este elo.'];
  return { text, fix };
}

export const PUSH = Object.freeze({ toward: 'Hipótese: custo ou dívida maior aproxima o índice do limite.', away: 'Hipótese: custo ou dívida menor afasta o índice do limite.' });
export function roomText(room) {
  if (room === null) return null;
  const size = room.replace('-', '').replace('.', ',');
  return room.startsWith('-') ? `Passou do limite em ${size}% do valor medido` : `Pode variar ${size}% até o limite`;
}
/** O que o plano de caixa guardado sabe sobre a mudança. */
export const PLAN_CHANGE = Object.freeze({
  included: 'O plano foi guardado depois da mudança: as parcelas dele já usam o valor atual.', before: 'O plano foi guardado antes da mudança: as parcelas dele usam o valor anterior.',
  outside: 'O plano soma só compromissos em reais: as parcelas em dólar não estão nele.', unknown: 'Não dá para dizer se o plano já usa o valor atual.'
});
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export const monthText = (month) => `${MONTHS[Number(month.slice(5, 7)) - 1]} de ${month.slice(0, 4)}`;

/** Meses do gráfico: até doze, mês a mês; depois disso, por ano, para a lista caber. A soma não muda. */
export function flowBars(months) {
  if (!months?.length) return { by: 'month', bars: [] };
  const toCents = (text) => { const negative = text.startsWith('-'); const value = BigInt(text.replace(/[-.]/g, '')); return negative ? -value : value; };
  const text = (value) => { const size = value < 0n ? -value : value; return `${value < 0n ? '-' : ''}${size / 100n}.${String(size % 100n).padStart(2, '0')}`; };
  const by = months.length <= 12 ? 'month' : 'year', groups = new Map();
  for (const { month, delta } of months) { const key = by === 'month' ? month : month.slice(0, 4); groups.set(key, (groups.get(key) ?? 0n) + toCents(delta)); }
  const size = (value) => (value < 0n ? -value : value);
  const top = [...groups.values()].reduce((max, value) => (size(value) > max ? size(value) : max), 0n);
  return { by, bars: [...groups].map(([key, value]) => ({ key, label: by === 'month' ? monthText(key) : key, delta: text(value), share: top ? Number((size(value) * 1000n) / top) / 10 : 0, sign: value < 0n ? 'down' : value > 0n ? 'up' : 'zero' })) };
}

/** A cadeia inteira em uma frase, para o topo e para o agente. */
export function transmissionHeadline(data) {
  const rows = direct(data), { event, flow } = data;
  if (['unavailable', 'unreadable'].includes(event.state)) return `${eventHeadline(event)}. Sem leitura não há o que transmitir.`;
  if (!rows.length) return `${FINDING.exposure(data)} nesta entidade. ${related(data).length ? 'Nenhum valor é atribuído a hipótese.' : 'A cadeia para aqui.'}`;
  if (flow.status !== 'calculated') return `${plural(rows.length, 'operação ligada', 'operações ligadas')}. ${impactReason(flow.reason)}`;
  const when = !flow.peak ? '' : flow.months.length === 1 ? `, em ${monthText(flow.peak.month)}` : `, com o maior mês em ${monthText(flow.peak.month)}`;
  const effect = [flow.total !== null ? `${signedAmount(flow.total, 'BRL')} nas parcelas${flow.horizon_months ? ` dos próximos ${plural(flow.horizon_months, 'mês', 'meses')}` : ' até o vencimento'}${when}.` : null,
    flow.stock !== null ? `${signedAmount(flow.stock, 'BRL')} no saldo convertido a reais.` : null].filter(Boolean).join(' ');
  return `${plural(rows.length, 'operação ligada', 'operações ligadas')}. ${effect}`;
}
