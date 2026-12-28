// Encerrar um contrato. A transição já existia na API e no banco; aqui ela ganha tela, com o que continua aberto à vista:
// operação ainda ativa e tarefas que seguiriam cobrando a renovação. Quem encerra decide; nada é encerrado por prazo.
import { el, formatDate, textSpan, todayIso } from '../../core.js';
import { resolvesElsewhere, taskSource } from '../../../../lib/finance/task-source.mjs';
import { button, drawer, mutedText, onSubmit, toast } from '../../ui.js';

const LIVE = ['active', 'renewing'];
export const canCloseContract = (ctx, contract) => ctx.can('create_rfq') && LIVE.includes(contract?.status);

export async function closeContract(ctx, contract, { onClosed = () => ctx.reload() } = {}) {
  const ended = Boolean(contract.ends_on) && contract.ends_on < todayIso();
  const [tasks, operations] = await Promise.all([
    ctx.api(`tasks?organization_id=${ctx.orgId}&contract_id=${encodeURIComponent(contract.id)}&limit=25&status=open`).then((page) => page.rows ?? []),
    ctx.api(`contract-operations?contract_id=${encodeURIComponent(contract.id)}`).then((data) => (data.operations ?? []).filter((row) => row.status === 'active'))
  ]);
  // Marco, medição e revisão não se concluem por aqui: o registro de cada um diz como terminou.
  const elsewhere = tasks.map((task) => ({ task, source: taskSource(task, ctx.viewer?.role, null, ctx.viewer?.id) })).filter(({ task }) => resolvesElsewhere(task));
  const picks = tasks.filter((task) => !resolvesElsewhere(task)).map((task) => ({ task, control: el('input', { type: 'checkbox', checked: true }) }));
  const problem = el('p', { class: 'callout callout-error compact', role: 'alert', hidden: true });
  const form = el('form', { class: 'stack', id: 'close-contract-form' }, [
    el('p', { text: ended ? `A vigência terminou em ${formatDate(contract.ends_on)}.` : contract.ends_on ? `A vigência registrada vai até ${formatDate(contract.ends_on)}. O contrato fica como encerrado antes do fim.` : 'O contrato não tem fim registrado e fica como encerrado antes do fim.' }),
    mutedText('Ele sai dos vigentes e deixa de pedir renovação. Termos, documentos, aditivos e operações continuam no histórico. Um contrato encerrado não volta a vigente.'),
    operations.length ? el('p', { class: 'callout callout-warning compact', role: 'note', text: `Ainda há operação ativa neste contrato: ${operations.map((row) => row.name).join(', ')}. Encerrar o contrato não encerra a dívida na carteira.` }) : null,
    picks.length ? el('fieldset', { class: 'stack' }, [el('legend', { class: 'field-label', text: 'Concluir também as tarefas abertas dele' }),
      ...picks.map(({ task, control }) => el('label', { class: 'check-row' }, [control, textSpan(`${task.title}${task.due_on ? ` · prazo ${formatDate(task.due_on)}` : ''}`)]))]) : null,
    elsewhere.length ? el('div', { class: 'stack' }, [mutedText(elsewhere.length === 1 ? 'Uma tarefa se resolve no próprio registro e continua aberta até lá:' : 'Estas tarefas se resolvem no próprio registro e continuam abertas até lá:'),
      el('ul', { class: 'plain-list' }, elsewhere.map(({ task, source }) => el('li', {}, [textSpan(`${task.title} · `), el('a', { href: ctx.href(source.href), text: source.label, 'aria-label': `${source.label}: ${task.title}` })])))]) : null,
    problem
  ].filter(Boolean));
  const save = button('Encerrar contrato', { variant: 'primary', type: 'submit', attrs: { form: 'close-contract-form' } });
  const dialog = drawer({ title: 'Encerrar contrato', subtitle: contract.title || contract.provider_name || 'Contrato', body: form,
    footer: [button('Cancelar', { variant: 'ghost', onClick: () => dialog.dismiss() }), save] });
  onSubmit(form, async (event) => {
    event.preventDefault();
    problem.hidden = true;
    try {
      await ctx.send('transition', { kind: 'contract', id: contract.id, from: contract.status, status: ended ? 'expired' : 'terminated' });
    } catch (error) {
      problem.textContent = !error.status || error.status >= 500 ? 'A mudança não foi confirmada. Feche, confira a situação do contrato e só então tente de novo.' : error.message;
      problem.hidden = false;
      return;
    }
    // O contrato já está encerrado; tarefa que não concluir continua aberta em Tarefas, e a pessoa fica sabendo.
    const done = await Promise.allSettled(picks.filter(({ control }) => control.checked)
      .map(({ task }) => ctx.send('tasks', { organization_id: ctx.organization.id, task_id: task.id, status: 'done' }, 'PATCH')));
    const left = done.filter((result) => result.status === 'rejected').length;
    dialog.close();
    toast(left ? `Contrato encerrado. ${left === 1 ? '1 tarefa não foi concluída e continua' : `${left} tarefas não foram concluídas e continuam`} em Tarefas.` : 'Contrato encerrado.', left ? 'error' : 'success');
    onClosed();
  });
  return dialog;
}
