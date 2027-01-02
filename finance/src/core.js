// Primitivas compartilhadas pela interface financeira.
//
// Todo texto vindo de dado (servidor ou demonstração) entra no DOM por
// `textContent`/`setAttribute`. Não existe `innerHTML` com conteúdo dinâmico
// neste cliente — é o que torna inofensivo um título de RFQ com `<script>`.


export function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'text') node.textContent = value;
    else if (key === 'class') node.className = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else if (value === true) node.setAttribute(key, '');
    else node.setAttribute(key, value);
  }
  for (const child of [].concat(children)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : String(child));
  }
  return node;
}

// ------------------------------------------------------------------ ícones
const iconSprite = new URL('./icons.svg', import.meta.url).href;
const SVG = 'http://www.w3.org/2000/svg';
const ICONS = Object.fromEntries(["home","inbox","file","check","checkCircle","layers","briefcase","users","settings","bell","search","plus","chevronRight","chevronDown","chevronUp","chevronLeft","alert","clock","lock","eye","message","at","calendar","refresh","x","menu","arrowRight","download","send","building","repeat","more","scale","flag","info","edit","reply","shield","swap","tasks","logout","sparkles"].map(name => [name, iconSprite + '#' + name]));

/** Ícones extras de uma camada de interface (ex.: a demonstração) sem inflar o pacote real. */
export function registerIcons(extra) { Object.assign(ICONS, extra); }

export function icon(name, { size = 16, label = null, className = '' } = {}) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('class', `icon ${className}`.trim());
  if (label) { svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', label); }
  else svg.setAttribute('aria-hidden', 'true');
  const source = Object.hasOwn(ICONS, name) ? ICONS[name] : ICONS.info;
  if (typeof source === 'string') {
    const use = document.createElementNS(SVG, 'use');
    use.setAttribute('href', source);
    svg.append(use);
    return svg;
  }
  for (const d of source) {
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

// ---------------------------------------------------------------- formatos
const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 2 });
const BRL0 = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });

export function money(value, { compact = false } = {}) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  if (compact && Math.abs(number) >= 1e6) return `R$ ${(number / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`;
  if (compact && Math.abs(number) >= 1e3) return `R$ ${(number / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} mil`;
  return (Number.isInteger(number) ? BRL0 : BRL).format(number);
}
// Valor monetário na moeda declarada pela fonte (mesma regra de fee-presenter e
// da comparação). Moeda ausente continua ausente: número sem símbolo e aviso,
// nunca R$ por padrão; nada é convertido.
export function moneyIn(value, currency) {
  const number = Number(value);
  if (value === null || value === undefined || value === '' || !Number.isFinite(number)) return null;
  if (typeof currency === 'string' && /^[A-Z]{3}$/.test(currency)) {
    try { return new Intl.NumberFormat('pt-BR', { style: 'currency', currency, maximumFractionDigits: 2 }).format(number); } catch { /* código não reconhecido: cai no texto neutro */ }
    return `${currency} ${number.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}`;
  }
  return `${number.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} (moeda não declarada)`;
}
export function percent(value, digits = 2) {
  const number = Number(value);
  return Number.isFinite(number) ? `${number.toLocaleString('pt-BR', { maximumFractionDigits: digits })}%` : '—';
}

const ENUM_LABELS = {
  capital_de_giro: 'Capital de giro', investimento: 'Investimento', expansao: 'Expansão', refinanciamento: 'Refinanciamento',
  antecipacao_recebiveis: 'Antecipação de recebíveis', outro: 'Outro', baixa: 'Baixa', media: 'Média', alta: 'Alta',
  pre: 'Pré-fixado', cdi: 'CDI', ipca: 'IPCA', selic: 'Selic', tr: 'TR', tjlp: 'TJLP', sofr: 'SOFR', usd: 'Variação do dólar (USD)', other: 'Outro', price: 'PRICE', sac: 'SAC', bullet: 'Bullet', customizada: 'Customizada'
};
export function enumLabel(value) { return ENUM_LABELS[value] || String(value); }

/** Chave técnica (faturamento_anual) em texto legível (Faturamento anual). */
export function humanizeKey(key) {
  const text = String(key || '').replaceAll('_', ' ').trim();
  return text ? text[0].toUpperCase() + text.slice(1) : '';
}

