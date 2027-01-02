// Qualidade dos dados (ARA-51): o que cada operação tem registrado, o que falta e o que deixa de funcionar por causa disso.
// Função pura; compõe leituras que já existem e não calcula nada financeiro novo:
//   * buildDebtStructure   — saldo, cronograma coerente, vencimento, indexador, contrato e termos (a cobertura do Twin);
//   * buildPaymentHistory  — parcelas vencidas sem lançamento e lançamentos sem conferência;
//   * covenantBoard        — cláusulas à espera de medição, entrega ou revisão.
// Não há nota nem índice de qualidade: só contagem de operações e, por moeda, o saldo que elas representam. Fonte não lida
// aparece como não lida, nunca como dado completo.
import { BATCH_INDEXERS } from './contract-batch.mjs';
import { covenantBoard, BOARD_STEPS } from './covenant-board.mjs';
import { centsText } from './debt-concentration.mjs';
import { guaranteeStray } from './debt-guarantees.mjs';
import { scheduleGapText, staleBalance } from './maturity-only.mjs';
import { moneyText } from './display-text.mjs';
import { GROUP_LEVEL } from './economic-dependency-map.mjs';
import { startedText, startsText } from './operation-start.mjs';
import { DEFAULT_REVIEW_DAYS } from './portfolio.mjs';
import { repeatedRows, sameDebt, sameGuarantee } from './repeated-records.mjs';
import { CLOSE_CONTRACT, debtClosedText, settledContracts } from './settled-contracts.mjs';

export const QUALITY_DIMENSIONS = Object.freeze([
  { key: 'balance', label: 'Saldo', effect: 'Fica fora da dívida total, da concentração e dos cenários.' },
  { key: 'rate', label: 'Taxa', effect: 'Fica fora dos cenários de juros e da comparação de estruturas.' },
  { key: 'maturity', label: 'Vencimento', effect: 'Não aparece nos vencimentos nem na janela de refinanciamento.' },
  { key: 'schedule', label: 'Cronograma', effect: 'As parcelas não entram no calendário, na escada de vencimentos nem em pago × cronograma.' },
  { key: 'contract', label: 'Contrato', effect: 'Covenants e termos do contrato não se ligam a esta operação.' },
  { key: 'payments', label: 'Pagamentos', effect: 'O custo pago e a comparação com o cronograma ficam parciais.' },
  { key: 'review', label: 'Confirmação', effect: 'Os cálculos usam o cadastro como está, sem alguém ter confirmado que ainda vale.' }
].map(Object.freeze));
/** Meses de pagamentos conferidos aqui: os mesmos da visão padrão de Custos financeiros. */
export const QUALITY_MONTHS = 3;
const FIXED = 'pre';

const day = (value) => (value ? String(value).slice(0, 10) : null);
const addDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const cents = (value) => { const [whole, fraction = ''] = String(value).split('.'); return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2)); };
const empty = (value) => value === null || value === undefined || value === '';
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const ok = (text, on = null) => ({ state: 'ok', text, on });
const gap = (text, action, more = {}) => ({ state: 'gap', text, action, on: null, ...more });
const check = (text, action, more = {}) => ({ state: 'check', text, action, on: null, ...more });
const unread = (text) => ({ state: 'unread', text, on: null });

