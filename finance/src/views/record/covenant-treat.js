// O que vem depois de medir um covenant: passar a revisão a outra pessoa e ver quanto falta para o limite. A tarefa é a que o
// banco já cria para cada período (e encerra quando a revisão conclui); a conta é do servidor, com valores que a pessoa informa.
import { ROLE_LABELS, cutoffToday, el, moneyIn, textSpan } from '../../core.js';
import { button, field, linkButton, mutedText, onSubmit } from '../../ui.js';
import { carryClause } from '../clause-carry.js';
import { canSimulateClause, clauseScenarioHref } from '../../../../lib/finance/covenant-scenario-link.mjs';
import { moneyInput } from '../../../../lib/finance/money-input.mjs';
import { ebitdaRatio } from '../../../../lib/finance/covenant-room.mjs';
import { debtOfClause } from '../../../../lib/finance/registered-debt.mjs';
import { OPERATORS } from '../../../../lib/finance/covenants.mjs';
import { memberName, missingReviewer } from '../shared/people.js';
import { taskChangeError } from '../shared/tasks.js';
import { registeredDebt } from '../shared/registered-debt.js';
import { covenantValue } from './covenant-shared.js';
import { taskOwnerId } from '../../../../lib/finance/task-source.mjs';

const REVIEWERS = ['admin', 'finance_manager'];

/** Tarefa do período nas mãos de quem pode revisar: administrador ou gestor financeiro que não registrou os dados. */
export function reviewHandoff(ctx, { period, recordedBy }) {
  const slot = el('div', { class: 'cov-handoff' }, mutedText('Lendo a tarefa do período…'));
  const candidates = (ctx.members ?? []).filter((m) => m.user_id && REVIEWERS.includes(m.role) && m.user_id !== recordedBy);
  const link = () => el('a', { href: ctx.href(`/finance/tasks.html#task-${period.task_id}`), text: 'Abrir a tarefa' });
  function paint(task) {
    const holder = taskOwnerId(task);
    const ready = holder && candidates.some((m) => m.user_id === holder);
    const line = el('p', { role: 'status' }, [textSpan(ready ? `A revisão está com ${memberName(ctx.members, holder)}. ` : holder ? `A tarefa do período está com ${memberName(ctx.members, holder)}, que não pode concluir esta revisão. ` : 'Ninguém foi avisado da revisão. '), link()]);
    if (!ctx.can('create_rfq')) { slot.replaceChildren(line, ready ? '' : mutedText('Quem administra a equipe define quem revisa.')); return; }
    if (!candidates.length) { slot.replaceChildren(line, missingReviewer(ctx, 'Nenhuma outra pessoa da equipe pode revisar. É preciso outro administrador ou gestor financeiro.') ?? mutedText('Não foi possível ler a equipe agora. Atualize a página para escolher quem revisa.')); return; }
    if (ready && candidates.length === 1) { slot.replaceChildren(line); return; }
    const who = el('select', { class: 'input' }, candidates.map((m) => el('option', { value: m.user_id, text: `${m.display_name || 'Membro'} (${ROLE_LABELS[m.role] ?? 'equipe'})`, selected: m.user_id === holder })));
    const error = el('p', { class: 'field-error', role: 'alert', hidden: true });
    const send = button('Pedir a revisão', { type: 'submit' });
    const form = el('form', { class: 'context-assign-row', novalidate: true }, [field({ label: ready ? 'Passar a outra pessoa' : 'Quem revisa', control: who }), send]);
    onSubmit(form, async (event) => {
      event.preventDefault();
      send.disabled = true; error.hidden = true;
      try {
        await ctx.send('tasks', { organization_id: ctx.organization.id, task_id: period.task_id, assignee_id: who.value }, 'PATCH');
        paint({ ...task, assignee_id: who.value });
      } catch (failure) { error.textContent = taskChangeError(failure); error.hidden = false; send.disabled = false; }
    });
    slot.replaceChildren(line, form, error);
  }
  async function read() {
    if (!period.task_id) { slot.replaceChildren(mutedText('Este período não tem tarefa registrada. Avise quem vai revisar.')); return; }
    try {
      const { rows } = await ctx.api(`tasks?${new URLSearchParams({ organization_id: ctx.organization.id, task_id: period.task_id })}`);
      if (rows?.[0]) paint(rows[0]); else slot.replaceChildren(mutedText('A tarefa deste período está fora do seu acesso. Avise quem vai revisar.'));
    } catch { slot.replaceChildren(mutedText('Não foi possível ler a tarefa do período agora.'), button('Tentar de novo', { size: 'sm', onClick: () => { read(); } })); }
  }
  read();
  return slot;
}

const signed = (value, currency) => { const n = Number(value); return `${n < 0 ? 'menos' : 'mais'} ${moneyIn(value.replace('-', ''), currency)}`; };

