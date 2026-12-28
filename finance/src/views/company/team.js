// Equipe da empresa: convidar uma pessoa (administração) e aceitar o convite. O Arandu não envia o e-mail: quem convida
// recebe um link de uso único, mostrado uma vez, e o entrega. O banco só aceita a conta do e-mail convidado.
import { el, plural, ROLE_LABELS, textSpan, textStrong } from '../../core.js';
import { button, drawer, field, linkButton, loading, mutedText, onSubmit, toast } from '../../ui.js';
import { INVITE_DAYS, INVITE_ROLES, INVITE_TOKEN, inviteLink, inviteProblem, joinFailure, ROLE_SCOPE, unconfirmed } from '../../../../lib/finance/team-invite.mjs';

const list = (title, items) => (items.length ? el('div', {}, [el('p', { class: 'field-label', text: title }), el('ul', { class: 'access-list' }, items.map((text) => el('li', { text })))]) : null);
const lists = (role) => [list('Pode', ROLE_SCOPE[role]?.can ?? []), list('Não pode', ROLE_SCOPE[role]?.cannot ?? [])].filter(Boolean);

/** Convite: e-mail e papel, com o que o papel permite à vista antes de criar o link. */
export function openMemberInvite(ctx) {
  const email = el('input', { name: 'email', type: 'email', autocomplete: 'off', maxlength: 254, required: true });
  const role = el('select', { name: 'role', required: true }, [el('option', { value: '', text: 'Escolha' }), ...INVITE_ROLES.map((value) => el('option', { value, text: ROLE_LABELS[value] }))]);
  const scope = el('div', { class: 'stack-xs', 'data-testid': 'invite-scope', 'aria-live': 'polite', hidden: true });
  const error = el('p', { class: 'field-error', role: 'alert', hidden: true });
  role.addEventListener('change', () => {
    role.closest('.field')?.setError('');
    scope.hidden = !role.value;
    scope.replaceChildren(...(role.value ? [...lists(role.value), mutedText(role.value === 'admin' ? 'A administração sempre vê todas as empresas do grupo.'
      : 'Ao entrar, a pessoa vê todas as empresas do grupo. Para limitar a algumas, use “Escopo de acesso por entidade” depois que ela entrar.')] : []));
  });
  email.addEventListener('input', () => email.closest('.field')?.setError(''));
  const form = el('form', { class: 'stack', id: 'member-invite-form', novalidate: true }, [
    field({ label: 'E-mail da pessoa', control: email, required: true, hint: 'O convite só vale para a conta deste e-mail.' }),
    field({ label: 'Papel na equipe', control: role, required: true }), scope,
    el('p', { class: 'callout callout-info compact', text: 'Confira o e-mail e o papel. Convite criado não se cancela por aqui, e trocar o papel ou retirar alguém depois ainda precisa do time do Arandu.' }),
    error, el('div', { class: 'form-actions' }, button('Criar convite', { variant: 'primary', type: 'submit' }))]);
  const panel = drawer({ title: 'Convidar pessoa', subtitle: `Para a equipe de ${(ctx.organization?.legal_name ?? 'sua empresa').replace(/\.$/, '')}.`, body: form });
  onSubmit(form, async (event) => {
    event.preventDefault();
    error.hidden = true;
    const wanted = { email: email.value.trim(), role: role.value }, problem = inviteProblem(wanted);
    if (problem) { const control = problem.key === 'email' ? email : role; control.closest('.field')?.setError(problem.text); control.focus(); return; }
    try {
      const { invitationToken: token } = await ctx.send('members/invite', { organization_id: ctx.organization.id, ...wanted });
      if (!INVITE_TOKEN.test(token ?? '')) throw Object.assign(new Error('sem link'), { status: 502 });
      form.replaceWith(delivered(inviteLink(location.origin, token), wanted));
      panel.querySelector('[data-testid=invite-link] input')?.focus();
    } catch (failure) {
      error.textContent = failure.status === 403 ? 'Só quem administra a equipe pode convidar.'
        : unconfirmed(failure) ? 'O link não chegou até aqui. Crie outro: se o anterior foi registrado, ele só vale para este e-mail e vence sozinho.' : failure.message;
      error.hidden = false;
    }
  });
  email.focus();
}

function delivered(link, { email, role }) {
  const value = el('input', { class: 'input mono', readonly: true, value: link });
  value.addEventListener('focus', () => value.select());
  return el('div', { class: 'stack', 'data-testid': 'invite-link' }, [
    el('p', { role: 'status' }, [textStrong('Convite criado. '), textSpan(`Envie este link a ${email}. O Arandu não manda o e-mail.`)]),
    field({ label: 'Link do convite', control: value, hint: 'Aparece só agora. Se perder, crie outro convite.' }),
    el('div', { class: 'actions' }, button('Copiar link', { variant: 'primary', onClick: async () => {
      try { await navigator.clipboard.writeText(link); toast('Link copiado.'); } catch { value.focus(); toast('Copie o link selecionado.', 'info'); }
    } })),
    el('ul', { class: 'impact-list' }, [`Vale por ${INVITE_DAYS} dias e uma única vez.`, `Só a conta de ${email} consegue aceitar, com o e-mail confirmado.`,
      `A pessoa entra como ${ROLE_LABELS[role]} e passa a aparecer em Equipe e papéis.`].map((text) => el('li', { text })))]);
}