function rateCell(o, f) {
  if (!o.indexer || o.indexer === 'other') return gap('Indexador não informado.', 'complete', { field: 'indexer' });
  if (!f) return unread('A taxa não pôde ser lida agora.');
  if (o.indexer === FIXED) return empty(f.rate_pct_year) ? gap('Operação prefixada sem taxa informada.', 'complete', { field: 'rate_pct_year' }) : ok('Taxa prefixada informada.');
  if (empty(f.spread_pct_year) && o.rate_in_contract) return ok('Percentual do CDI e spread informados nos termos do contrato.');
  return empty(f.spread_pct_year) ? gap(`Indexada a ${o.indexer_label}, sem spread informado.`, 'complete', { field: 'spread_pct_year' }) : ok('Indexador e spread informados.');
}
// Valores da mesma operação que não cabem juntos (ARA-34): "400.000" gravado como 400 deixa um registro cem ou mil vezes menor
// que o outro. É conferência, não correção: o texto mostra os dois valores e quem decide é a pessoa, no documento.
//   * saldo ou limite 100 vezes o principal (ou principal 100 vezes o limite) não acontece por juros, correção ou uso parcial;
//   * saldo mil vezes menor que o principal pode ser fim de contrato: cronograma que confere com o saldo encerra a dúvida.
const FAR = 100n, NEAR_END = 1000n;
const positive = (value) => { if (empty(value)) return null; const n = cents(value); return n > 0n ? n : null; };
const lower = (small, smallName, big, bigName, currency) => `${smallName}, ${moneyText(small, currency)}, é muito menor que ${bigName}, ${moneyText(big, currency)}. Confira no documento se algum foi gravado sem os milhares.`;
function smallBalance(o, f) {
  const balance = positive(o.outstanding), principal = positive(f?.principal_amount);
  return balance && principal && principal >= balance * NEAR_END && o.schedule_state !== 'declared' ? lower(o.outstanding, 'O saldo', f.principal_amount, 'o principal contratado', o.currency) : null;
}
function smallRecord(o, f) {
  const balance = positive(o.outstanding), principal = positive(f.principal_amount), limit = positive(f.approved_limit);
  const far = (small, big) => small && big && big >= small * FAR;
  if (far(principal, balance)) return { field: 'principal_amount', text: lower(f.principal_amount, 'O principal contratado', o.outstanding, 'o saldo', o.currency) };
  if (far(limit, balance)) return { field: 'approved_limit', text: lower(f.approved_limit, 'O limite aprovado', o.outstanding, 'o saldo', o.currency) };
  if (far(principal, limit)) return { field: 'principal_amount', text: lower(f.principal_amount, 'O principal contratado', f.approved_limit, 'o limite aprovado', o.currency) };
  if (far(limit, principal)) return { field: 'approved_limit', text: lower(f.approved_limit, 'O limite aprovado', f.principal_amount, 'o principal contratado', o.currency) };
  return null;
}
// `batch`: ação da carteira que registra este dado em várias operações de uma vez.
const UPDATE = 'atualizar-saldos';
function balanceCell(o, f, reviewDays, today) {
  if (o.balance_state === 'conflict') return gap('Há dois saldos diferentes no mesmo instante. Nenhum foi escolhido.', 'balance', { mismatch: true, batch: UPDATE });
  if (o.balance_state === 'not_started') return { state: 'none', text: `A operação ${startsText(o.starts_on)}. Registre o saldo quando o valor for liberado.`, on: null };
  if (o.balance_state !== 'known') return gap(o.began_on ? `A operação ${startedText(o.began_on)} e ainda não tem saldo registrado.` : 'Nenhum saldo registrado.', 'balance', { batch: UPDATE });
  const on = day(o.balance_as_of), small = smallBalance(o, f);
  if (small) return check(small, 'balance', { on, effect: 'A dívida total, a concentração e os cenários somam este valor como está.' });
  return on && addDays(on, reviewDays) < today ? check(`Saldo mais antigo que os ${reviewDays} dias de revisão desta operação.`, 'balance', { on, batch: UPDATE }) : ok('Saldo registrado.', on);
}
function scheduleCell(o, read) {
  if (!read) return unread('O cronograma não pôde ser lido agora.');
  if (o.schedule_state === 'declared') return ok('Cronograma de principal coerente com o saldo.');
  if (o.balance_state === 'not_started') return { state: 'none', text: 'As parcelas são conferidas com o saldo, depois do início.', on: null };
  // Sem saldo não há com que conferir: resolver o saldo vem antes, e a pendência não é contada duas vezes.
  if (o.schedule_state === 'no_balance') return { state: 'waits', text: 'Depende do saldo para ser conferido.', on: null };
  if (o.schedule_state === 'missing') return gap('Nenhum cronograma de principal registrado.', 'schedule', { batch: 'registrar-cronogramas' });
  // Existe e não confere: dizer o motivo e abrir o registro que resolve, em vez de pedir um cronograma que já está lá.
  const why = scheduleGapText(o.schedule_reasons) ?? 'saldo e cronograma não conferem', stale = staleBalance(o.schedule_reasons);
  return gap(`O cronograma registrado não confere: ${why}.`, stale ? 'balance' : 'schedule', { mismatch: true, ...(stale ? { batch: UPDATE } : {}) });
}
function contractCell(o) {
  if (!o.contract_id) return gap('Operação sem contrato vinculado.', 'complete', { field: 'contract_id', ...(BATCH_INDEXERS.includes(o.indexer) ? { batch: 'registrar-contratos' } : {}) });
  return o.contract_version === null ? gap('Contrato vinculado, sem termos registrados.', 'terms') : ok('Contrato vinculado, com termos registrados.');
}
function paymentCell(o, history, unverified) {
  if (!history?.plan) return unread('Os pagamentos não puderam ser lidos agora.');
  const plan = history.plan.operations.find((row) => row.facility_id === o.facility_id);
  const missing = (plan?.cells ?? []).filter((cell) => cell.state === 'missing');
  const unpaid = missing.every((cell) => cell.paid === null && cell.label === 'Sem pagamento lançado');
  if (missing.length) return gap(unpaid ? `${count(missing.length, 'parcela vencida', 'parcelas vencidas')} sem pagamento lançado.` : `${count(missing.length, 'mês', 'meses')} com pagamento incompleto contra o cronograma.`,
    'payment', { months: missing.map((cell) => ({ month: cell.month, principal: cell.scheduled })), ...(unpaid ? { batch: 'registrar-pagamentos' } : {}) });
  const waiting = unverified.get(o.facility_id) ?? 0;
  if (waiting) return check(`${count(waiting, 'lançamento', 'lançamentos')} sem conferência.`, 'verify', { batch: 'conferir-pagamentos' });
  const entries = history.currencies.flatMap((c) => c.by_operation).filter((row) => row.facility_id === o.facility_id);
  if (!entries.length) return { state: 'none', text: `Nenhuma parcela vencida nem pagamento nos últimos ${QUALITY_MONTHS} meses.`, on: null };
  // Principal sem juros é registro parcial: o custo da operação fica desconhecido, não zero.
  return entries.every((row) => row.components.interest === null) ? check('Há pagamentos sem os juros informados.', 'payments') : ok('Pagamentos lançados e conferidos.');
}
function reviewCell(o, f, reviewDays, today, first) {
  if (!f) return unread('A confirmação não pôde ser lida agora.');
  // O registro mais recente aponta o primeiro: o assunto aparece uma vez, na operação que a pessoa mais provavelmente vai retirar.
  if (first) return check(`Parece a mesma dívida que “${first.name}”, registrada antes: a mesma instituição, moeda e valor.`, 'repeated', { first: first.id, effect: 'Se for a mesma, a dívida total, a concentração e os cenários contam o valor em dobro.' });
  const small = smallRecord(o, f);
  if (small) return check(small.text, 'correct', { field: small.field, effect: 'A carteira e as comparações usam este valor como está.' });
  const on = day(f.verified_at);
  if (!on) return check('O cadastro ainda não foi confirmado por alguém.', 'confirm');
  return addDays(on, reviewDays) < today ? check(`A última confirmação passou dos ${reviewDays} dias de revisão desta operação.`, 'confirm', { on }) : ok('Cadastro confirmado.', on);
}

