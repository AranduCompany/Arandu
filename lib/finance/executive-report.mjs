// Relatório executivo (ARA-51): o mesmo retrato que as telas mostram, num documento. Função pura.
//
//  - compõe o que os motores já calcularam: estrutura da dívida, calendário, covenants, pagamentos, fila de missões, cenários
//    guardados e qualidade dos dados. Não há fórmula nova e nenhum modelo de IA participa;
//  - leitura que falhou (null) é escrita como não lida; o que não existe para uma data passada diz isso. Nunca vira zero;
//  - moedas não se somam, nada recomenda instituição e cenário continua sendo simulação.
//
// Colunas: `main` nomeia a linha; `fold` vai para baixo do nome na tela (com o texto dado, se houver); `narrow` desce no
// celular quando a linha tem até dois valores; `long` é valor em frase. O arquivo baixado mantém todas as colunas separadas.
import { BOARD_STEPS } from './covenant-board.mjs';
import { OBLIGATION_STATES, OPERATORS } from './covenants.mjs';
import { GUARANTEE_BOUNDARY, guaranteeDue, guaranteeNote } from './debt-guarantees.mjs';
import { readyText, unsureText } from './data-quality-copy.mjs';
import { displayPeriod } from './display-period.mjs';
import { startsText } from './operation-start.mjs';
import { ENDING_DAYS } from './operation-endings.mjs';
import { endingAmounts, endingAmountText, endingPending, endingUnderway, replacementBrief, replacementLabel } from './operation-endings-copy.mjs';
import { LEFTOVER_UNREAD, leftoverBrief } from './operation-leftovers-copy.mjs';
import { repeatedBrief, repeatedDebts } from './repeated-debt-copy.mjs';
import { moneyText, pluralText } from './display-text.mjs';
import { missionResultSummary } from './economic-mission-copy.mjs';
import { operationGapText, operationReason } from './economic-operations-queue.mjs';
import { CALENDAR_SOURCES, GROUP_ENTITY, KIND_TEXT, calendarLeft, monthRuler, principalTotals } from './financial-calendar.mjs';
import { outsidePaymentsTexts, outsideTexts } from './group-level-debt.mjs';
import { leftCountLine } from './maturity-only.mjs';
import { materialEventSummary } from './material-event-summary.mjs';
import { recordRef } from './record-links.mjs';
import { REPORT_SECTIONS } from './executive-report-copy.mjs';
import { compareSaved } from './saved-scenarios.mjs';

export const EXECUTIVE_REPORT_VERSION = 'executive-report-v3';
const LIMITS = { operations: 12, guarantees: 12, dates: 10, covenants: 15, decisions: 12, divergences: 6, attention: 6 };
const SOON_DAYS = 90;

const day = (iso) => String(displayPeriod(String(iso ?? '').slice(0, 10)));
const month = (iso) => String(displayPeriod(String(iso ?? '').slice(0, 7)));
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const percent = (bps) => `${(bps / 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
const signed = (value, currency) => `${String(value).startsWith('-') ? '−' : '+'}${moneyText(String(value).replace('-', ''), currency)}`;
const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const joined = (list) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} e ${list.at(-1)}`);
const sentence = (text) => { const t = String(text ?? '').trim(); return /[.!?]$/.test(t) ? t : `${t}.`; };
const offeredText = (offered) => (offered.currency ? moneyText(offered.amount, offered.currency) : `${Number(offered.amount).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}, moeda não declarada`);
/** Solicitação em que falta um passo da empresa: título e valor pedido, que não é proposta nem oferta. */
const askedText = (row) => `${row.title}${row.asked ? `, ${moneyText(row.asked.amount, row.asked.currency)} pedidos` : ''}`;
const lateText = (count) => (count ? ` ${count === 1 ? 'Uma já passou' : `${count} já passaram`} do prazo de resposta.` : '');
const requestText = (row) => `${row.title}${row.provider ? `, com ${row.provider}` : ''}${row.offered ? ` (${offeredText(row.offered)})` : ''}`;
const LABEL = Object.fromEntries(REPORT_SECTIONS.map((section) => [section.key, section.label]));
const section = (key, body) => ({ key, heading: LABEL[key], ...body });
const unread = (key, text) => section(key, { state: 'unread', text });
const nowOnly = (key) => section(key, { state: 'now_only', text: 'O cadastro guarda só a situação de hoje, então esta seção não existe para uma data passada.' });

/** Quantas operações têm saldo; a que ainda não começou é contada à parte, porque não há saldo a cobrar dela. */
const balanceHint = (operations, missing, later) => {
  const running = operations - later, gap = missing - later;
  return [running ? gap ? `${running - gap} de ${plural(running, 'operação', 'operações')} com saldo` : plural(running, 'operação', 'operações') : null, later ? `${later} ainda não ${later === 1 ? 'começou' : 'começaram'}` : null].filter(Boolean).join('; ');
};

/** "Todo o saldo está…": cada dimensão com a sua preposição; o que não foi informado é dito assim. */
const WHERE = Object.freeze({
  instituição: (label) => `com ${label}`,
  indexador: (label) => ({ 'Não informado': 'sem indexador informado', Prefixado: 'em operações prefixadas', Dólar: 'indexado ao dólar', Outro: 'em outro indexador' })[label] ?? `em ${label}`,
  entidade: (label) => (label === GROUP_ENTITY ? 'no nível do grupo' : `em ${label}`)
});

function debt(structure, group, past, only = null) {
  if (!structure) return unread('divida', 'A dívida registrada não pôde ser lida agora.');
  const above = outsideTexts(structure);
  if (!structure.operations.length) return section('divida', { state: 'empty', text: [past ? 'Nenhuma operação tinha registro até esta data.' : 'Nenhuma operação ativa registrada neste recorte.', ...above].join(' ') });
  const items = [], tables = [], list = [];
  for (const block of structure.by_currency) {
    const { currency, outstanding, operations, operations_without_balance: missing, operations_not_started: later = 0, dimensions } = block;
    items.push({ label: `Saldo em ${currency}`, value: moneyText(outstanding, currency) ?? (later && later === operations ? 'Ainda não começou' : 'Sem saldo registrado'), hint: balanceHint(operations, missing, later) });
    if (outstanding === null) continue;
    const dims = [['instituição', dimensions.institution], ['indexador', dimensions.indexer], ...(group ? [['entidade', dimensions.entity]] : [])].filter(([, rows]) => rows?.length);
    for (const [name, rows] of dims.filter(([, own]) => own.length > 1)) {
      tables.push({ title: `Saldo em ${currency} por ${name}`, basis: 'declarado', visual: 'shares', columns: [{ key: 'label', label: name[0].toUpperCase() + name.slice(1) }, { key: 'value', label: 'Saldo', align: 'end' }, { key: 'share', label: 'Participação', align: 'end' }],
        rows: rows.map((row) => ({ label: row.label, value: moneyText(row.outstanding, currency), share: percent(row.share_bps), share_bps: row.share_bps })) });
    }
    // Uma fatia só não precisa de barra: vira frase.
    const single = dims.filter(([name, rows]) => rows.length === 1 && !(name === 'entidade' && rows[0].label === only)).map(([name, [row]]) => WHERE[name](row.label));
    if (single.length) list.push(sentence(`Todo o saldo em ${currency} está ${joined(single)}`));
  }
  const rank = (row) => (row.outstanding === null ? -1 : Number(row.outstanding));
  const rows = [...structure.operations].sort((a, b) => Number(b.currency === 'BRL') - Number(a.currency === 'BRL') || String(a.currency).localeCompare(String(b.currency)) || rank(b) - rank(a) || a.operation.localeCompare(b.operation, 'pt-BR'));
  tables.push({ title: 'Operações', basis: 'declarado', columns: [{ key: 'operation', label: 'Operação', main: true }, ...(group ? [{ key: 'entity', label: 'Entidade', fold: '' }] : []), { key: 'institution', label: 'Instituição', fold: '' }, { key: 'indexer', label: 'Indexador', fold: '' }, { key: 'maturity', label: 'Vencimento final', narrow: 'vence em' }, { key: 'outstanding', label: 'Saldo', align: 'end' }],
    rows: rows.slice(0, LIMITS.operations).map((row) => ({ operation: row.operation, entity: row.entity, institution: row.institution, indexer: row.indexer_label, maturity: row.maturity_on ? day(row.maturity_on) : 'Não informado',
      outstanding: moneyText(row.outstanding, row.currency) ?? (row.balance_state === 'not_started' ? `Começa em ${day(row.starts_on)}` : 'Sem saldo registrado'), record: recordRef('operacao', row.facility_id) })),
    ...(rows.length > LIMITS.operations ? { note: `Mais ${plural(rows.length - LIMITS.operations, 'operação', 'operações')} na Carteira.` } : {}) });
  const without = structure.operations.filter((row) => row.outstanding === null && row.balance_state !== 'not_started');
  if (without.length) list.push(`Fora do total por falta de saldo: ${joined(without.slice(0, 4).map((row) => row.operation))}${without.length > 4 ? ` e mais ${without.length - 4}` : ''}.`);
  const oldest = structure.by_currency.map((block) => block.oldest_balance_on).filter(Boolean).sort()[0];
  if (oldest) list.push(`O saldo mais antigo usado aqui é de ${day(oldest)}.`);
  list.push(...above);
  return section('divida', { metrics: [{ title: 'Saldo registrado', basis: 'declarado', items }], tables, list });
}