/** EBITDA e dívida (ou despesa) informados → o índice e quanto cada lado precisa mudar para chegar ao limite. */
export function roomStudy(ctx, { period, facts, onUse = null }) {
  const clause = { ...facts, kind: period.kind, title: period.title, obligation_id: period.obligation_id, legal_entity_id: period.legal_entity_id };
  const other = ebitdaRatio({ metric: facts.metric, title: period.title }).other;
  const Other = other.charAt(0).toLocaleUpperCase('pt-BR') + other.slice(1);
  const lower = other.charAt(0).toLocaleLowerCase('pt-BR') + other.slice(1);
  const currency = facts.currency || 'BRL';
  const input = (name, hint) => el('input', { class: 'input', name, type: 'text', inputmode: 'decimal', autocomplete: 'off', placeholder: hint });
  const ebitda = input('ebitda', 'Ex.: 4.600.000,00');
  const amount = input('other', 'Ex.: 2.550.000,00');
  const error = el('p', { class: 'field-error', role: 'alert', hidden: true });
  const out = el('div', { class: 'cov-room', 'aria-live': 'polite' });
  const go = button('Calcular', { type: 'submit' });
  const form = el('form', { class: 'cov-room-form', novalidate: true, 'data-draft': 'false', 'aria-label': 'Quanto falta para o limite' }, [field({ label: 'EBITDA (R$)', control: ebitda }), field({ label: `${Other} (R$)`, control: amount }), go]);
  let seq = 0;
  // Cláusula de dívida: a carteira já tem os saldos. O valor só vai ao campo quando a pessoa pede, e a origem segue até a medição.
  const limit = debtOfClause(facts, period.title), today = cutoffToday();
  let source = null;
  const known = limit ? registeredDebt(ctx, { entity: period.legal_entity_id ?? null, on: period.period_end < today ? period.period_end : today, limit, onUse: ({ debt, provenance }) => {
    amount.value = Number(debt).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
    source = { debt, provenance };
    error.hidden = true;
    (ebitda.value.trim() ? go : ebitda).focus();
  } }) : null;

  function result(room, typed) {
    const limit = `${OPERATORS[room.operator]} ${covenantValue(room.threshold, facts)}`;
    const exact = Number(room.other.change) === 0;
    const row = (name, side) => el('li', {}, [el('strong', { text: `${name}: ${moneyIn(side.at_limit, currency)}` }), textSpan(exact ? '' : ` (${signed(side.change, currency)}${side.change_pct ? `, ${Math.abs(Number(side.change_pct)).toLocaleString('pt-BR')}%` : ''})`)]);
    const index = covenantValue(room.ratio, facts);
    return [
      el('p', {}, [el('strong', { text: `Índice de ${index}` }), textSpan(room.within ? ` atende a cláusula (${limit}).` : ` não atende a cláusula (${limit}).`),
        room.ratio_conclusive ? null : textSpan(' A diferença é menor do que a precisão mostrada.')].filter(Boolean)),
      exact ? null : el('p', { text: room.within ? 'O índice chega ao limite se mudar só um destes lados:' : 'Para chegar ao limite, basta mudar um destes lados:' }),
      el('ul', { class: 'impact-list', role: 'list' }, [row('EBITDA', room.ebitda), row(`${Other}`, room.other)]),
      !room.within && /d[ií]vida l[ií]quida/i.test(other) ? mutedText('Pagar dívida com o próprio caixa não reduz a dívida líquida.') : null,
      mutedText('Conta sobre os valores que você informou. Nada foi gravado, e a conformidade depende da medição e da revisão.'),
      onUse && room.ratio_conclusive ? button('Usar como medição', { size: 'sm', onClick: () => { onUse({ measured_value: String(Number(room.ratio)), provenance: source?.debt === typed.other ? `EBITDA de ${moneyIn(typed.ebitda, currency)}, informado na simulação do período. ${Other} de ${moneyIn(typed.other, currency)}: ${source.provenance}.`
        : `EBITDA de ${moneyIn(typed.ebitda, currency)} e ${lower} de ${moneyIn(typed.other, currency)}, informados na simulação do período.` }); } }) : null
    ].filter(Boolean);
  }
  onSubmit(form, async (event) => {
    event.preventDefault();
    const values = { ebitda: moneyInput(ebitda.value), other: moneyInput(amount.value) };
    const bad = Object.entries(values).filter(([, v]) => !Number.isFinite(v) || v <= 0 || v >= 1e13).map(([key]) => (key === 'ebitda' ? 'EBITDA' : lower));
    error.hidden = !bad.length;
    if (bad.length) { error.textContent = `Informe um valor em reais, maior que zero: ${bad.join(' e ')}.`; (bad[0] === 'EBITDA' ? ebitda : amount).focus(); return; }
    const typed = { ebitda: values.ebitda.toFixed(2), other: values.other.toFixed(2) };
    const mine = ++seq;
    go.disabled = true;
    try {
      const { room } = await ctx.send('covenants/room', { organization_id: ctx.organization.id, period_id: period.id, ...typed });
      if (mine === seq) out.replaceChildren(...result(room, typed));
    } catch (failure) { if (mine === seq) { out.replaceChildren(); error.textContent = failure.message || 'Não foi possível calcular agora.'; error.hidden = false; } }
    finally { go.disabled = false; }
  });
  // O que já foi digitado aqui vai junto, sem passar pelo endereço.
  const next = canSimulateClause(clause) ? linkButton('Testar em um cenário', ctx.href(clauseScenarioHref(clause)), { size: 'sm', variant: 'ghost', iconName: 'arrowRight' }) : null;
  next?.addEventListener('click', () => carryClause(period.obligation_id, { ebitda_brl: ebitda.value.trim(), denominator_brl: amount.value.trim() }));
  return [mutedText('Informe os dois valores do índice, do mesmo período da cláusula.'), form, error, ...(known ? [known] : []), out, ...(next ? [el('div', { class: 'form-actions' }, [next])] : [])];
}