function outside({ covenants, contracts, facilities, guarantees, facts, today }) {
  const groups = [];
  const add = (key, label, effect, rows, map) => groups.push(rows === null ? { key, label, effect, read: false, total: null, items: [] } : { key, label, effect, read: true, total: rows.length, items: rows.map(map).filter(Boolean) });
  add('covenants', 'Covenants e obrigações', 'Sem medição ou evidência, não dá para saber a folga nem concluir o período.', covenants === null ? null : covenantBoard({ rows: covenants, waivers: null, today }).items,
    (row) => (['measure', 'deliver', 'review'].includes(row.step) ? { kind: 'covenant', id: row.period_id, title: row.title, text: BOARD_STEPS[row.step].text, step: row.step, action: BOARD_STEPS[row.step].label, on: row.due_on, late: row.late } : null));
  // Sem a carteira lida não dá para dizer que falta a operação: a conferência do término segue sozinha.
  const funded = facilities === null ? null : new Set(facilities.filter((row) => (row.status ?? 'active') === 'active').map((row) => row.contract_id)), settled = settledContracts(facilities ?? []);
  add('contracts', 'Contratos', 'Contrato sem data de término não avisa sobre renovação. Contrato de crédito sem operação deixa a dívida fora da exposição, do caixa e dos cenários.', contracts, (row) => {
    const loose = funded && row.product === 'credit' && !funded.has(row.id);
    if (row.ends_on && !loose) return null;
    // A dívida existiu e foi encerrada: registrar de novo a duplicaria.
    if (loose && settled.has(row.id)) return { kind: 'contrato', id: row.id, title: row.title || (row.provider_name ? `Contrato com ${row.provider_name}` : 'Contrato sem título'), action: CLOSE_CONTRACT, close: true, text: `${debtClosedText(settled.get(row.id))} Encerre o contrato ou, se ainda houver dívida nele, registre a operação que falta.` };
    return { kind: 'contrato', id: row.id, title: row.title || (row.provider_name ? `Contrato com ${row.provider_name}` : 'Contrato sem título'), action: 'Abrir contrato', ...(loose ? { register: true } : {}),
      text: [loose ? 'Contrato de crédito vigente sem operação ativa na carteira. Registre a operação ou, se a dívida já foi quitada, encerre o contrato.' : null, row.ends_on ? null : 'Sem data de término. Confira se o prazo é mesmo indeterminado.'].filter(Boolean).join(' ') };
  });
  const repeated = repeatedRows(guarantees ?? [], sameGuarantee);
  add('guarantees', 'Garantias', 'Sem valor ou operação, a garantia não entra no total comprometido nem se liga à dívida que ela cobre.', guarantees, (row) => {
    const missing = [empty(row.committed_amount) ? 'valor' : null, row.facility_id ? null : 'operação', row.ends_on ? null : 'data de término'].filter(Boolean);
    const entry = { kind: 'garantia', id: row.id, title: row.description }, stray = guaranteeStray(row);
    // Só ativas chegam aqui: vencida e ativa é cadastro a conferir, não garantia perdida.
    if (row.ends_on && row.ends_on < today) return { ...entry, text: `A data de término já passou e ela continua ativa${missing.length ? `. Falta informar: ${missing.join(', ')}` : ''}. Informe a renovação ou marque como liberada ou expirada.${stray ? ` ${stray}` : ''}`, action: 'Atualizar garantia', on: row.ends_on, late: true };
    const first = repeated.get(row.id);
    if (first) return { ...entry, text: 'Parece a mesma garantia registrada antes, com o mesmo tipo e a mesma descrição. Se for, marque esta como liberada: o valor comprometido conta em dobro.', action: 'Conferir garantia' };
    if (stray) return { ...entry, text: `${stray} Quem só acessa a empresa da dívida pode não ver esta garantia.${missing.length ? ` Falta informar: ${missing.join(', ')}.` : ''}`, action: 'Corrigir a empresa' };
    return missing.length ? { ...entry, text: `Falta informar: ${missing.join(', ')}.`, action: 'Completar garantia' } : null;
  });
  if (facts === undefined) return groups;
  if (facts === null) groups.push({ key: 'documents', label: 'Dados lidos de documentos', effect: '', read: false, total: null, items: [] });
  else {
    const byDocument = new Map();
    for (const row of facts) { const entry = byDocument.get(row.extraction_id) ?? { waiting: 0, title: row.title ?? 'Documento' }; if (row.status !== 'confirmed') entry.waiting += 1; byDocument.set(row.extraction_id, entry); }
    groups.push({ key: 'documents', label: 'Dados lidos de documentos', effect: 'O que foi lido de um documento só vale depois que alguém confirma.', read: true, total: byDocument.size,
      items: [...byDocument].filter(([, entry]) => entry.waiting).map(([id, entry]) => ({ kind: 'extracao', id, title: entry.title, text: `${count(entry.waiting, 'dado espera', 'dados esperam')} confirmação.`, action: 'Conferir dados' })) });
  }
  return groups;
}

