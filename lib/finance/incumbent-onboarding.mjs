// Onboarding da instituição a partir de um contrato existente: na renegociação
// iniciada pelo contrato, a instituição que já presta o serviço entra no portal
// pelo convite da própria solicitação. Fatos do convite registrado; nenhum
// "recomendado" — convidar outras instituições continua decisão da empresa.
const OPEN_RFQ = ['draft', 'open', 'collecting'];

/**
 * Convite como ele vale agora. Nada troca o status quando o prazo passa: o banco só recusa quem tenta aceitar.
 * Lido como `invited`, o convite vencido ficaria para sempre como "aguardando" uma instituição que já não pode responder.
 */
export const effectiveInvite = (row, now = Date.now()) => (row?.status === 'invited' && row.expires_at && Date.parse(row.expires_at) <= now ? { ...row, status: 'expired' } : row);
/** O convite aberto vale para o contato de quando foi criado. Se o cadastro mudou, pedir o link de novo passa o convite ao contato atual. */
export function inviteContactChanged(row, contactEmail) {
  const contact = String(contactEmail ?? '').trim().toLowerCase();
  return Boolean(contact) && row?.status === 'invited' && (row.recipient_mode !== 'exact_email' || row.recipient_email !== contact);
}
/** Convite para a tela da empresa: o que ele vale agora e se o contato mudou. O e-mail do destinatário não sai do servidor. */
export function buyerInvite({ recipient_email, ...row }, provider) {
  const current = effectiveInvite(row);
  return { ...current, contact_changed: inviteContactChanged({ ...current, recipient_email }, provider?.contact_email), provider_name: provider?.name || 'Instituição' };
}
/** O servidor não refaz convite recusado, vencido ou revogado na mesma solicitação (fin_send_provider_invite). */
export const CLOSED_INVITE_NOTE = 'Quem recusou ou deixou o convite vencer não pode ser convidado de novo nesta solicitação.';

/**
 * Estado do convite da instituição do contrato de origem.
 * kind: none | invited | accepted | closed | unavailable
 * canInvite: a empresa pode convidar agora (permissão, fase e nenhum convite anterior nesta solicitação).
 */
export function incumbentInvite(rfq, providerId, { canManage = false } = {}) {
  if (!providerId) return { kind: 'unavailable', canInvite: false, reason: 'Contrato de origem sem instituição registrada.' };
  const mine = (rfq?.invites || []).filter((row) => row.provider_id === providerId);
  const live = mine.find((row) => row.status === 'accepted') || mine.find((row) => row.status === 'invited');
  const proposal = (rfq?.proposals || []).some((row) => row.provider_id === providerId && row.current_version > 0 && row.status !== 'withdrawn');
  const phaseOpen = OPEN_RFQ.includes(rfq?.status);
  if (live?.status === 'accepted') return { kind: 'accepted', canInvite: false, proposal, acceptedAt: live.accepted_at || null };
  if (live) return { kind: 'invited', canInvite: false, proposal, expiresAt: live.expires_at || null };
  if (mine.length) return { kind: 'closed', canInvite: false, proposal, reason: 'Uma proposta recebida por outro canal pode ser registrada na aba Propostas.' };
  return { kind: 'none', canInvite: canManage && phaseOpen, proposal, reason: phaseOpen ? null : 'A solicitação não está mais recebendo convites nesta fase.' };
}

export const INCUMBENT_TEXT = Object.freeze({
  none: 'A instituição do contrato ainda não foi convidada para esta renegociação. Pelo convite ela entra no portal e responde com autoria própria.',
  invited: 'Convite enviado; aguardando a instituição aceitar no portal.',
  accepted: 'A instituição aceitou o convite e responde por conta própria no portal.',
  closed: 'O convite foi recusado, venceu ou foi revogado, e a instituição não pode ser convidada de novo nesta solicitação.',
  unavailable: 'Contrato de origem sem instituição registrada.'
});