/** Dívida que cada garantia cobre: nome e vencimento, na ordem do painel do Twin. */
const covered = (item, operations, ids = item.facility_ids) => ids.map((id) => operations.get(id)).filter(Boolean);
function guarantees(panel, structure) {
  if (!panel || panel.status !== 'available') return unread('garantias', 'As garantias não puderam ser lidas agora.');
  const operations = new Map((structure?.operations ?? []).map((row) => [row.facility_id, row])), held = new Set(panel.items.flatMap((item) => item.facility_ids));
  const loose = panel.unlinked ? [`${plural(panel.unlinked, 'garantia não tem', 'garantias não têm')} operação nem contrato ${panel.unlinked === 1 ? 'indicado e fica' : 'indicados e ficam'} fora desta seção.`] : [];
  if (!panel.items.length) return section('garantias', { state: 'empty', text: 'Nenhuma garantia ligada às operações deste recorte.', list: loose });
  const totals = principalTotals(panel.items), without = operations.size - [...operations.keys()].filter((id) => held.has(id)).length;
  const rows = panel.items.slice(0, LIMITS.guarantees).map((item) => ({ title: item.title, kind: item.kind_label, debt: joined(covered(item, operations).map((row) => row.operation)), until: item.ends_on ? day(item.ends_on) : 'Sem data de término', amount: moneyText(item.amount, item.currency) ?? 'Não informado',
    record: recordRef('operacao', item.facility_ids[0]) }));
  const unvalued = panel.items.filter((item) => item.amount === null).length;
  const list = [...loose];
  if (unvalued) list.push(`${plural(unvalued, 'garantia sem', 'garantias sem')} valor registrado fora do total comprometido.`);
  if (without) list.push(`${plural(without, 'operação', 'operações')} sem garantia registrada aqui. Falta de registro não quer dizer que o contrato não peça uma.`);
  list.push(GUARANTEE_BOUNDARY);
  return section('garantias', { list, metrics: totals.length ? [{ title: 'Valor comprometido', basis: 'declarado', items: totals.map((total) => ({ label: `Comprometido em ${total.currency}`, value: moneyText(total.amount, total.currency), hint: plural(panel.items.filter((item) => item.currency === total.currency && item.amount !== null).length, 'garantia', 'garantias') })) }] : [],
    tables: [{ title: 'Garantias e a dívida que cobrem', basis: 'declarado', columns: [{ key: 'title', label: 'Garantia', main: true }, { key: 'kind', label: 'Tipo', fold: '' }, { key: 'debt', label: 'Dívida que cobre', fold: 'cobre' }, { key: 'until', label: 'Vale até', narrow: 'até' }, { key: 'amount', label: 'Comprometido', align: 'end' }], rows,
      ...(panel.items.length > rows.length ? { note: `Mais ${plural(panel.items.length - rows.length, 'garantia', 'garantias')} na Carteira.` } : {}) }] });
}

// Operação do nível do grupo ou de unidade entra no relatório da empresa com o lugar dela dito.
const endingPlace = (row) => (row.place ? `, ${row.place}` : '');

function endingTable(endings, group) {
  const rows = endings.slice(0, LIMITS.dates);
  return { title: `Operações que terminam em ${ENDING_DAYS} dias`, basis: 'declarado', columns: [{ key: 'operation', label: 'Operação', main: true }, { key: 'on', label: 'Termina em' }, ...(group ? [{ key: 'entity', label: 'Entidade', fold: '' }] : []), { key: 'owed', label: 'Saldo', align: 'end' }, { key: 'last', label: 'No último dia', align: 'end' }, { key: 'state', label: 'Substituição' }],
    rows: rows.map((row) => ({ operation: `${row.operation}${group ? '' : endingPlace(row)}`, on: day(row.maturity_on), entity: row.entity, ...endingAmounts(row), state: replacementLabel(row), record: recordRef('operacao', row.facility_id) })),
    note: `Substituição é o que está registrado: solicitação ou renovação a partir do contrato. Quitar com o próprio caixa não aparece aqui.${endings.length > rows.length ? ` Mais ${plural(endings.length - rows.length, 'operação', 'operações')} na Carteira.` : ''}` };
}

/** Tabela sem a coluna da entidade quando todas as linhas são da única empresa. Uma linha no nível do grupo mantém a coluna. */
const withoutOnly = (table, only) => (table.rows.every((row) => row.entity === only) ? { ...table, columns: table.columns.filter((column) => column.key !== 'entity') } : table);

const debtUnread = (calendar) => calendar.unread.includes(CALENDAR_SOURCES.debt);