/** Valor de campo do catálogo formatado para leitura; ausência é explícita. */
// `options.currency` presente (mesmo null): dinheiro na moeda declarada da fonte.
// Ausente: unidade do cadastro v1 (BRL), como sempre foi para propostas do portal.
export function fieldValue(field, value, options = {}) {
  if (value === null || value === undefined || value === '') return null;
  switch (field?.type) {
    case 'money': return Object.hasOwn(options, 'currency') ? moneyIn(value, options.currency) : money(value);
    case 'percent': return percent(value);
    case 'bool': return value === true || value === 'true' ? 'Sim' : 'Não';
    case 'date': return formatDate(value);
    case 'enum': return enumLabel(value);
    case 'int': case 'number': return Number(value).toLocaleString('pt-BR');
    default: return String(value);
  }
}

export function parseDay(value) {
  if (!value) return null;
  const text = String(value);
  const time = /^\d{4}-\d{2}-\d{2}$/.test(text) ? Date.parse(`${text}T12:00:00`) : Date.parse(text);
  return Number.isFinite(time) ? new Date(time) : null;
}
// withYear: 'auto' omite o ano só quando a data cai no ano corrente — "09 de nov"
// é este ano; "14 de set de 2028" nunca fica ambíguo.
export function formatDate(value, { withYear = true } = {}) {
  const date = parseDay(value);
  if (!date) return '—';
  const year = withYear === 'auto' ? date.getFullYear() !== new Date().getFullYear() : withYear;
  return date.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', ...(year ? { year: 'numeric' } : {}) }).replace('.', '');
}
export function formatDateTime(value) {
  const date = parseDay(value);
  if (!date) return '—';
  // O ano só falta quando é o corrente: em janeiro, "25 de dez, 15:34" já seria de outro ano.
  const year = date.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {};
  return date.toLocaleString('pt-BR', { day: '2-digit', month: 'short', ...year, hour: '2-digit', minute: '2-digit' }).replace('.', '');
}
/** Saudação pelo horário local; usada no Painel e no portal da instituição. */
export function greeting(name) {
  const hour = new Date().getHours();
  const period = hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite';
  return name ? `${period}, ${name.split(' ')[0]}` : period;
}

export function todayIso() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
/**
 * Dia de corte de "agora" nas leituras econômicas: o dia do registro, em UTC, como o servidor e o banco contam.
 * Das 21h à meia-noite de Brasília ele já é o dia seguinte. Mandar o dia local nessa janela deixava de fora o que
 * acabou de ser gravado e transformava a leitura de hoje em histórica (sem cronograma nem série atual).
 * Prazo, atraso e data declarada continuam no dia da pessoa: todayIso().
 */
export const cutoffToday = () => new Date().toISOString().slice(0, 10);
/** Diz a diferença quando ela existe, para a data do campo não parecer erro. */
export const cutoffHint = (hint = '') => [hint, cutoffToday() === todayIso() ? '' : `A esta hora o dia de registro é ${formatDate(cutoffToday())} (horário universal).`].filter(Boolean).join(' ');
/** Dias inteiros entre hoje e a data (negativo = passado). */
export function daysUntil(value) {
  const date = parseDay(value);
  if (!date) return null;
  const today = parseDay(todayIso());
  return Math.round((Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())) / 86400000);
}
// Contagem com a palavra certa: "1 proposta", "2 propostas" — nunca "proposta(s)".
export function plural(count, one, many) {
  return `${count} ${count === 1 ? one : many}`;
}

export function relativeDays(value) {
  const days = daysUntil(value);
  if (days === null) return '';
  if (days === 0) return 'hoje';
  if (days === 1) return 'amanhã';
  if (days === -1) return 'ontem';
  return days > 0 ? `em ${days} dias` : `há ${-days} dias`;
}
/** "vence em 20 de mar de 2027", ou "venceu em" quando o dia já passou. */
export const dueText = (value) => `${daysUntil(value) < 0 ? 'venceu' : 'vence'} em ${formatDate(value)}`;
export function timeAgo(value) {
  const date = parseDay(value);
  if (!date) return '';
  const minutes = Math.round((Date.now() - date.getTime()) / 60000);
  if (minutes < 1) return 'agora';
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `há ${hours} h`;
  const days = Math.round(hours / 24);
  if (days < 30) return `há ${days} ${days === 1 ? 'dia' : 'dias'}`;
  return formatDate(value);
}
export function initials(name) {
  return String(name || '?').replace(/—.*$/, '').split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || '?';
}
export const fold = (value) => String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLocaleLowerCase('pt-BR');

