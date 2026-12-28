// Calendário financeiro (ARA-51): tudo que tem data nos registros da empresa, mês a mês. Função pura, sem DOM.
//
//  - junta o que já existe: principal do cronograma declarado e vencimento final (debt-structure.mjs), covenants, waivers,
//    garantias, contratos, solicitações, tarefas e aprovações. Não cria prazo nem recalcula motor;
//  - valor é só principal. Juros exigem cenário e não entram; moedas não se somam;
//  - cada fonte é independente: a que falhou é nomeada em `unread`, e o que não tem data é contado, nunca vira atraso.
import { centsText } from './debt-concentration.mjs';
import { leftCounts, maturityOnly } from './maturity-only.mjs';
import { renewalPosition } from './contract-portfolio.mjs';
import { recordRef } from './record-links.mjs';
import { endingsUnread, renewalOver } from './settled-contracts.mjs';
import { RENEWAL_TASK_TITLES } from './task-source.mjs';

export const CALENDAR_MONTHS = Object.freeze([3, 6, 12, 24]);
export const CALENDAR_KINDS = Object.freeze([
  { key: 'principal', label: 'Dívida', items: ['start', 'principal', 'maturity'] },
  { key: 'covenant', label: 'Covenants', items: ['covenant', 'obligation', 'waiver'] },
  { key: 'contract', label: 'Contratos e garantias', items: ['notice', 'contract_end', 'guarantee'] },
  { key: 'work', label: 'Trabalho da equipe', items: ['rfq', 'approval', 'task'] }
]);
export const KIND_TEXT = Object.freeze({
  start: 'Início da operação', principal: 'Parcela de principal', maturity: 'Vencimento final', covenant: 'Covenant', obligation: 'Obrigação', waiver: 'Fim do waiver', notice: 'Aviso prévio',
  contract_end: 'Término do contrato', guarantee: 'Fim da garantia', rfq: 'Prazo de resposta', approval: 'Aprovação', task: 'Tarefa'
});
const ORDER = Object.keys(KIND_TEXT);
const GROUP_OF = Object.fromEntries(CALENDAR_KINDS.flatMap((g) => g.items.map((item) => [item, g.key])));
// Estados em que o período de covenant já não espera ninguém.
const CLOSED_PERIOD = new Set(['compliant', 'waived', 'not_applicable']);
const DAY = /^\d{4}-\d{2}-\d{2}/;
const day = (value) => (DAY.test(String(value ?? '')) ? String(value).slice(0, 10) : null);
const cents = (text) => { const m = /^(\d+)\.(\d{2})$/.exec(String(text ?? '')); return m ? BigInt(m[1]) * 100n + BigInt(m[2]) : null; };

/** Instante guardado com hora → dia no fuso em que a equipe trabalha. */
export const localDay = (value) => {
  if (!value || !Number.isFinite(Date.parse(value))) return null;
  return String(value).length === 10 ? value : new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(value));
};
export const monthsFrom = (asOf, count) => Array.from({ length: count }, (_, i) => { const [y, m] = asOf.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + i, 1)).toISOString().slice(0, 7); });
const lastDay = (month) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };

const START_NOTE = 'Registre o saldo quando o valor for liberado';
function debtItems(structure) {
  // Contratada que ainda não começou: a data é o dia do crédito, sem valor, porque não é parcela a pagar.
  const out = (structure?.operations ?? []).filter((o) => o.balance_state === 'not_started').map((o) => ({ kind: 'start', on: o.starts_on, title: o.operation, entity: o.entity, note: START_NOTE,
    record: recordRef('operacao', o.facility_id), href: `/finance/portfolio.html#facility-${o.facility_id}` }));
  const whole = new Set(maturityOnly(structure).map((o) => o.facility_id));
  for (const block of structure?.ladder_status === 'available' ? structure.by_currency ?? [] : []) {
    for (const entry of (block.ladder?.buckets ?? []).flatMap((b) => b.entries)) {
      out.push({ kind: entry.basis === 'final_maturity' ? 'maturity' : 'principal', on: entry.due_on, title: entry.operation, entity: entry.entity,
        amount: entry.amount, currency: block.currency, note: entry.basis === 'final_maturity' && whole.has(entry.facility_id) ? 'Sem cronograma: o saldo inteiro aparece nesta data' : null, record: recordRef('operacao', entry.facility_id), href: `/finance/portfolio.html#facility-${entry.facility_id}` });
    }
  }
  return out;
}

