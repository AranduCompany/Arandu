// Nome e cargo de membros da organização.
// Extraído de views/shared.js (v7.0): dependências específicas, sem barrel.

import { el, ROLE_LABELS } from '../../core.js';
import { linkButton } from '../../ui.js';
import { INVITE_ACTION_HREF, otherReviewers } from '../../../../lib/finance/team-invite.mjs';

export function memberName(members, id) {
  const member = (members || []).find((row) => row.user_id === id);
  if (member?.display_name) return member.display_name;
  if (member) return ROLE_LABELS[member.role] || 'Membro';
  return 'Membro';
}

export function memberTitle(members, id) {
  const member = (members || []).find((row) => row.user_id === id);
  return member?.title || ROLE_LABELS[member?.role] || '';
}

/** Falta uma pessoa para o próximo passo: quem administra a equipe convida daqui; as outras sabem a quem pedir. */
export function askForColleague(ctx, text) {
  const admin = ctx.viewer?.role === 'admin';
  return el('div', { class: 'stack-xs', 'data-testid': 'missing-colleague' }, [el('p', { class: 'muted small', text: admin ? text : `${text} Peça a quem administra a equipe.` }),
    admin ? el('div', {}, linkButton('Convidar pessoa', ctx.href(INVITE_ACTION_HREF), { size: 'sm' })) : null].filter(Boolean));
}
/** O mesmo, só quando ninguém mais pode revisar ou decidir. Equipe não lida não é equipe vazia. */
export const missingReviewer = (ctx, text) => (otherReviewers(ctx.members, ctx.viewer?.id)?.length === 0 ? askForColleague(ctx, text) : null);