// ----------------------------------------------------------------- rótulos
export const RFQ_STATUS = Object.freeze({
  draft: { label: 'Rascunho', tone: 'neutral', icon: 'edit' },
  open: { label: 'Aberta', tone: 'info', icon: 'send' },
  collecting: { label: 'Em coleta', tone: 'info', icon: 'inbox' },
  comparing: { label: 'Em avaliação', tone: 'accent', icon: 'scale' },
  decided: { label: 'Decidida', tone: 'success', icon: 'checkCircle' },
  contracted: { label: 'Contratada', tone: 'success', icon: 'briefcase' },
  closed: { label: 'Encerrada', tone: 'neutral', icon: 'check' },
  cancelled: { label: 'Cancelada', tone: 'neutral', icon: 'x' }
});
export const CONTRACT_STATUS = Object.freeze({
  active: { label: 'Vigente', tone: 'success', icon: 'checkCircle' },
  renewing: { label: 'Em renovação', tone: 'warning', icon: 'repeat' },
  expired: { label: 'Encerrado', tone: 'neutral', icon: 'clock' },
  terminated: { label: 'Encerrado antes do fim', tone: 'neutral', icon: 'x' }
});
const TERM_ENDED = Object.freeze({ label: 'Vigência encerrada', tone: 'warning', icon: 'clock' });
const NOT_STARTED = Object.freeze({ label: 'Ainda não começou', tone: 'info', icon: 'clock' });
/** Contrato assinado cuja vigência começa depois de hoje. */
export const contractAhead = (contract) => contract?.status === 'active' && Boolean(contract.starts_on) && String(contract.starts_on).slice(0, 10) > todayIso();
/** Situação para mostrar: o contrato cuja data de fim passou, ou que ainda não começou, não é dito vigente, ainda que o registro continue assim. */
export const contractState = (contract) => (['active', 'renewing'].includes(contract?.status) && contract.ends_on && String(contract.ends_on).slice(0, 10) < todayIso() ? TERM_ENDED : contractAhead(contract) ? NOT_STARTED : CONTRACT_STATUS[contract?.status]);
/** Quantos contratos em aberto há, com os que já passaram da data de fim ditos à parte. */
export const openContracts = ({ live = 0, ended = 0 } = {}) => [live - ended ? plural(live - ended, 'contrato vigente', 'contratos vigentes') : null, ended ? `${plural(ended, 'contrato', 'contratos')} com a vigência encerrada` : null].filter(Boolean);
export const PROPOSAL_STATUS = Object.freeze({
  draft: { label: 'Em preparação', tone: 'neutral', icon: 'edit' },
  submitted: { label: 'Enviada', tone: 'success', icon: 'send' },
  revised: { label: 'Revisada', tone: 'success', icon: 'repeat' },
  withdrawn: { label: 'Retirada', tone: 'neutral', icon: 'x' }
});
export const APPROVAL_STATUS = Object.freeze({
  pending: { label: 'Em aprovação', tone: 'warning', icon: 'clock' },
  approved: { label: 'Aprovada', tone: 'success', icon: 'checkCircle' },
  rejected: { label: 'Rejeitada', tone: 'danger', icon: 'x' },
  changes_requested: { label: 'Alterações pedidas', tone: 'warning', icon: 'edit' },
  cancelled: { label: 'Cancelada', tone: 'neutral', icon: 'x' },
  expired: { label: 'Expirada', tone: 'danger', icon: 'clock' },
  superseded: { label: 'Substituída', tone: 'neutral', icon: 'more' }
});
export const ROLE_LABELS = Object.freeze({
  admin: 'Administrador', finance_manager: 'Gestão financeira', analyst: 'Análise financeira', viewer: 'Leitura e aprovação', provider_user: 'Instituição'
});
export const PROVIDER_KINDS = Object.freeze({
  bank: 'Banco', fintech: 'Fintech', acquirer: 'Adquirente', subacquirer: 'Subadquirente',
  credit_provider: 'Crédito', payment_provider: 'Pagamentos', other: 'Outro'
});
// Contratos da carteira cobrem categorias sem concorrência no Arandu (garantia,
// câmbio, seguro…): o rótulo nunca cai no código interno da categoria.
// Os rótulos longos de crédito e adquirência são os mesmos de PRODUCTS (paridade
// verificada em tests/e2e/finance-frontend-architecture.spec.js); o core não
// importa o catálogo completo, que só as telas de demanda/proposta carregam.
export const CATEGORY_LABELS = Object.freeze({
  credit: ['Crédito', 'Crédito empresarial'], acquiring: ['Adquirência', 'Adquirência e meios de pagamento'],
  cash_management: ['Cash management', 'Cash management / serviços bancários'], guarantee: ['Garantia', 'Garantia / fiança / seguro-garantia'],
  fx: ['Câmbio', 'Câmbio'], insurance: ['Seguro', 'Seguro'], other: ['Outro produto', 'Outro produto financeiro']
});
export function productLabel(id, { short = false } = {}) {
  if (short) return CATEGORY_LABELS[id]?.[0] || (id ? 'Produto financeiro' : '');
  return CATEGORY_LABELS[id]?.[1] || (id ? 'Produto financeiro' : '');
}

