// Convite de pessoas para a equipe da empresa: o que cada papel pode, o que falta no pedido e o que dizer quando o aceite não
// se confirma. A autoridade é do banco: `fin_invite_member` (só administração) e `fin_accept_member_invitation`, que exige a
// conta do e-mail convidado, com e-mail confirmado, uma única vez e dentro do prazo.

/** O que cada papel permite, em linguagem de tarefa. Espelha UI_PERMISSION_ROLES; o servidor continua a autoridade. */
export const ROLE_SCOPE = Object.freeze({
  admin: { can: ['Administrar equipe, papéis e a regra de aprovação', 'Registrar dívidas e cláusulas, conferir pagamentos, revisar medições e decidir missões', 'Criar solicitações, convidar instituições e registrar decisões e contratos', 'Aprovar quando for aprovador designado', 'Atribuir, concluir e reabrir tarefas'], cannot: [] },
  finance_manager: { can: ['Registrar dívidas e cláusulas, conferir pagamentos, revisar medições e decidir missões', 'Criar solicitações, convidar instituições e registrar decisões e contratos', 'Aprovar quando for aprovador designado', 'Atribuir, concluir e reabrir tarefas', 'Atualizar o perfil financeiro'], cannot: ['Equipe, papéis e regra geral de aprovação (administração)'] },
  analyst: { can: ['Registrar dívidas, saldos e pagamentos, calcular cenários e propor missões', 'Comparar propostas e preparar a análise', 'Atualizar o perfil financeiro e anexar documentos', 'Concluir e reabrir tarefas', 'Aprovar quando for aprovador designado'], cannot: ['Registrar cláusulas, conferir pagamentos, revisar medições e decidir missões (gestão financeira)', 'Criar solicitações e registrar decisões ou contratos (gestão financeira)', 'Atribuir responsáveis de tarefas (gestão financeira)', 'Equipe, papéis e regra de aprovação (administração)'] },
  viewer: { can: ['Ler a dívida, os covenants, os cenários guardados e o relatório executivo', 'Acompanhar solicitações, propostas, contratos e tarefas', 'Aprovar ou pedir alterações quando for aprovador designado', 'Ler os comentários da equipe'], cannot: ['Comentar e mencionar (análise e gestão)', 'Criar solicitações e registrar decisões ou contratos (gestão financeira)', 'Concluir, criar ou atribuir tarefas (análise e gestão)', 'Alterar dados da empresa e o perfil financeiro'] }
});

/** Do que menos pode ao que mais pode. O papel de instituição não entra na equipe da empresa. */
export const INVITE_ROLES = Object.freeze(['viewer', 'analyst', 'finance_manager', 'admin']);
export const INVITE_DAYS = 7;
const REVIEWERS = ['admin', 'finance_manager'];
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export const INVITE_TOKEN = /^[0-9a-f]{64}$/;

/** O que falta para enviar o pedido, no campo certo. */
export function inviteProblem({ email = '', role = '' } = {}) {
  const address = email.trim();
  if (!address) return { key: 'email', text: 'Informe o e-mail da pessoa.' };
  if (address.length > 254 || !EMAIL.test(address)) return { key: 'email', text: 'Confira o e-mail: falta uma parte do endereço.' };
  if (!INVITE_ROLES.includes(role)) return { key: 'role', text: 'Escolha o que a pessoa poderá fazer.' };
  return null;
}

/** O segredo fica depois de `#`, parte do endereço que o navegador não envia a nenhum servidor. */
export const inviteLink = (origin, token) => `${origin}/finance/invite.html#token=${token}`;
export const INVITE_ACTION_HREF = '/finance/settings.html?acao=convidar-pessoa#equipe';

/** Quem, além desta pessoa, pode revisar, conferir ou aprovar. Lista não lida não é "ninguém". */
export function otherReviewers(members, viewerId) {
  return Array.isArray(members) && members.length ? members.filter((row) => row.user_id && REVIEWERS.includes(row.role) && row.user_id !== viewerId) : null;
}

// Sem rede antes do envio (status 0 sem código) nada chegou ao servidor; queda, demora ou 5xx depois do envio são incertos.
export const unconfirmed = (error) => !(error.status === 0 && !error.code) && (!error.status || error.status >= 500 || ['network_error', 'timeout'].includes(error.code));

/** Aceite que não deu certo, sem afirmar o que não se sabe. `retried`: uma tentativa anterior ficou sem resposta. */
export function joinFailure(error, { retried = false } = {}) {
  if (unconfirmed(error)) return 'A resposta não chegou. Abra o portal: se a empresa aparecer, você já entrou na equipe.';
  if (error.status === 401) return 'Sua sessão terminou. Entre de novo para aceitar o convite.';
  if (error.code === 'invite_invalid') return retried ? 'O convite não pôde ser usado agora. Como a tentativa anterior ficou sem resposta, você pode já ter entrado: abra o portal e confira.'
    : `Este convite não vale para esta conta. Confira se você entrou com o e-mail que recebeu o convite e se esse e-mail foi confirmado. O convite também pode ter passado dos ${INVITE_DAYS} dias ou já ter sido usado: nesse caso, peça outro a quem convidou.`;
  return error.message;
}
