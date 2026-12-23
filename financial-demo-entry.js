// Entrada da Demo canônica (ARANDU_ENV=demo): o visitante escolhe uma persona
// e entra no PRODUTO REAL, autenticado pelo servidor (POST /api/auth/demo-login),
// num espaço de trabalho só dele. Nada aqui autentica, guarda senha ou decide
// papel: o servidor só oferece personas quando o ambiente é de demonstração e
// o papel vem do workspace gravado pelo seed (docs/demo/VISITOR_ISOLATION.md).
//
// Este arquivo só descreve, em linguagem de gente, o que cada persona encontra
// no dataset canônico (scripts/demo/seed.mjs). Persona que o servidor oferecer
// e que não estiver aqui aparece com nome e cargo, sem promessa de jornada.

const BUYER = 'buyer';
const PROVIDER = 'provider';

/** Chave da persona (lib/finance/demo-personas.mjs) → lado, papel e o que ela faz no dataset. */
export const PERSONA_GUIDE = {
  juliana: { side: BUYER, org: 'Vitta Foods', role: 'Gerente de tesouraria', journey: 'Entende o que uma alta do CDI faz com a dívida: exposição, cenários com premissas declaradas, evidências e a missão que pede decisão.' },
  helena: { side: BUYER, org: 'Vitta Foods', role: 'CFO · aprovadora', journey: 'Vê na Central o que mudou e o que pede decisão do grupo, decide missões e acompanha os resultados verificados.' },
  rafael: { side: BUYER, org: 'Vitta Foods', role: 'Análise financeira', journey: 'Investiga os compromissos dos próximos 12 meses e a divergência de pagamento da unidade logística. Propõe missões, mas não as aprova.' },
  carlos: { side: BUYER, org: 'Vitta Foods', role: 'Controller · leitura', journey: 'Acompanha investigações, cenários e missões sem alterar nada: veja o que fica indisponível para quem só lê.' },
  meridian: { side: PROVIDER, org: 'Meridian Financial', role: 'Instituição convidada', journey: 'Jornada complementar: responde pelo portal a uma concorrência de capital de giro aberta pela Vitta.' },
  atlas: { side: PROVIDER, org: 'Atlas Bank', role: 'Credora da Vitta', journey: 'Jornada complementar: acompanha a proposta enviada em duas versões para a nova linha de crédito.' },
  lumina: { side: PROVIDER, org: 'Lumina Pay', role: 'Instituição contratada', journey: 'Jornada complementar: vê o histórico da proposta que virou o contrato de adquirência vigente.' },
  orbe: { side: PROVIDER, org: 'Orbe Capital', role: 'Instituição convidada', journey: 'Vê só os convites e as propostas da própria instituição.' },
  nexo: { side: PROVIDER, org: 'Nexo Payments', role: 'Instituição convidada', journey: 'Vê só os convites e as propostas da própria instituição.' }
};

const DESTINATION = { [BUYER]: '/finance/economic-center.html', [PROVIDER]: '/provider/index.html' };

/**
 * Roteiro guiado: as três jornadas econômicas da Demo (docs/ARANDU_PRODUCT_CONVERGENCE.md §5)
 * e a complementar de renegociação. Cada passo entra como a persona certa e abre a tela
 * certa. Só descreve o que o dataset canônico garante (scripts/demo/seed.mjs e dataset.mjs):
 * investigações salvas "Compromissos dos próximos 12 meses" e "Custos financeiros da unidade
 * logística" (com a divergência intencional de principal), crédito com a Atlas em janela de
 * renovação e concorrência em coleta para a Meridian. Missões de CDI dependem de uma leitura
 * oficial do CDI no seed; o texto diz isso em vez de prometê-las. Passo cuja persona o servidor
 * não oferece some.
 */
export const GUIDED_TOUR = Object.freeze([
  { persona: 'juliana', title: 'O que mudou e o que pede decisão', destination: '/finance/economic-center.html',
    text: 'Comece pela Central econômica: eventos do CDI, decisões pendentes e o que já foi feito na dívida da Vitta Foods.' },
  { persona: 'juliana', title: 'Onde a dívida está exposta ao CDI', destination: '/finance/twin.html#cdi',
    text: 'Na Visão do Twin, veja por entidade quais operações indexadas ao CDI o Arandu consegue calcular, o que falta para calcular as demais e de qual contrato vem cada número.' },
  { persona: 'juliana', title: 'O que acontece com a dívida se o CDI subir', destination: '/finance/economic-impact.html',
    text: 'Em Cenários, calcule o efeito de um choque no CDI sobre o serviço da dívida, com premissas declaradas, data de coleta e cobertura. É estimativa, não valor contratual.' },
  { persona: 'rafael', title: 'Compromissos dos próximos 12 meses', destination: '/finance/investigations.html',
    text: 'Abra a investigação salva da Vitta Foods: principal a vencer, serviço projetado nos limites da cobertura e o que falta para concluir.' },
  { persona: 'rafael', title: 'Por que existe uma divergência de pagamento', destination: '/finance/investigations.html',
    text: 'Escolha a entidade Vitta Logística e abra "Custos financeiros da unidade logística": pagamentos lançados comparados ao cronograma, com metodologia e registros de origem.' },
  { persona: 'helena', title: 'Decisão humana sobre a missão', destination: '/finance/missions.html',
    text: 'Em Missões, veja as propostas aguardando decisão e as concluídas com resultado verificado. Quem propõe não aprova; se o CDI não foi lido nesta Demo, não há missão de CDI.' },
  { persona: 'juliana', title: 'Complementar: renegociar, se for preciso', destination: '/finance/contracts.html?excecao=window',
    text: 'Quando a análise pede novas condições, o contrato em janela de renovação pode virar uma solicitação às instituições. Nada é enviado sem autorização.' },
  { persona: 'meridian', title: 'Portal da instituição', destination: '/provider/index.html',
    text: 'Como instituição convidada: prepare o rascunho e envie a proposta à concorrência de capital de giro, com autoria própria.' },
  { persona: 'carlos', title: 'Quem só lê', destination: '/finance/economic-center.html',
    text: 'A mesma informação para quem acompanha: veja o que fica indisponível para leitura.' }
]);