function maturities(calendar, group, endings, leftovers) {
  if (!calendar) return unread('vencimentos', 'O calendário não pôde ser lido agora.');
  const live = calendar.items.filter((item) => !item.overdue);
  const debtItems = live.filter((item) => item.group === 'principal');
  const soon = principalTotals(debtItems.filter((item) => item.on <= addDays(calendar.as_of, SOON_DAYS)));
  const whole = principalTotals(debtItems);
  const until = month(calendar.until);
  const metrics = whole.length ? [{ title: 'Principal a vencer', basis: 'declarado', items: whole.map((total) => {
    const near = soon.find((row) => row.currency === total.currency);
    return { label: `Principal em ${total.currency} até ${until}`, value: moneyText(total.amount, total.currency), hint: near ? `${moneyText(near.amount, near.currency)} nos próximos ${SOON_DAYS} dias` : [...calendar.outside, ...(calendar.unscheduled ?? [])].some((row) => row.currency === total.currency) ? `sem data conhecida nos próximos ${SOON_DAYS} dias` : `nenhum vencimento nos próximos ${SOON_DAYS} dias` };
  }) }] : [];
  const ruler = monthRuler(calendar, debtItems);
  const charts = [], list = [];
  for (const { currency } of whole) {
    const points = ruler.map((row) => ({ x: row.month, y: row.totals.find((total) => total.currency === currency)?.amount ?? null })).map((point) => ({ ...point, y: point.y === null ? null : Number(point.y) }));
    const known = points.filter((point) => point.y !== null);
    if (known.length > 1) charts.push({ title: `Principal por mês em ${currency}`, basis: 'declarado', unit: currency, series: [{ label: 'Principal', points }], note: 'Parcelas do cronograma e vencimentos finais registrados. Juros e correção não entram.' });
    else list.push(`Em ${currency}, há um único mês com vencimento${partialText(calendar) ? ' conhecido' : ''}: ${moneyText(known[0].y, currency)} em ${month(known[0].x)}.`);
  }
  if (!whole.length) list.push(debtUnread(calendar) ? 'O principal a vencer não pôde ser lido agora. Isso não indica que não exista.' : calendar.outside.length ? `Não dá para dizer quanto de principal vence até ${until}: ${partialText(calendar)}.` : `Nenhum vencimento de principal registrado até ${until}.`);
  const dated = live.filter((item) => item.group !== 'work');
  const tables = dated.length ? [{ title: 'Próximas datas', basis: 'declarado', columns: [{ key: 'on', label: 'Data', narrow: '' }, { key: 'title', label: 'O que vence', main: true }, { key: 'kind', label: 'Tipo', fold: '' }, ...(group ? [{ key: 'entity', label: 'Entidade', fold: '' }] : []), { key: 'amount', label: 'Principal', align: 'end' }],
    rows: dated.slice(0, LIMITS.dates).map((item) => ({ on: day(item.on), title: item.title, kind: KIND_TEXT[item.kind], entity: item.entity ?? 'Não informada', amount: item.currency ? moneyText(item.amount, item.currency) ?? 'Não informado' : 'Sem valor', record: item.record ?? null, href: item.href ?? null })),
    ...(dated.length > LIMITS.dates ? { note: `Mais ${plural(dated.length - LIMITS.dates, 'data', 'datas')} até ${until} no Calendário.` } : {}) }] : [];
  if (endings?.length) tables.unshift(endingTable(endings, group));
  else list.push(endings ? `Nenhuma operação com vencimento registrado termina nos próximos ${ENDING_DAYS} dias.` : `Não foi possível ler quais operações terminam em ${ENDING_DAYS} dias.`);
  if (!leftovers) list.push(LEFTOVER_UNREAD);
  const past = calendar.items.filter((item) => item.overdue && item.group !== 'work');
  if (past.length) list.push(`${past.length === 1 ? 'Uma data já passou e continua' : `${past.length} datas já passaram e continuam`} em aberto: ${past.slice(0, 3).map((item) => `${KIND_TEXT[item.kind].toLowerCase()} de ${item.title}, ${day(item.on)}`).join('; ')}${past.length > 3 ? '; entre outras' : ''}.`);
  const loose = calendar.unscheduled ?? [];
  if (loose.length === 1) list.push(`Total parcial: ${loose[0].operation} não tem cronograma. O saldo de ${moneyText(loose[0].amount, loose[0].currency)} vence por inteiro em ${day(loose[0].maturity_on)} neste registro, e parcela anterior não está na conta.`);
  else if (loose.length) list.push(`Total parcial: ${loose.length} operações não têm cronograma, e parcela que vença antes da data final não está na conta. Pelo registro, cada saldo vence por inteiro no fim: ${[...loose.slice(0, 4).map((row) => `${row.operation}, ${moneyText(row.amount, row.currency)} em ${day(row.maturity_on)}`), ...(loose.length > 4 ? [`mais ${loose.length - 4} no Calendário`] : [])].join('; ')}.`);
  for (const row of calendar.outside.slice(0, 4)) list.push(`Fora da conta: ${row.operation}, ${row.reason}.`);
  if (calendar.outside.length > 4) list.push(`Mais ${plural(calendar.outside.length - 4, 'operação', 'operações')} fora da conta no Calendário.`);
  if (calendar.unread.length) list.push(`Não foi possível ler agora: ${joined(calendar.unread)}.`);
  if (calendar.endings_unread) list.push(calendar.endings_unread);
  return section('vencimentos', { metrics, charts, tables, list });
}

function covenantText(value, { unit, currency }) {
  if (value === null || value === undefined || value === '') return null;
  if (unit === 'amount') return moneyText(value, currency || 'BRL');
  return `${Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 4 })}${unit === 'ratio' ? 'x' : unit === 'percent' ? '%' : ''}`;
}
const limitText = (item) => (item.threshold === null ? null : `${OPERATORS[item.operator] ?? ''} ${covenantText(item.threshold, item)}`.trim());
const outside = (item) => item.last?.within_limit === false;

/** Situação das cláusulas do grupo, que valem também para a empresa do recorte. Vazio não quer dizer que estejam cumpridas. */
const aboveStates = (above) => (above ? [above.outside ? `${above.outside} fora do limite` : null, above.late ? `${above.late} com prazo vencido` : null].filter(Boolean) : []);

function covenants(board, above) {
  if (!board) return unread('covenants', 'Os covenants e as obrigações não puderam ser lidos agora.');
  const states = aboveStates(above), many = above?.items.length ?? 0;
  const list = many ? [`${many === 1 ? 'Uma cláusula está registrada no nível do grupo e não entra' : `${many} cláusulas estão registradas no nível do grupo e não entram`} no recorte desta entidade${states.length ? `: ${joined(states)}` : ''}.`] : [];
  if (!board.items.length) return section('covenants', { state: 'empty', text: 'Nenhuma cláusula registrada neste recorte.', list });
  const rows = board.items.slice(0, LIMITS.covenants).map((item) => {
    const room = item.last?.headroom ?? null;
    return { title: item.title, measured: !item.metric ? 'Só entrega' : item.last ? covenantText(item.last.value, item) : 'Nunca medido', limit: limitText(item) ?? 'Não se aplica',
      // Limite sem medição é falta de dado; sem limite registrado, não há folga a calcular.
      room: room === null ? (item.metric && item.threshold !== null && !item.last ? 'Sem medição' : 'Não se aplica') : String(room).startsWith('-') ? `${covenantText(String(room).slice(1), item)} fora` : covenantText(room, item), period: item.last ? day(item.last.period_end) : null,
      state: OBLIGATION_STATES[item.status] ?? 'Situação não informada', due: day(item.due_on), tone: outside(item) ? 'danger' : null, record: recordRef('covenant', item.period_id) };
  });
  list.push('Medição dentro do limite não é conclusão de conformidade: quem conclui é a revisão.');
  return section('covenants', { list, tables: [{ title: 'Cláusulas acompanhadas', basis: 'declarado', columns: [{ key: 'title', label: 'Cláusula', main: true }, { key: 'state', label: 'Situação do período', fold: '' }, { key: 'period', label: 'Medida em', fold: 'medida em' }, { key: 'measured', label: 'Última medição', align: 'end' }, { key: 'limit', label: 'Limite', align: 'end' }, { key: 'room', label: 'Folga', align: 'end', narrow: 'folga' }, { key: 'due', label: 'Prazo', align: 'end', narrow: 'prazo' }], rows,
    ...(board.items.length > rows.length ? { note: `Mais ${plural(board.items.length - rows.length, 'cláusula', 'cláusulas')} em Covenants.` } : {}) }] });
}

