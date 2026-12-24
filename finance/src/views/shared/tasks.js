// Papéis que editam tarefas/comentários e mensagens de erro de tarefa.
// Extraído de views/shared.js (v7.0): dependências específicas, sem barrel.
import { el, ROLE_LABELS } from '../../core.js';
import { memberName } from './people.js';


export const TASK_EDITORS = ['admin', 'finance_manager', 'analyst'];
/** Papéis da empresa que comentam (fin_post_comment); leitor só lê. */

export const COMMENT_ROLES = ['admin', 'finance_manager', 'analyst'];
// Recusa ao alterar uma tarefa, em linguagem de gente; nada de código ou mensagem crua.

export function taskChangeError(error) {
  if (!error.status) return 'Sem conexão com o servidor. Nada foi confirmado.';
  if (error.status === 403) return 'Seu acesso não permite alterar esta tarefa. Nada mudou.';
  if (error.status === 404) return 'Esta tarefa não está mais disponível para você. Nada mudou.';
  if (error.status === 409) return 'A tarefa mudou enquanto você a alterava. Confira o estado salvo antes de tentar de novo.';
  return 'Não foi possível salvar a alteração agora. Nada foi confirmado.';
}

/** Responsável em texto: quem assumiu ou, sem ninguém, quem responde pelo registro de origem. */
export function taskOwnerText(ctx, task) {
  if (task.assignee_id) return task.assignee_name || 'Responsável indisponível';
  return task.record_owner_id ? recordOwnerName(ctx, task.record_owner_id) : 'Sem responsável';
}
const recordOwnerName = (ctx, id) => ((ctx.members || []).some((member) => member.user_id === id) ? memberName(ctx.members, id) : 'Responsável indisponível');

function assigneeCandidates(ctx) {
  return (ctx.members || []).filter((member) => member.user_id && ['admin', 'finance_manager', 'analyst'].includes(member.role))
    .map((member) => [member.user_id, `${member.display_name || ROLE_LABELS[member.role] || 'Membro'}${member.user_id === ctx.viewer?.id ? ' (você)' : ''}`]);
}
/**
 * Quem pode responder por uma tarefa: editores ativos da empresa, com "Sem responsável" como escolha explícita.
 * `recordOwner`: ninguém assumiu, e a tarefa segue com quem responde pelo registro de origem.
 */
export function assigneeSelect(ctx, current, label, recordOwner = null) {
  const select = el('select', { class: 'input task-assignee', ...(label ? { 'aria-label': label } : {}) });
  select.add(new Option(recordOwner ? `${recordOwnerName(ctx, recordOwner)} (pelo registro)` : 'Sem responsável', ''));
  for (const [value, text] of assigneeCandidates(ctx)) select.add(new Option(text, value));
  // Responsável que não está mais entre os membros carregados: fica visível como tal, sem inventar nome.
  if (current && ![...select.options].some((option) => option.value === current)) select.add(new Option('Responsável indisponível', current));
  select.value = current || '';
  return select;
}
// Resultado desconhecido: rede, prazo ou erro do servidor. Recusa explícita (4xx) é definitiva.
export const unknownOutcome = (error) => !error.status || error.status >= 500 || error.code === 'task_creation_unknown';