const contractItems = (rows, asOf) => rows.flatMap((c) => {
  const base = { title: c.title || (c.provider_name ? `Contrato com ${c.provider_name}` : 'Contrato sem título'), legal_entity_id: c.legal_entity_id ?? null, owner_id: c.owner_id ?? null,
    record: recordRef('contrato', c.id), href: `/finance/contracts.html?abrir=contrato#contract-${c.id}` };
  const position = renewalPosition(c, asOf);
  if (position.stage === 'none') return [];
  // Aviso de zero dia cai no próprio término: um marco só.
  // Com o substituto assinado ou a dívida já encerrada, o prazo que passou só pesa em quem renova sozinho.
  const over = renewalOver(c);
  const notice = position.deadline && c.renewal_notice_days > 0 && !(over && position.stage === 'past_notice' && !c.auto_renew)
    ? [{ ...base, kind: 'notice', on: position.deadline, note: [over, c.auto_renew ? 'Sem aviso, o contrato renova sozinho' : null].filter(Boolean).join('. ') || null }] : [];
  return [...notice, { ...base, kind: 'contract_end', on: day(c.ends_on), note: [over, position.stage === 'unknown_notice' ? 'Aviso prévio não informado' : null].filter(Boolean).join('. ') || null }];
});

const openPeriod = (p) => !p.cancellation_reason && !CLOSED_PERIOD.has(p.facts?.status);
const covenantItems = (rows) => rows.filter(openPeriod).map((p) => ({
  kind: p.kind === 'financial_covenant' ? 'covenant' : 'obligation', on: day(p.due_on), title: p.title || 'Obrigação sem título', legal_entity_id: p.legal_entity_id ?? null, owner_id: p.owner_id ?? null,
  note: p.facts?.status === 'non_compliant' ? 'Não conforme após revisão, sem exceção em vigor' : p.facts?.has_data ? 'Dados registrados, falta revisar' : 'Sem dados registrados', record: recordRef('covenant', p.id), href: `/finance/covenants.html?id=${p.id}` }));

const approvalDay = (row) => [...(row.stages ?? []).filter((s) => s.status === 'active').map((s) => localDay(s.due_at)), localDay(row.expires_at)].filter(Boolean).sort()[0] ?? null;

const BUILD = {
  covenants: (rows) => covenantItems(rows),
  waivers: (rows) => rows.map((w) => ({ kind: 'waiver', on: day(w.valid_until), title: w.title || 'Obrigação sem título', legal_entity_id: w.legal_entity_id ?? null, note: 'A exceção deixa de valer', record: recordRef('covenant', w.period_id), href: `/finance/covenants.html?id=${w.period_id}` })),
  guarantees: (rows) => rows.map((g) => ({ kind: 'guarantee', on: day(g.ends_on), title: g.description || 'Garantia sem descrição', legal_entity_id: g.legal_entity_id ?? null,
    record: recordRef('operacao', g.facility_id) ?? recordRef('contrato', g.contract_id), href: '/finance/portfolio.html#garantias' })),
  contracts: (rows, asOf) => contractItems(rows, asOf),
  rfqs: (rows) => rows.map((r) => ({ kind: 'rfq', on: day(r.response_deadline), title: r.title || 'Solicitação sem título', legal_entity_id: r.legal_entity_id ?? null, owner_id: r.owner_id ?? null, href: `/finance/rfq.html?id=${r.id}` })),
  tasks: (rows) => rows.map((t) => ({ kind: 'task', on: day(t.due_on), title: t.title || 'Tarefa sem título', legal_entity_id: t.legal_entity_id ?? null, owner_id: t.assignee_id ?? null, href: `/finance/tasks.html#task-${t.id}` })),
  approvals: (rows) => rows.map((a) => ({ kind: 'approval', on: approvalDay(a), title: a.title || 'Solicitação sem título', legal_entity_id: a.legal_entity_id ?? null, href: `/finance/rfq.html?id=${a.rfq_id}#aprovacoes` }))
};
/** Dono do prazo sem uma empresa específica. */
export const GROUP_ENTITY = 'Nível de grupo';
export const CALENDAR_SOURCES = Object.freeze({ debt: 'dívida', covenants: 'covenants e obrigações', waivers: 'waivers', guarantees: 'garantias', contracts: 'contratos', rfqs: 'solicitações', tasks: 'tarefas', approvals: 'aprovações' });