function costs(history) {
  if (!history) return unread('custos', 'Os pagamentos não puderam ser lidos agora.');
  const above = outsidePaymentsTexts(history);
  if (!history.currencies.length) return section('custos', { state: 'empty', text: ['Nenhum pagamento lançado no período nem no anterior.', ...above].join(' ') });
  const items = [], tables = [], charts = [], list = [];
  const window = `${day(history.window.from)} a ${day(history.window.to)}`, before = `${day(history.previous_window.from)} a ${day(history.previous_window.to)}`;
  for (const c of history.currencies) {
    const money = (value) => moneyText(value, c.currency);
    items.push({ label: `Custo pago em ${c.currency}`, value: money(c.cost_total) ?? 'Sem registro', hint: c.cost_total === null ? null : c.cost_complete ? plural(c.entries, 'lançamento', 'lançamentos') : 'parcial: há componente não informado' },
      { label: `Principal pago em ${c.currency}`, value: money(c.principal_paid) ?? 'Sem registro', hint: 'não é custo' });
    const known = c.components.filter((row) => row.current !== null || row.previous !== null);
    if (known.length) tables.push({ title: `Custo em ${c.currency} por componente`, basis: 'observado', columns: [{ key: 'label', label: 'Componente', main: true }, { key: 'current', label: 'No período', align: 'end' }, { key: 'previous', label: 'Período anterior', align: 'end', narrow: 'antes:' }, { key: 'delta', label: 'Diferença', align: 'end' }], note: [`No período: ${window}. Anterior: ${before}.`, ...known.filter((row) => row.comparable && row.months_note).map((row) => `${row.label}: ${row.months_note}. A diferença inclui essa contagem.`)].join(' '),
      rows: known.map((row) => ({ label: row.label, current: money(row.current) ?? 'Sem registro', previous: money(row.previous) ?? 'Sem registro', delta: row.comparable && row.delta !== null ? signed(row.delta, c.currency) : 'Sem comparação' })) });
    const absent = c.components.filter((row) => row.current === null).map((row) => row.label.toLowerCase());
    if (absent.length) list.push(`Sem registro em ${c.currency} no período: ${joined(absent)}. Isso não quer dizer que não houve pagamento.`);
    const series = c.components.filter((row) => (c.months[row.key] ?? []).some((point) => point.total !== null)).map((row) => ({ label: row.label, points: c.months[row.key].map((point) => ({ x: point.month, y: point.total === null ? null : Number(point.total) })) }));
    if (series.length && series.some((row) => row.points.filter((point) => point.y !== null).length > 1)) charts.push({ title: `Custo pago por mês em ${c.currency}`, basis: 'observado', unit: c.currency, stacked: series.length > 1, series });
  }
  if (history.plan) {
    const { matched, confirmed_difference: different, explainable_difference: explained, insufficient_data: missing } = history.plan.counts;
    const parts = [matched ? `${plural(matched, 'parcela igual', 'parcelas iguais')} ao cronograma` : null, different ? `${plural(different, 'diferente', 'diferentes')}` : null, explained ? `${plural(explained, 'com diferença explicada', 'com diferença explicada')}` : null, missing ? `${plural(missing, 'sem dado para conferir', 'sem dado para conferir')}` : null].filter(Boolean);
    list.push(parts.length ? `Pago contra o cronograma: ${joined(parts)}. Diferença não indica, por si, cobrança indevida ou atraso.` : 'Nenhuma parcela do cronograma venceu no período.');
    const rows = history.plan.items.filter((item) => item.category === 'confirmed_difference').slice(0, LIMITS.divergences);
    if (rows.length) tables.push({ title: 'Principal diferente do cronograma', basis: 'observado', columns: [{ key: 'operation', label: 'Operação', main: true }, { key: 'month', label: 'Mês', fold: '' }, { key: 'scheduled', label: 'Cronograma', align: 'end', narrow: 'cronograma:' }, { key: 'paid', label: 'Pago', align: 'end' }, { key: 'difference', label: 'Diferença', align: 'end' }],
      rows: rows.map((item) => ({ operation: item.operation, month: month(item.month), scheduled: moneyText(item.scheduled_principal, item.currency) ?? 'Sem registro', paid: moneyText(item.realized_principal, item.currency) ?? 'Sem registro', difference: item.difference === null || item.difference === undefined ? 'Não calculada' : signed(item.difference, item.currency), record: recordRef('operacao', item.facility_id) })) });
  } else list.push('O cronograma não pôde ser lido agora; o pago não foi comparado com ele.');
  list.push(...above);
  return section('custos', { metrics: [{ title: 'Pago no período', basis: 'observado', items }], charts, tables, list });
}

const rate = (value) => `${value.replace(/(\.\d{2})\d*$/, '$1').replace('.', ',')}%`;
function eventText(event) {
  const s = materialEventSummary(event.metadata);
  const parts = ['Mudança material do CDI'];
  if (s?.rate) parts.push(`de ${rate(s.rate.before)} para ${rate(s.rate.after)} ao ano`);
  const top = s?.exposures?.[0];
  if (top) parts.push(`maior efeito em ${top.name}: ${signed(top.delta, 'BRL')} nas parcelas${top.horizon_months ? ` em ${plural(top.horizon_months, 'mês', 'meses')}` : ''}`);
  if (s?.not_calculated) parts.push(`${plural(s.not_calculated, 'operação ficou', 'operações ficaram')} fora do cálculo`);
  return sentence(parts.join('; '));
}

function changes({ events, eventsTruncated, monitorOn, results, resultsTruncated }) {
  const rows = [
    ...(events ?? []).map((event) => ({ at: event.happened_at, on: day(event.happened_at), what: eventText(event), kind: 'Mercado', detail: null })),
    ...(results ?? []).map((row) => ({ at: row.closed_at, on: day(row.closed_at), what: sentence(row.objective || 'Missão sem objetivo registrado'), kind: 'Missão concluída', detail: missionResultSummary(row), record: recordRef('missao', row.id) }))
  ].sort((a, b) => String(b.at).localeCompare(String(a.at))).map(({ at: _at, ...row }) => row);
  const list = [];
  if (events === null) list.push('As mudanças do CDI não puderam ser lidas agora.');
  if (results === null) list.push('As missões concluídas não puderam ser lidas agora.');
  if (monitorOn === false) list.push('O acompanhamento do CDI está pausado: uma mudança pode ter ocorrido sem ser registrada.');
  if (monitorOn === null) list.push('A situação do acompanhamento do CDI não foi lida.');
  if (eventsTruncated || resultsTruncated) list.push('Só os registros mais recentes do período aparecem.');
  const nothing = !rows.length && events !== null && results !== null;
  return section('mudancas', { ...(nothing ? { text: 'Nenhuma mudança material do CDI registrada e nenhuma missão concluída no período.' } : {}), list,
    ...(rows.length ? { tables: [{ title: 'No período', basis: 'observado', columns: [{ key: 'on', label: 'Data', narrow: '' }, { key: 'what', label: 'O que aconteceu', main: true }, { key: 'kind', label: 'Tipo', fold: '' }, { key: 'detail', label: 'Resultado registrado', fold: '' }], rows }] } : {}) });
}

/** Aprovações de propostas e missões: as duas filas em que alguém precisa decidir. `approvals` nulo = pedidos não lidos. */
/** Missões que esperam alguém, uma vez cada: a mesma pode estar com a revisão em aberto e já dar para reavaliar. */
function waitingMissions({ groups }) {
  const found = new Map();
  for (const row of [groups.decide, groups.act_now, groups.reevaluate, groups.comparable ?? [], groups.review_open ?? []].flat()) found.set(row.mission_id, { ...(found.get(row.mission_id) ?? row), reasons: [...(found.get(row.mission_id)?.reasons ?? []), row.reason] });
  return [...found.values()];
}