// Convite aberto antes de entrar na conta: só nesta aba, nunca no endereço do login. Está na lista de saída de `shell.js`.
const PENDING = 'arandu-convite-equipe';
const pending = {
  read() { try { const value = sessionStorage.getItem(PENDING) || ''; return INVITE_TOKEN.test(value) ? value : ''; } catch { return ''; } },
  keep(value) { try { sessionStorage.setItem(PENDING, value); } catch { /* sem armazenamento: a pessoa abre o link de novo */ } },
  clear() { try { sessionStorage.removeItem(PENDING); } catch { /* nada a limpar */ } }
};
const HERE = encodeURIComponent('/finance/invite.html');
const enter = (label, options) => linkButton(label, `/login.html?next=${HERE}`, options);

/** Página do convite. O nome da empresa só é lido depois do aceite: antes dele, esta conta não tem acesso a nada dela. */
export async function teamInvite(ctx) {
  ctx.header({ title: 'Entrar na equipe', subtitle: 'Convite para acompanhar a empresa no Arandu.' });
  const hash = new URLSearchParams(String(location.hash || '').replace(/^#/, ''));
  const opened = (hash.get('token') || '').trim();
  if (location.hash) try { history.replaceState(null, '', location.pathname); } catch { /* segue com o convite em memória */ }
  const token = opened || pending.read();
  const box = el('div', { class: 'stack', id: 'team-invite' });
  const page = el('section', { class: 'card' }, el('div', { class: 'card-body' }, box));
  if (!INVITE_TOKEN.test(token)) {
    box.append(el('p', { class: 'callout callout-warning', text: opened ? 'Este link está incompleto. Copie o endereço inteiro que você recebeu e abra de novo.' : 'Abra o link que você recebeu de quem administra a equipe.' }));
    return page;
  }
  pending.keep(token);
  if (ctx.signedOut) {
    box.append(el('p', { text: 'Entre com o e-mail que recebeu o convite. Depois disso, esta página volta para você aceitar.' }),
      el('div', { class: 'actions' }, [enter('Entrar na conta', { variant: 'primary' }), linkButton('Criar conta', `/cadastro.html?next=${HERE}`)]),
      mutedText('Se criar a conta agora, confirme o e-mail e abra o link do convite de novo.'));
    return page;
  }
  const who = el('p', {}, textSpan('Você aceita com a conta em que entrou.'));
  fetch('/api/auth/session', { credentials: 'same-origin' }).then((response) => response.json()).then((session) => {
    if (session?.user?.email) who.replaceChildren(textSpan('Você entrou como '), textStrong(session.user.email), textSpan('. O convite só vale para o e-mail que o recebeu.'));
  }).catch(() => { /* o aceite confere a conta de qualquer forma */ });
  const error = el('p', { class: 'field-error', role: 'alert', hidden: true });
  let retried = false;
  const accept = button('Entrar na equipe', { variant: 'primary', onClick: async () => {
    accept.disabled = true; error.hidden = true;
    try {
      const { organizationId } = await ctx.send('members/accept', { token });
      pending.clear();
      try { sessionStorage.setItem('arandu-finance-org', organizationId); } catch { /* sem memória: o portal abre a primeira empresa */ }
      box.replaceChildren(loading());
      box.replaceChildren(...await joined(ctx, organizationId));
      box.querySelector('h2')?.focus();
    } catch (failure) {
      error.textContent = joinFailure(failure, { retried }); error.hidden = false;
      retried ||= unconfirmed(failure);
      accept.disabled = false;
      after.hidden = false;
      if (failure.code === 'invite_invalid' && !retried) pending.clear();
    }
  } });
  const after = el('div', { class: 'actions', hidden: true }, [linkButton('Abrir o portal', ctx.href('/finance/economic-center.html')), enter('Entrar com outra conta', { variant: 'ghost' })]);
  box.append(who, el('p', { text: 'Ao aceitar, você passa a ver os dados da empresa conforme o papel que lhe deram. O nome dela aparece aqui depois do aceite.' }),
    el('div', { class: 'actions' }, [accept]), error, after);
  return page;
}

/** O que o servidor diz depois do aceite: a empresa, o papel e o que ele permite. Leitura que falha não desfaz o aceite. */
async function joined(ctx, id) {
  const [companies, members] = await Promise.all([ctx.api('organizations').catch(() => null), ctx.api(`members?organization_id=${encodeURIComponent(id)}`).catch(() => null)]);
  const company = companies?.rows?.find((row) => row.id === id), me = members?.rows?.find((row) => row.user_id === members.viewer_id);
  const others = members?.rows ? members.rows.length - 1 : 0;
  return [el('h2', { class: 'section-title', tabindex: '-1', text: company ? `Você entrou na equipe de ${company.legal_name}` : 'Você entrou na equipe' }),
    ...(me ? [el('p', {}, [textSpan('Seu papel: '), textStrong(ROLE_LABELS[me.role] ?? 'membro'), textSpan(others > 0 ? `. Há mais ${plural(others, 'pessoa', 'pessoas')} na equipe.` : '.')]), ...lists(me.role)] : []),
    el('div', { class: 'actions' }, [linkButton('Abrir a Central econômica', ctx.href('/finance/economic-center.html'), { variant: 'primary' }), linkButton('Conferir meu nome e cargo', ctx.href('/finance/settings.html#voce'))])];
}