/** Principal conhecido por moeda numa lista de itens. Sem item com valor, lista vazia: nunca zero. */
export function principalTotals(items) {
  const by = new Map();
  for (const item of items) { const amount = item.currency ? cents(item.amount) : null; if (amount !== null) by.set(item.currency, (by.get(item.currency) ?? 0n) + amount); }
  return [...by].sort(([a], [b]) => a.localeCompare(b)).map(([currency, total]) => ({ currency, amount: centsText(total) }));
}

/**
 * @param {{asOf:string, months?:number, structure?:object|null, sources?:Record<string, object[]|null>, entityNames?:Map<string,string>}} input
 * Em `sources`, `null` = leitura que falhou; ausente = fora do recorte pedido.
 */
export function buildFinancialCalendar({ asOf, months = 12, structure = null, sources = {}, entityNames = new Map() }) {
  if (!CALENDAR_MONTHS.includes(months) || !DAY.test(asOf ?? '')) throw new Error('Recorte de calendário inválido.');
  const keys = monthsFrom(asOf, months);
  const until = lastDay(keys.at(-1));
  const all = structure ? debtItems(structure) : [];
  // A rotina de covenants abre uma tarefa por período: o prazo é o mesmo e aparece uma vez, no próprio período.
  const covered = new Set((sources.covenants ?? []).filter(openPeriod).map((p) => p.task_id).filter(Boolean));
  // O mesmo vale para a tarefa de renovação de um contrato cujo aviso prévio cabe no calendário. Se alguém a assumiu, o aviso é com essa pessoa.
  const noticed = new Set((sources.contracts ?? []).filter((c) => { const limit = c.renewal_notice_days > 0 ? renewalPosition(c, asOf).deadline : null; return limit && limit <= until; }).map((c) => recordRef('contrato', c.id)));
  const shown = new Set(contractItems(sources.contracts ?? [], asOf).filter((item) => item.kind === 'notice').map((item) => item.record)), taken = new Map();
  for (const t of sources.tasks ?? []) {
    const contract = RENEWAL_TASK_TITLES.includes(t.title) ? recordRef('contrato', t.related_id) : null;
    // Aviso que deixou de valer não esconde a tarefa que alguém assumiu.
    if (!contract || !noticed.has(contract) || (t.assignee_id && !shown.has(contract))) continue;
    covered.add(t.id);
    if (t.assignee_id) taken.set(contract, t.assignee_id);
  }
  for (const [key, rows] of Object.entries(sources)) if (Array.isArray(rows)) all.push(...BUILD[key](key === 'tasks' ? rows.filter((t) => !covered.has(t.id)) : rows, asOf));
  const items = [];
  const undated = {};
  let later = 0;
  for (const item of all) {
    if (!item.on) { undated[item.kind] = (undated[item.kind] ?? 0) + 1; continue; }
    if (item.on > until) { later += 1; continue; }
    const { legal_entity_id: entityId, ...rest } = item;
    if (item.kind === 'notice' && taken.has(item.record)) rest.owner_id = taken.get(item.record);
    items.push({ ...rest, group: GROUP_OF[item.kind], entity: item.entity ?? (entityId ? entityNames.get(String(entityId).toLowerCase()) ?? null : GROUP_ENTITY), overdue: item.on < asOf });
  }
  items.sort((a, b) => a.on.localeCompare(b.on) || ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || a.title.localeCompare(b.title, 'pt-BR'));
  const outside = structure?.ladder_status === 'available' ? (structure.by_currency ?? []).flatMap((b) => (b.ladder?.unallocated ?? []).map((u) => ({ operation: u.operation, record: recordRef('operacao', u.facility_id), amount: u.amount, currency: b.currency, reason: u.reason }))) : [];
  const withoutBalance = (structure?.operations ?? []).filter((o) => o.outstanding === null && o.balance_state !== 'not_started').map((o) => ({ operation: o.operation, record: recordRef('operacao', o.facility_id), amount: null, currency: o.currency, reason: o.balance_state === 'conflict' ? 'saldos em conflito na mesma data' : 'sem saldo registrado' }));
  // Vencimento final depois do período e nenhum cronograma: parcela que vença antes não está nos totais.
  const unscheduled = structure?.ladder_status === 'available' ? maturityOnly(structure, until).map((o) => ({ operation: o.operation, facility_id: o.facility_id, record: recordRef('operacao', o.facility_id), amount: o.outstanding, currency: o.currency, maturity_on: o.maturity_on })) : [];
  return {
    unscheduled,
    // Dívida no nível do grupo ou nas unidades não entra nas parcelas de uma empresa: vira aviso, com o saldo que já foi lido.
    group_level: structure?.group_level ?? null, unit_level: structure?.unit_level ?? null,
    endings_unread: endingsUnread(sources.contracts),
    as_of: asOf, until, months: keys, items, undated, later, outside: [...outside, ...withoutBalance],
    unread: [...(structure?.ladder_status === 'available' ? [] : [CALENDAR_SOURCES.debt]), ...Object.entries(sources).filter(([, rows]) => rows === null).map(([key]) => CALENDAR_SOURCES[key])]
  };
}