/** Solicitações à espera da empresa que nenhum pedido de aprovação do recorte já representa. */
const ownTurns = (turns, approvals) => { const told = new Set([...(approvals?.items ?? []), ...(approvals?.above ?? [])].map((row) => row.rfq_id)); return (turns?.items ?? []).filter((row) => !told.has(row.id)); };

function decisions(queue, approvals, turns, names, group) {
  if (!queue && !approvals && !turns) return unread('decisoes', 'As missões, os pedidos de aprovação e as solicitações não puderam ser lidos agora; o que está pendente não foi verificado.');
  const open = queue ? waitingMissions(queue) : [];
  // Pedido de aprovação já diz a solicitação: ela não entra de novo como passo da empresa.
  const requests = approvals?.items ?? [], asked = ownTurns(turns, approvals);
  const list = [...(queue ? queue.gaps.map(operationGapText) : ['As missões não puderam ser lidas agora; o que está pendente nelas não foi verificado.']), ...(approvals ? [] : ['Os pedidos de aprovação não puderam ser lidos agora; o que está pendente neles não foi verificado.']), ...(turns ? [] : ['As solicitações em andamento não puderam ser lidas agora; as que esperam a empresa não foram verificadas.'])];
  if (approvals?.above.length) list.push(`${plural(approvals.above.length, 'pedido de aprovação está', 'pedidos de aprovação estão')} no nível do grupo e não ${approvals.above.length === 1 ? 'entra' : 'entram'} no recorte desta entidade: ${joined(approvals.above.slice(0, 3).map(requestText))}${approvals.above.length > 3 ? ' e outros' : ''}.`);
  if (turns?.above.length) list.push(`${plural(turns.above.length, 'solicitação do nível do grupo espera', 'solicitações do nível do grupo esperam')} um passo da empresa e não ${turns.above.length === 1 ? 'entra' : 'entram'} no recorte desta entidade: ${joined(turns.above.slice(0, 3).map((row) => `${askedText(row)} (${row.state.toLowerCase()})`))}${turns.above.length > 3 ? ' e outras' : ''}.`);
  if (!open.length && !requests.length && !asked.length) return section('decisoes', { ...(queue && !queue.gaps.length && approvals && turns ? { text: 'Nenhuma aprovação, solicitação ou missão aguarda alguém neste recorte.' } : {}), list });
  const effect = (row) => (row.estimate?.delta_installments ? `${signed(row.estimate.delta_installments, 'BRL')} nas parcelas${row.estimate.horizon_months ? ` em ${plural(row.estimate.horizon_months, 'mês', 'meses')}` : ''}` : 'Sem estimativa');
  const entityOf = (id) => names.get(String(id ?? '').toLowerCase()) ?? 'Nível de grupo';
  const approvalTable = requests.length ? [{ title: 'Propostas em aprovação', basis: 'declarado', columns: [{ key: 'what', label: 'Solicitação', main: true }, { key: 'provider', label: 'Instituição', fold: '' }, ...(group ? [{ key: 'entity', label: 'Entidade', fold: '' }] : []), { key: 'state', label: 'Situação', fold: '' }, { key: 'since', label: 'Desde', fold: 'desde' }, { key: 'amount', label: 'Valor da proposta', align: 'end' }],
    rows: requests.slice(0, LIMITS.decisions).map((row) => ({ what: row.title, provider: row.provider ?? 'Não informada', entity: entityOf(row.legal_entity_id), state: row.open ? [row.progress, row.validity?.replace(/\.$/, '')].filter(Boolean).join(' · ') : 'Precisa de novo pedido', since: row.since ? day(row.since) : null, amount: row.offered ? offeredText(row.offered) : 'Sem valor' })), href: '/finance/approvals.html',
    ...(requests.length > LIMITS.decisions ? { note: `Mais ${plural(requests.length - LIMITS.decisions, 'pedido', 'pedidos')} em Aprovações.` } : {}) }] : [];
  const turnTable = asked.length ? [{ title: 'Solicitações à espera da empresa', basis: 'declarado', columns: [{ key: 'what', label: 'Solicitação', main: true }, ...(group ? [{ key: 'entity', label: 'Entidade', fold: '' }] : []), { key: 'state', label: 'Situação', fold: '' }, { key: 'step', label: 'O que falta', fold: '' }, { key: 'deadline', label: 'Prazo de resposta', fold: 'prazo de resposta' }, { key: 'amount', label: 'Valor pedido', align: 'end' }],
    rows: asked.slice(0, LIMITS.decisions).map((row) => ({ what: row.title, entity: entityOf(row.legal_entity_id), state: row.state, step: row.turn.replace(/\.$/, ''), deadline: row.deadline ? day(row.deadline) : null, amount: row.asked ? moneyText(row.asked.amount, row.asked.currency) : 'Sem valor' })), href: '/finance/rfqs.html',
    ...(asked.length > LIMITS.decisions ? { note: `Mais ${plural(asked.length - LIMITS.decisions, 'solicitação', 'solicitações')} em Solicitações.` } : {}) }] : [];
  if (!open.length) return section('decisoes', { list, tables: [...approvalTable, ...turnTable] });
  return section('decisoes', { list: [...list, `O efeito é a estimativa registrada na proposta da missão.${queue.groups.decide.length ? ' A decisão é de quem tem esse papel e não a propôs.' : ''}`], tables: [...approvalTable, ...turnTable, { title: 'Aguardam alguém hoje', basis: 'calculado', columns: [{ key: 'what', label: 'Missão', main: true }, { key: 'state', label: 'Situação', fold: '' }, ...(group ? [{ key: 'entity', label: 'Entidade', fold: '' }] : []), { key: 'since', label: 'Desde', fold: 'desde' }, { key: 'effect', label: 'Efeito estimado', align: 'end', long: true }],
    rows: open.slice(0, LIMITS.decisions).map((row) => ({ what: String(row.objective || 'Missão sem objetivo registrado').trim().replace(/\.$/, ''), entity: entityOf(row.legal_entity_id), state: row.reasons.map((reason) => operationReason(reason).label).map((label, at) => (at ? label.toLowerCase() : label)).join(' e '), effect: effect(row), since: row.since ? day(row.since) : null, record: recordRef('missao', row.mission_id) })),
    ...(open.length > LIMITS.decisions ? { note: `Mais ${plural(open.length - LIMITS.decisions, 'missão', 'missões')} em Missões.` } : {}) }] });
}

function cellText(cell) {
  if (!cell || cell.value === null || cell.value === undefined) return 'Não calculado';
  if (cell.kind === 'text') return cell.value;
  if (cell.kind === 'ratio') return `${Number(cell.value).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}x${{ within: ', dentro do limite', outside: ', fora do limite', breach: ', fora do limite', not_comparable: ', não comparável' }[cell.status] ?? ''}`;
  if (cell.kind === 'money') return `${moneyText(cell.value, 'BRL')}${cell.month ? ` em ${month(cell.month)}` : ''}`;
  return cell.kind === 'base' ? moneyText(cell.value, 'BRL') : signed(cell.value, 'BRL');
}