const node = (tag, attrs = {}, children = []) => {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined) continue;
    if (key === 'text') element.textContent = value;
    else element.setAttribute(key, value);
  }
  for (const child of [].concat(children)) if (child) element.append(child);
  return element;
};

/** Mensagem para cada recusa do servidor; nunca diz que entrou sem a resposta confirmar. */
function failureText(status, result, retryAfter) {
  if (status === 429) {
    const minutes = retryAfter > 0 ? Math.ceil(retryAfter / 60) : null;
    return `Muitas entradas em pouco tempo a partir desta rede. ${minutes ? `Tente de novo em ${minutes} ${minutes === 1 ? 'minuto' : 'minutos'}.` : 'Aguarde alguns minutos e tente de novo.'}`;
  }
  if (result?.code === 'demo_capacity') return result.error;
  if (status === 404) return 'A demonstração não está disponível neste endereço.';
  return result?.error || 'A demonstração não respondeu. Tente de novo em instantes.';
}

/**
 * Lista de personas recusada por limite (429): a entrada não some em silêncio.
 * Diz o motivo e quanto esperar; nada é tentado automaticamente.
 */
export function demoEntryWaiting(retryAfter) {
  return node('section', { class: 'demo-entry demo-entry-waiting', id: 'demonstracao', 'aria-labelledby': 'demo-entry-title' }, [
    node('p', { class: 'eyebrow', text: 'DEMONSTRAÇÃO' }),
    node('h2', { id: 'demo-entry-title', text: 'Conheça o Arandu por dentro' }),
    node('p', { class: 'demo-entry-status', role: 'status', 'data-tone': 'error', text: `${failureText(429, null, retryAfter)} Quem já está num workspace pode seguir usando "Trocar persona" no topo.` })
  ]);
}

/**
 * Monta a escolha de persona. `personas` vem do servidor ({key, name, title});
 * `enter(key)` faz o login real e devolve {ok, status, result}. `next` (já validado
 * pela página de login) é o link que trouxe o visitante.
 */