/** Resumo de uma linha da demanda, usado em listas e na caixa de aprovação. */
export function demandHeadline(rfq) {
  const demand = rfq?.demand || {};
  if (rfq?.product === 'credit' && demand.amount) return `${money(demand.amount, { compact: true })}${demand.term_months ? ` · ${demand.term_months} meses` : ''}`;
  if (rfq?.product === 'acquiring' && demand.monthly_volume) return `${money(demand.monthly_volume, { compact: true })}/mês em cartões`;
  return productLabel(rfq?.product);
}

export function uid() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16));
}

/**
 * Estágio de renovação de um contrato.
 *
 * O prazo que importa é o do aviso prévio (fim − dias de aviso): depois dele,
 * a empresa já não consegue avisar a não renovação dentro do contrato. A
 * janela de decisão abre 30 dias antes desse prazo (ou 90 dias antes do fim,
 * o que vier primeiro) e fecha no próprio prazo.
 */
export const RENEWAL_WINDOW_DAYS = 30;
export function renewalStage(contract) {
  const ends = parseDay(contract?.ends_on);
  if (!ends || !['active', 'renewing'].includes(contract?.status)) return { stage: 'inactive' };
  const iso = (date) => new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())).toISOString().slice(0, 10);
  const today = parseDay(todayIso());
  // Aviso prévio nulo, ausente ou inválido é desconhecido, nunca 0 dias: sem
  // ele não há data-limite (deadline null) nem "prazo do aviso passou". A
  // janela abre 90 dias antes do fim, só pelo término registrado. 0 explícito
  // é válido (data-limite = fim). Mesma regra de lib/finance/contract-portfolio.mjs.
  const notice = contract.renewal_notice_days;
  if (!(Number.isInteger(notice) && notice >= 0)) {
    const opensAt = new Date(ends.getTime() - 90 * 86400000);
    const stage = today > ends ? 'expired' : today >= opensAt ? 'window' : 'upcoming';
    return { stage, noticeKnown: false, deadline: null, opensAt: iso(opensAt), endsOn: contract.ends_on, daysToDeadline: null, daysToEnd: daysUntil(contract.ends_on) };
  }
  const deadline = new Date(ends.getTime() - notice * 86400000);
  const opensAt = new Date(Math.min(deadline.getTime() - RENEWAL_WINDOW_DAYS * 86400000, ends.getTime() - 90 * 86400000));
  const stage = today > ends ? 'expired' : today > deadline ? 'past_notice' : today >= opensAt ? 'window' : 'upcoming';
  return { stage, noticeKnown: true, deadline: iso(deadline), opensAt: iso(opensAt), endsOn: contract.ends_on, daysToDeadline: daysUntil(iso(deadline)), daysToEnd: daysUntil(contract.ends_on) };
}
export function needsRenewalAttention(contract) {
  return ['window', 'past_notice'].includes(renewalStage(contract).stage);
}

/**
 * O recurso não existe neste ambiente: o servidor diz isso com um código. Um 503 sem ele é falha de agora (banco fora do ar,
 * tempo esgotado), e a tela precisa dizer que não leu e deixar tentar de novo.
 */
export const notHere = (error) => ['schema_incompatible', 'route_not_found'].includes(error?.code);

/** Elementos só com texto (sempre como texto, nunca HTML). */
export const textSpan = (text) => el('span', { text });
export const textStrong = (text) => el('strong', { text });
export const textItem = (text) => el('li', { text });