function scenarios(saved, more) {
  if (saved === null) return unread('cenarios', 'Os cenários guardados não puderam ser lidos ou conferidos agora.');
  const tables = saved.flatMap((item) => {
    const { scenarios: [scenario], rows } = compareSaved([item]);
    if (!scenario || !rows.length) return [];
    return [{ title: scenario.title, basis: 'simulado', columns: [{ key: 'effect', label: 'Efeito', main: true }, { key: 'base', label: 'Base', align: 'end', narrow: 'base:' }, ...scenario.columns.map((column, i) => ({ key: `c${i}`, label: column.label, align: 'end' }))],
      rows: rows.map((row) => ({ effect: row.label, base: row.bases[0] ? cellText(row.bases[0]) : 'Sem base única', ...Object.fromEntries(scenario.columns.map((_, i) => [`c${i}`, row.cells[0][i] ? cellText(row.cells[0][i]) : 'Não calculado'])) })),
      note: [`Calculado com os registros de ${day(scenario.as_of)}`, ...scenario.columns.filter((column) => column.assumptions.length).map((column) => `${column.label}: ${column.assumptions.join(', ')}`)].join('. ').concat('.'), record: recordRef('investigacao', scenario.id) }];
  });
  if (!tables.length) return section('cenarios', { state: 'empty', text: 'Nenhum cenário com resultado foi guardado no período.' });
  return section('cenarios', { tables, list: [...(more ? [`Há mais ${plural(more, 'cenário guardado', 'cenários guardados')} no período.`] : []), 'Simulações sob as hipóteses de quem calculou. Não são previsão, oferta nem recomendação, e não foram recalculadas para este relatório.'] });
}

function gaps(quality) {
  if (!quality) return unread('dados', 'A qualidade dos dados não pôde ser lida agora.');
  const dims = quality.dimensions.filter((row) => row.gap || row.check || row.unread);
  const rows = dims.map((row) => ({ label: row.label, missing: row.gap ? String(row.gap) : row.unread ? 'Não lido' : 'Nenhuma', check: row.check ? String(row.check) : row.unread ? 'Não lido' : 'Nenhuma', effect: row.effect }));
  const list = quality.outside.filter((group) => !group.read || group.items.length).map((group) => (group.read ? `${group.label}: ${plural(group.items.length, 'pendência', 'pendências')} em ${plural(group.total, 'registro', 'registros')}. ${group.effect}` : `${group.label}: não foi possível ler agora.`));
  if (!quality.operations_total) return section('dados', { state: 'empty', text: 'Nenhuma operação ativa neste recorte.', list });
  return section('dados', { list, metrics: [{ title: 'Operações sem nenhuma lacuna', basis: 'calculado', items: [{ label: 'Operações completas', value: readyText(quality), ...(quality.operations_unsure ? { hint: unsureText(quality.operations_unsure) } : {}) }] }],
    ...(rows.length ? { tables: [{ title: 'O que falta, por dado', basis: 'calculado', columns: [{ key: 'label', label: 'Dado', main: true }, { key: 'effect', label: 'O que fica de fora', fold: '' }, { key: 'missing', label: 'Operações sem', align: 'end' }, { key: 'check', label: 'A conferir', align: 'end' }], rows, href: '/finance/data-quality.html' }] } : {}) });
}

/** O que falta no principal a vencer, por motivo: parcela sem data e saldo a atualizar são faltas diferentes. */
const partialText = (calendar) => leftCountLine(calendarLeft(calendar), (calendar.unscheduled ?? []).length);

/** Números da abertura. Cada um leva a seção de onde saiu: escondida a seção, o número sai junto. */
function headline({ structure, leftovers, calendar, board, boardAbove, history, queue, approvals, requests }) {
  const out = [];
  const lines = (rows) => ({ value: rows[0] ?? null, more: rows.slice(1) });
  if (structure?.operations.length) {
    const known = structure.operations.filter((row) => row.outstanding !== null).length, total = structure.operations.length, later = structure.operations.filter((row) => row.balance_state === 'not_started').length;
    const { value, more } = lines(structure.by_currency.filter((row) => row.outstanding !== null).map((row) => moneyText(row.outstanding, row.currency)));
    out.push({ section: 'divida', label: 'Dívida registrada', value: value ?? (later === total ? 'Ainda não começou' : 'Sem saldo registrado'), hint: [...more.map((text) => `e ${text}`), later ? balanceHint(total, total - known, later) : `${known} de ${plural(total, 'operação', 'operações')} com saldo`].join(' · ') });
    // Vencida ou substituída que ninguém confirmou ainda está dentro do total: quem lê o número precisa saber quanto dele é isso.
    const pending = new Set((leftovers ?? []).map((row) => row.facility_id)), unsure = structure.operations.filter((row) => pending.has(row.facility_id) && Number(row.outstanding)), part = principalTotals(unsure.map((row) => ({ amount: row.outstanding, currency: row.currency })));
    if (part.length) out.at(-1).hint += ` · inclui ${joined(part.map((row) => moneyText(row.amount, row.currency)))} de ${plural(unsure.length, 'operação vencida ou substituída, a confirmar', 'operações vencidas ou substituídas, a confirmar')}`;
    const twins = repeatedDebts(structure).filter((row) => Number(row.outstanding)), twice = principalTotals(twins.map((row) => ({ amount: row.outstanding, currency: row.currency })));
    if (twice.length) out.at(-1).hint += ` · ${joined(twice.map((row) => moneyText(row.amount, row.currency)))} podem contar em dobro: ${plural(twins.length, 'operação parece repetida', 'operações parecem repetidas')}`;
  }
  if (calendar) {
    const items = calendar.items.filter((item) => !item.overdue && item.group === 'principal');
    const texts = (rows) => principalTotals(rows).map((row) => moneyText(row.amount, row.currency));
    const soon = texts(items.filter((item) => item.on <= addDays(calendar.as_of, SOON_DAYS))), whole = texts(items);
    if (debtUnread(calendar)) out.push({ section: 'vencimentos', label: `Vence em ${SOON_DAYS} dias`, value: 'Não lido', hint: 'o principal a vencer não pôde ser lido agora' });
    else out.push({ section: 'vencimentos', label: `Vence em ${SOON_DAYS} dias`, value: soon[0] ?? (calendar.outside.length || calendar.unscheduled?.length ? 'Não dá para dizer' : 'Nada registrado'), hint: [...soon.slice(1).map((text) => `e ${text}`), whole.length ? `${joined(whole)} até ${month(calendar.until)}` : null, 'só principal', partialText(calendar) ? `parcial: ${partialText(calendar)}` : null].filter(Boolean).join(' · ') });
  }
  const above = aboveStates(boardAbove);
  if (board && (board.items.length || above.length)) {
    // Entrega de documento não tem índice: não é medição que falta.
    const measured = board.items.filter((item) => item.last).length, never = board.items.filter((item) => item.metric && !item.last).length;
    out.push({ section: 'covenants', label: 'Cláusulas fora do limite', value: measured ? `${board.outside} de ${measured}` : never ? 'Nenhuma medida' : board.items.length ? 'Só entregas' : 'Nenhuma registrada', hint: [board.late ? `${plural(board.late, 'com prazo vencido', 'com prazo vencido')}` : null, never ? plural(never, 'nunca medida', 'nunca medidas') : null, above.length ? `no nível do grupo: ${joined(above)}` : null].filter(Boolean).join(' · ') || null, tone: board.outside ? 'danger' : null });
  }
  const paid = history?.currencies.filter((row) => row.cost_total !== null) ?? [];
  if (history) out.push({ section: 'custos', label: 'Custo pago no período', value: paid.length ? moneyText(paid[0].cost_total, paid[0].currency) : 'Sem registro', hint: [...paid.slice(1).map((row) => `e ${moneyText(row.cost_total, row.currency)}`), paid.some((row) => !row.cost_complete) ? 'parcial: há componente não informado' : null].filter(Boolean).join(' · ') || null });
  if (queue || approvals) {
    const asked = ownTurns(requests, approvals).length, others = queue ? waitingMissions(queue).length - queue.groups.decide.length : 0;
    out.push({ section: 'decisoes', label: 'Decisões pendentes', value: String((queue?.groups.decide.length ?? 0) + (approvals?.items.filter((row) => row.open).length ?? 0)),
      hint: [others ? `e ${plural(others, 'outra ação', 'outras ações')}` : null, asked ? plural(asked, 'solicitação espera a empresa', 'solicitações esperam a empresa') : null, approvals?.above.length ? `mais ${approvals.above.length} no nível do grupo` : null, queue ? null : 'missões não lidas', approvals ? null : 'aprovações não lidas', requests ? null : 'solicitações não lidas'].filter(Boolean).join(' · ') || null });
  }
  return out;
}