/** Operações fora dos totais do calendário, por motivo. */
export const calendarLeft = (calendar) => leftCounts((calendar.outside ?? []).map((row) => ({ id: row.record, reason: row.reason, amount: row.amount })));

/** Régua de meses: principal conhecido e quantos itens, mais a parte do mês no período, por moeda. */
export function monthRuler(calendar, items = calendar.items) {
  const live = items.filter((i) => !i.overdue);
  const whole = new Map(principalTotals(live).map((t) => [t.currency, cents(t.amount)]));
  return calendar.months.map((month) => {
    const rows = live.filter((i) => i.on.startsWith(month));
    const totals = principalTotals(rows).map((t) => ({ ...t, share_bps: whole.get(t.currency) > 0n ? Number((cents(t.amount) * 10000n) / whole.get(t.currency)) : null }));
    return { month, count: rows.length, totals };
  });
}

const escapeText = (text) => String(text).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const octets = (char) => { const code = char.codePointAt(0); return code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4; };
// RFC 5545: linha de até 75 octetos; a continuação começa com espaço.
function fold(line) {
  const parts = [];
  let part = '';
  let size = 0;
  for (const char of line) {
    if (size + octets(char) > 75) { parts.push(part); part = ' '; size = 1; }
    part += char; size += octets(char);
  }
  return [...parts, part].join('\r\n');
}

/** Arquivo de agenda (.ics), dia inteiro. Texto igual ao da tela: sem identificador interno e sem valor se `amounts` for falso. */
export function calendarIcs(items, { stamp, amountText, amounts = true }) {
  const at = stamp.replace(/[-:]/g, '').replace(/\.\d+/, '');
  const compact = (on) => on.replace(/-/g, '');
  const next = (on) => new Date(Date.parse(`${on}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const events = items.map((i, index) => ['BEGIN:VEVENT', `UID:${compact(i.on)}-${index}-${at}@arandu`, `DTSTAMP:${at}`, `DTSTART;VALUE=DATE:${compact(i.on)}`, `DTEND;VALUE=DATE:${compact(next(i.on))}`,
    `SUMMARY:${escapeText(`${KIND_TEXT[i.kind]}: ${i.title}`)}`, `DESCRIPTION:${escapeText([amounts && i.amount ? `${amountText(i)} de principal, sem juros` : null, i.entity, i.note].filter(Boolean).join('\n'))}`, 'TRANSP:TRANSPARENT', 'END:VEVENT']);
  return `${['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Arandu//Calendario financeiro//PT-BR', 'CALSCALE:GREGORIAN', ...events.flat(), 'END:VCALENDAR'].map(fold).join('\r\n')}\r\n`;
}