/**
 * @param {{today:string, structure:object, facilities?:object[]|null, history?:object|null, payments?:object[]|null, covenants?:object[]|null, contracts?:object[]|null,
 *   guarantees?:object[]|null, facts?:object[]|null, sources?:object[]|null}} input
 * Só `structure` é obrigatória. Qualquer outra fonte nula é uma leitura que falhou; `facts` ausente = documentos fora deste recorte.
 */
export function buildDataQuality({ today, structure, facilities = null, history = null, payments = null, covenants = null, contracts = null, guarantees = null, facts, sources = null }) {
  const byId = new Map((facilities ?? []).map((row) => [row.id, row]));
  const unverified = new Map();
  const reversed = new Set((payments ?? []).filter((row) => row.entry_kind === 'reversal').map((row) => row.reverses_payment_id));
  for (const row of payments ?? []) if (row.entry_kind === 'payment' && row.verification_status === 'unverified' && !reversed.has(row.id)) unverified.set(row.facility_id, (unverified.get(row.facility_id) ?? 0) + 1);
  const scheduleRead = structure.ladder_status === 'available';
  // Só entre ativas: a encerrada já não soma.
  const repeated = repeatedRows((facilities ?? []).filter((row) => (row.status ?? 'active') === 'active'), sameDebt);
  const operations = structure.operations.map((o) => {
    const f = byId.get(o.facility_id) ?? null;
    const reviewDays = Number(f?.review_after_days) || DEFAULT_REVIEW_DAYS;
    const cells = { balance: balanceCell(o, f, reviewDays, today), rate: rateCell(o, f), maturity: o.maturity_on ? ok('Vencimento final informado.', o.maturity_on) : gap('Vencimento final não informado.', 'complete', { field: 'maturity_on' }),
      schedule: scheduleCell(o, scheduleRead), contract: contractCell(o), payments: paymentCell(o, payments === null ? null : history, unverified), review: reviewCell(o, f, reviewDays, today, repeated.get(o.facility_id)) };
    const states = Object.values(cells).map((cell) => cell.state);
    const gaps = states.filter((state) => state === 'gap').length, mismatches = Object.values(cells).filter((cell) => cell.mismatch).length, checks = states.filter((state) => state === 'check').length;
    return { facility_id: o.facility_id, operation: o.operation, entity: o.entity, legal_entity_id: o.legal_entity_id === GROUP_LEVEL ? null : o.legal_entity_id, institution: o.institution, contract_id: o.contract_id, currency: o.currency, outstanding: o.outstanding, ...(o.balance_state === 'not_started' ? { starts_on: o.starts_on } : {}), cells,
      gaps, mismatches, checks, repeated: repeated.has(o.facility_id), ready: gaps + checks === 0 && !states.includes('unread') && !states.includes('waits'),
      // Nada falta no que foi lido, mas nem tudo foi lido: não dá para dizer que está completa nem que não está.
      unsure: gaps + checks === 0 && states.includes('unread') && !states.includes('waits') };
  // Repetida vem antes de tudo: completar os dados dela só aumentaria o que será retirado.
  }).sort((a, b) => Number(b.repeated) - Number(a.repeated) || b.gaps - a.gaps || b.checks - a.checks || a.operation.localeCompare(b.operation, 'pt-BR'));
  const dimensions = QUALITY_DIMENSIONS.map((dimension) => {
    const states = operations.map((o) => o.cells[dimension.key].state);
    const tally = (state) => states.filter((value) => value === state).length;
    return { ...dimension, total: states.length, ok: tally('ok') + tally('none'), gap: tally('gap') + tally('waits'), check: tally('check'), unread: tally('unread') };
  });
  const by_currency = [...new Set(operations.map((o) => o.currency))].sort((a, b) => Number(b === 'BRL') - Number(a === 'BRL') || String(a).localeCompare(String(b))).map((currency) => {
    const own = operations.filter((o) => o.currency === currency);
    const total = (rows) => rows.filter((o) => o.outstanding !== null).reduce((sum, o) => sum + cents(o.outstanding), 0n);
    const known = own.some((o) => o.outstanding !== null);
    const ready = own.filter((o) => o.ready), unsure = own.filter((o) => o.unsure).length;
    return { currency, operations: own.length, ready: ready.length, unsure, without_balance: own.filter((o) => o.outstanding === null && !o.starts_on).length, not_started: own.filter((o) => o.starts_on).length,
      outstanding: known ? centsText(total(own)) : null, outstanding_ready: known && !(unsure && !ready.length) ? centsText(total(ready)) : null };
  });
  return { as_of: today, group_level: structure.group_level ?? null, unit_level: structure.unit_level ?? null, months: QUALITY_MONTHS, operations_total: operations.length, operations_ready: operations.filter((o) => o.ready).length, operations_unsure: operations.filter((o) => o.unsure).length, dimensions, by_currency, operations,
    outside: outside({ covenants, contracts, facilities, guarantees, facts, today }), sources };
}