/** Cláusulas com o mesmo passo pendente: três ou mais viram uma frase, com a data de cada uma. */
const LATE_MANY = { measure: 'cláusulas com o prazo vencido e sem a medição do período', deliver: 'entregas com o prazo vencido e sem a evidência do período' };
const LATE_NAMED = 5;

/**
 * O que pede atenção, uma vez cada assunto: limite, dívida que já devia ter saído, dívida que termina, prazos de cláusulas, garantias, datas
 * passadas e decisões. É ordem de leitura; nenhuma regra de risco nova, só estados que os motores já dão. O passo a passo fica na tela do registro.
 */
function attention({ asOf, group, structure, guarantees: panel, calendar, endings, leftovers, board, boardAbove, history, queue, approvals, requests: turns, quality }) {
  const out = [];
  const add = (sectionKey, tone, text, link = {}) => out.push({ section: sectionKey, tone, text: pluralText(text), record: null, href: null, ...link });
  // A cláusula do grupo também limita a empresa do recorte: entra aqui dizendo onde está.
  const clauses = [...(board?.items ?? []).map((item) => [item, '']), ...(boardAbove?.items ?? []).map((item) => [item, ', no nível do grupo'])];
  for (const [item, place] of clauses.filter(([row]) => outside(row))) {
    // A exceção é a do período medido; a linha pode já estar no período seguinte.
    const waived = item.last.waiver_until ?? (item.status === 'waived' ? item.waiver_until : null);
    add('covenants', waived ? 'warning' : 'danger', `${item.title}${place ? `${place},` : ''} está fora do limite: ${covenantText(item.last.value, item)}, com limite ${limitText(item)}${waived ? `. A exceção vale até ${day(waived)}` : item.last.status === 'non_compliant' ? '. A revisão concluiu que não foi cumprido' : ''}.`, { record: recordRef('covenant', item.period_id) });
  }
  // O contrato que terminou junto com a dívida dele, e o aviso prévio do que termina, vão na linha da dívida; voltam à própria linha se essa seção não estiver à vista.
  const overdue = calendar?.items.filter((row) => row.overdue && row.group === 'contract') ?? [], told = new Set((leftovers ?? []).map((row) => row.facility_id));
  const ofContract = (row, kind) => (row.contract_id ? overdue.find((item) => item.kind === kind && item.record === recordRef('contrato', row.contract_id)) : null) ?? null;
  // O registro que pode sair não tem o prazo nem a quitação cobrados: antes vem saber se é a mesma dívida.
  const twins = repeatedDebts(structure), twin = new Set(twins.map((row) => row.facility_id));
  for (const row of twins) add('divida', 'warning', repeatedBrief(row), { record: recordRef('operacao', row.facility_id) });
  const absorbed = new Map();
  for (const row of (leftovers ?? []).filter((item) => !twin.has(item.facility_id))) {
    const ended = ofContract(row, 'contract_end'), own = ended && !absorbed.has(ended) ? ended : null;
    if (own) absorbed.set(own, 'divida');
    add('divida', 'warning', leftoverBrief(row, { where: endingPlace(row), contractEndedOn: own?.on ?? null }), { record: recordRef('operacao', row.facility_id) });
  }
  // A solicitação que substitui uma operação que termina fica na linha dela, com o passo; volta à própria se essa seção não estiver à vista.
  const asked = new Map(ownTurns(turns, approvals).map((row) => [row.id, row])), cited = new Set();
  for (const row of endings?.filter((item) => endingPending(item) && !told.has(item.facility_id) && !twin.has(item.facility_id)) ?? []) {
    const own = asked.get(row.request?.id), notice = ofContract(row, 'notice');
    if (own) cited.add(own.id);
    if (notice) absorbed.set(notice, null);
    add('vencimentos', endingUnderway(row) && !own?.late ? 'info' : 'warning', [`${row.operation}${endingPlace(row)}: ${endingAmountText(row).replace(/^[OT]/, (first) => first.toLowerCase())}`, replacementBrief(row), own?.turn, notice ? `O aviso prévio do contrato venceu em ${day(notice.on)}.` : null].filter(Boolean).join(' '), { record: recordRef('operacao', row.facility_id) });
  }
  const late = clauses.filter(([row]) => row.late && row.step), many = Object.keys(LATE_MANY).filter((step) => late.filter(([row]) => row.step === step).length > 2);
  for (const step of many) {
    const rows = late.filter(([row]) => row.step === step).sort(([a], [b]) => String(a.due_on).localeCompare(String(b.due_on)));
    add('covenants', 'warning', `${rows.length} ${LATE_MANY[step]}: ${joined([...rows.slice(0, LATE_NAMED).map(([row, place]) => `${row.title} (${day(row.due_on)}${place})`), ...(rows.length > LATE_NAMED ? [`mais ${rows.length - LATE_NAMED}`] : [])])}.`, { href: '/finance/covenants.html' });
  }
  for (const [item, place] of late.filter(([row]) => !many.includes(row.step))) add('covenants', 'warning', `${item.title}${place}: prazo de ${day(item.due_on)} vencido. ${BOARD_STEPS[item.step].text}`, { record: recordRef('covenant', item.period_id) });
  const operations = new Map((structure?.operations ?? []).map((row) => [row.facility_id, row]));
  const due = panel?.status === 'available' ? panel.items.filter((item) => guaranteeDue(item, asOf)) : [];
  for (const item of due) add('garantias', 'warning', `${item.title}: ${guaranteeNote(item, { date: day, maturities: covered(item, operations, item.ends_before).map((row) => [row.operation, row.maturity_on]) }).replace(/^./, (first) => first.toLowerCase())}`, { record: recordRef('operacao', item.facility_ids[0]), href: '/finance/portfolio.html#garantias' });
  for (const item of overdue.filter((row) => absorbed.get(row) !== null)) add('vencimentos', 'warning', `${KIND_TEXT[item.kind]} de ${item.title}${!group && item.entity === GROUP_ENTITY ? ', no nível do grupo' : ''}: a data era ${day(item.on)}.`, { record: item.record ?? null, href: item.href ?? null, ...(item.kind === 'guarantee' && due.some((row) => row.title === item.title && row.ends_on === item.on) ? { unless: 'garantias' } : absorbed.has(item) ? { unless: absorbed.get(item) } : {}) });
  const requests = approvals?.items.filter((row) => row.open) ?? [];
  const stale = requests.filter((row) => row.validity_expired);
  if (requests.length) add('decisoes', stale.length ? 'warning' : 'info', `${requests.length === 1 ? `Espera aprovação: ${requestText(requests[0])}.` : `${requests.length} propostas esperam aprovação: ${joined(requests.slice(0, 3).map(requestText))}${requests.length > 3 ? ' e outras' : ''}.`}${requests.length === 1 ? (requests[0].validity ? ` ${requests[0].validity}` : '') : stale.length ? ` ${stale.length === 1 ? 'Uma já passou' : `${stale.length} já passaram`} da validade.` : ''}`, { href: '/finance/approvals.html' });
  const again = (approvals?.items.length ?? 0) - requests.length;
  if (again) add('decisoes', 'warning', `${again === 1 ? '1 pedido de aprovação precisa ser refeito: venceu ou ficou' : `${again} pedidos de aprovação precisam ser refeitos: venceram ou ficaram`} para trás da solicitação.`, { href: '/finance/approvals.html' });
  const turnLine = (rows, link = {}) => { if (rows.length) add('decisoes', rows.some((row) => row.late) ? 'warning' : 'info', rows.length === 1 ? `Espera a empresa: ${askedText(rows[0])}. ${rows[0].late ? `O prazo de resposta terminou em ${day(rows[0].deadline)}. ` : ''}${rows[0].turn}`
    : `${rows.length} solicitações esperam um passo da empresa: ${joined(rows.slice(0, 3).map(askedText))}${rows.length > 3 ? ' e outras' : ''}.${lateText(rows.filter((row) => row.late).length)}`, { href: rows.length === 1 ? `/finance/rfq.html?id=${encodeURIComponent(rows[0].id)}` : '/finance/rfqs.html', ...link }); };
  turnLine([...asked.values()].filter((row) => !cited.has(row.id)));
  for (const id of cited) turnLine([asked.get(id)], { unless: 'vencimentos' });
  const waiting = queue?.groups.decide.length ?? 0;
  if (waiting) add('decisoes', 'info', `${plural(waiting, 'missão aguarda', 'missões aguardam')} decisão.`, waiting === 1 ? { record: recordRef('missao', queue.groups.decide[0].mission_id) } : { href: '/finance/missions.html' });
  // Uma frase por missão, pelo passo que vem antes.
  const steps = queue ? waitingMissions(queue).map((row) => row.reasons[0]) : [], act = steps.filter((reason) => !['awaiting_decision', 'comparison_ready', 'review_task_open'].includes(reason)).length;
  if (act) add('decisoes', 'info', `${plural(act, 'missão pede', 'missões pedem')} execução ou reavaliação.`, { href: '/finance/missions.html' });
  for (const [reason, one, more] of [['comparison_ready', 'missão já pode ser comparada', 'missões já podem ser comparadas'], ['review_task_open', 'missão está com a revisão em aberto', 'missões estão com a revisão em aberto']]) {
    const count = steps.filter((step) => step === reason).length;
    if (count) add('decisoes', 'info', `${plural(count, one, more)}.`, { href: '/finance/missions.html' });
  }
  const different = history?.plan?.counts.confirmed_difference ?? 0;
  if (different) add('custos', 'info', `${plural(different, 'parcela paga', 'parcelas pagas')} com principal diferente do cronograma. A causa não está nos dados.`, { href: '/finance/spend.html' });
  const without = structure?.operations.filter((row) => row.outstanding === null && row.balance_state !== 'not_started') ?? [], later = structure?.operations.filter((row) => row.balance_state === 'not_started') ?? [];
  if (later.length) add('divida', 'info', later.length === 1 ? `${later[0].operation} ${startsText(later[0].starts_on)} e ainda não entra na dívida.` : `${later.length} operações contratadas ainda não começaram e não entram na dívida.`, later.length === 1 ? { record: recordRef('operacao', later[0].facility_id) } : { href: '/finance/portfolio.html' });
  if (without.length) add('divida', 'info', `${plural(without.length, 'operação', 'operações')} sem saldo ${without.length === 1 ? 'está' : 'estão'} fora dos totais.`, { href: '/finance/data-quality.html' });
  const incomplete = quality ? quality.operations_total - quality.operations_ready - (quality.operations_unsure ?? 0) : 0;
  if (incomplete) add('dados', 'info', `${plural(incomplete, 'operação tem', 'operações têm')} alguma lacuna no registro.`, { href: '/finance/data-quality.html' });
  if (quality?.operations_unsure) add('dados', 'info', `${unsureText(quality.operations_unsure)}.`, { href: '/finance/data-quality.html' });
  return out;
}