export function demoEntry(personas, { enter, next = null, navigate = (url) => location.assign(url) }) {
  const section = node('section', { class: 'demo-entry', id: 'demonstracao', 'aria-labelledby': 'demo-entry-title' });
  const status = node('p', { class: 'demo-entry-status', role: 'status', 'aria-live': 'polite' });
  // Ordem da jornada (gestão → aprovação → análise → leitura; quem responde ao vivo primeiro), não a do seed.
  const order = Object.keys(PERSONA_GUIDE);
  const known = personas.filter((persona) => PERSONA_GUIDE[persona.key]).sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
  const other = personas.filter((persona) => !PERSONA_GUIDE[persona.key]);
  const buttons = [];
  // Entrada única: persona da lista (destino padrão do lado) ou passo do roteiro (destino do passo).
  const enterAs = async (persona, button, destination = null) => {
    const guide = PERSONA_GUIDE[persona.key];
    for (const item of buttons) item.disabled = true;
    button.setAttribute('aria-busy', 'true');
    status.dataset.tone = '';
    status.textContent = `Entrando como ${persona.name}…`;
    let outcome;
    try { outcome = await enter(persona.key); } catch { outcome = { ok: false, status: 0, result: null }; }
    if (outcome.ok) {
      status.textContent = `Sessão aberta como ${persona.name}. Carregando o workspace…`;
      // O link que trouxe o visitante vale se for do lado da persona (empresa → /finance, instituição → /provider).
      const side = guide?.side || BUYER;
      navigate(destination || (next && next.startsWith(side === PROVIDER ? '/provider/' : '/finance/') ? next : DESTINATION[side]));
      return;
    }
    status.dataset.tone = 'error';
    status.textContent = outcome.status === 0 ? 'Sem conexão com o servidor. Verifique a rede e tente de novo.' : failureText(outcome.status, outcome.result, outcome.retryAfter);
    button.removeAttribute('aria-busy');
    for (const item of buttons) item.disabled = false;
  };
  const card = (persona) => {
    const guide = PERSONA_GUIDE[persona.key];
    const button = node('button', { type: 'button', class: 'demo-persona', 'data-persona': persona.key }, [
      node('span', { class: 'demo-persona-name', text: persona.name }),
      node('span', { class: 'demo-persona-meta', text: [persona.title, guide?.org].filter(Boolean).join(' · ') }),
      guide ? node('span', { class: 'demo-persona-role', text: guide.role }) : null,
      guide ? node('span', { class: 'demo-persona-journey', text: guide.journey }) : null
    ]);
    button.addEventListener('click', () => enterAs(persona, button));
    buttons.push(button);
    return node('li', {}, button);
  };
  const group = (title, intro, list) => list.length ? node('div', { class: 'demo-entry-group' }, [
    node('h3', { text: title }), intro ? node('p', { class: 'demo-entry-intro', text: intro }) : null,
    node('ul', { class: 'demo-entry-list', role: 'list' }, list.map(card))
  ]) : null;
  const offered = new Map(personas.map((persona) => [persona.key, persona]));
  const steps = GUIDED_TOUR.filter((step) => offered.has(step.persona) && PERSONA_GUIDE[step.persona]);
  const tour = steps.length ? node('div', { class: 'demo-tour' }, [
    node('h3', { text: 'Roteiro guiado' }),
    node('p', { class: 'demo-entry-intro', text: 'Comece por aqui. Três jornadas econômicas em ordem, e uma complementar: cada passo entra como a persona indicada e abre a tela do passo. Volte aqui para seguir ao próximo.' }),
    node('ol', { class: 'demo-tour-list' }, steps.map((step, index) => {
      const persona = offered.get(step.persona);
      const button = // Nome acessível próprio do passo: não confunde com o cartão da persona.
      node('button', { type: 'button', class: 'demo-persona demo-tour-step', 'data-tour-step': String(index + 1), 'aria-label': `Roteiro, passo ${index + 1}: ${step.title}` }, [
        node('span', { class: 'demo-persona-role', text: `Passo ${index + 1} · como ${persona.name}` }),
        node('span', { class: 'demo-persona-name', text: step.title }),
        node('span', { class: 'demo-persona-journey', text: step.text })
      ]);
      button.addEventListener('click', () => enterAs(persona, button, step.destination));
      buttons.push(button);
      return node('li', {}, button);
    }))
  ]) : null;
  section.append(...[
    node('p', { class: 'eyebrow', text: 'DEMONSTRAÇÃO' }),
    node('h2', { id: 'demo-entry-title', text: 'Conheça o Arandu por dentro' }),
    node('p', { class: 'lead', text: 'O Arandu mostra o que uma mudança econômica, como uma alta do CDI, faz com a dívida de uma empresa: quais operações são afetadas, quanto custa sob premissas declaradas, o que investigar e qual ação propor para decisão humana. Este é o produto real, com uma empresa e instituições fictícias.' }),
    node('ul', { class: 'demo-entry-facts', role: 'list' }, [
      node('li', { text: 'Dados fictícios: Vitta Foods e as instituições não existem; nenhum e-mail é enviado e nada sai do ambiente.' }),
      node('li', { text: 'Um espaço só seu: o que você criar, enviar ou aprovar fica gravado de verdade, não aparece para outros visitantes e expira automaticamente.' }),
      node('li', { text: 'Permissões reais: cada persona só vê e faz o que o papel dela permite.' }),
      node('li', { text: 'Cenários são sintéticos e identificados: não são previsão nem dado oficial. Sem modelo de IA, a análise continua funcionando pelos motores de cálculo.' }),
      node('li', { text: 'O Arandu não é banco: não concede crédito, não movimenta dinheiro e não escolhe a instituição. A decisão é sempre de quem usa.' })
    ]),
    tour,
    group('Empresa · Vitta Foods', 'Quem acompanha a dívida, investiga, decide e verifica.', known.filter((persona) => PERSONA_GUIDE[persona.key].side === BUYER)),
    group('Instituições financeiras · jornada complementar', 'Quem responde pelo portal quando a Vitta decide buscar novas condições. Cada uma vê só o que é dela.', known.filter((persona) => PERSONA_GUIDE[persona.key].side === PROVIDER)),
    group('Outras personas', null, other),
    status,
    node('p', { class: 'fine', text: 'Para trocar de persona depois, use "Trocar persona" no topo do workspace; para sair, "Sair" no menu da sua conta. Quem já tem conta entra com e-mail e senha abaixo.' })
  ].filter(Boolean));
  return section;
}

/** Login real da persona: a sessão vem no cookie definido pelo servidor. */
export async function enterAsPersona(key) {
  const response = await fetch('/api/auth/demo-login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ persona: key }) });
  const result = await response.json().catch(() => null);
  return { ok: response.ok && result?.authenticated === true, status: response.status, result, retryAfter: Number(response.headers.get('Retry-After')) || 0 };
}