/**
 * @param {{asOf:string, today:string, group:boolean, entityNames?:Map<string,string>, structure:object|null, calendar:object|null, endings?:object[]|null, leftovers?:object[]|null, board:object|null, boardAbove?:object|null, guarantees?:object|null,
 *   history:object|null, events:object[]|null, eventsTruncated?:boolean, monitorOn:boolean|null, queue:object|null, approvals?:{items:object[],above:object[]}|null, requests?:{items:object[],above:object[]}|null, results:object[]|null, resultsTruncated?:boolean,
 *   saved:object[]|null, savedMore?:number, quality:object|null}} input  null = leitura que falhou; em `boardAbove`, sem cláusula do grupo à parte
 */
export function buildExecutiveReport({ asOf, today, group, entityNames = new Map(), structure, guarantees: panel = null, calendar, endings = null, leftovers = null, board, boardAbove = null, history, events, eventsTruncated = false, monitorOn, queue, approvals = null, requests = null, results, resultsTruncated = false, saved, savedMore = 0, quality }) {
  const past = asOf < today;
  // Para uma data passada, só entra o que o registro prova: saldos, pagamentos, eventos e cenários daquela época.
  const live = past ? { asOf, structure, history, guarantees: null, calendar: null, endings: null, leftovers: null, board: null, queue: null, approvals: null, requests: null, quality: null } : { asOf, group, structure, history, guarantees: panel, calendar, endings, leftovers, board, boardAbove, queue, approvals, requests, quality };
  const now = (key, build) => (past ? nowOnly(key) : build());
  // Organização de uma empresa só: o nome dela é o título, e repeti-lo em cada linha não diz nada.
  const only = group && entityNames.size === 1 ? [...entityNames.values()][0] : null;
  const sections = [
    debt(structure, group, past, only), now('garantias', () => guarantees(panel, structure)), now('vencimentos', () => maturities(calendar, group, endings, leftovers)), now('covenants', () => covenants(board, boardAbove)), costs(history),
    changes({ events, eventsTruncated, monitorOn, results, resultsTruncated }), now('decisoes', () => decisions(queue, approvals, requests, entityNames, group)), scenarios(saved, savedMore), now('dados', () => gaps(quality))
  ];
  return {
    version: EXECUTIVE_REPORT_VERSION, headline: headline(live), attention: attention(live), sections: sections.map((row) => ({ ...row, list: row.list?.length ? row.list : undefined, ...(only && row.tables ? { tables: row.tables.map((table) => withoutOnly(table, only)) } : {}) })),
    method: { key: 'metodo', heading: 'Como este relatório foi feito', list: [
      'Os números vêm dos registros da empresa e dos mesmos cálculos das telas do Arandu. Nenhum modelo de IA participa.',
      'Saldos, cronogramas, garantias e cláusulas são os declarados pela empresa. O Arandu não os confere com a instituição.',
      'O que não foi registrado aparece como falta, nunca como zero. Moedas diferentes não são somadas.',
      past ? 'Saldos e pagamentos são os conhecidos na data de corte. Nome e situação das operações são os de hoje.' : 'Garantias, vencimentos, covenants, decisões e lacunas são a situação no momento em que o relatório foi gerado.'
    ] }
  };
}
