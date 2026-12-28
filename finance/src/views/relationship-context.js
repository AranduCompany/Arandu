/* global __ARANDU_DEMO__ */
// Fatos dos registros existentes. Sem estado paralelo nem cálculo financeiro.
import { linkAttrs } from '../../../lib/finance/record-links.mjs';
import { groupPlanTasks, taskOwnerId, taskSource } from '../../../lib/finance/task-source.mjs';
import { el, formatDate, productLabel, renewalStage, contractState, RFQ_STATUS, plural } from '../core.js';
import { CONTRACT_CATEGORIES } from '../../../lib/finance/contract-terms.mjs';
import { debtClosed, debtClosedText, renewalOver } from '../../../lib/finance/settled-contracts.mjs';
import { replacedStep } from '../../../lib/finance/contract-successor.mjs';
import { FACILITY_KINDS } from '../../../lib/finance/portfolio.mjs';
import { graphContextCard } from './graph-context.js';
import { mutedText } from '../ui.js';

const amount = (value, currency) => value === null || value === undefined ? 'Não informado' : new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(value);
const date = value => value ? formatDate(value) : 'Não informada';
const section = (title, rows, render, empty) => el('section', { class: 'cc-section' }, [el('h3', { text: title }), rows.length ? el('ul', { class: 'plain-list' }, rows.map(render)) : mutedText(empty)]);
export function relationshipContext(ctx, detail) {
  const provider = detail.provider;
  const contracts = detail.contracts || [];
  const facilities = detail.facilities || [];
  const rfqs = detail.rfqs || [];
  const balances = new Map();
  for (const row of detail.balances || []) if (!balances.has(row.facility_id)) balances.set(row.facility_id, row);
  const href = path => ctx.href(path);
  const quickLinks = [['fees', 'Tarifas e cobranças'], ['covenants', 'Obrigações e covenants'], ['opportunities', 'Renovações e oportunidades'], ['qualifications', 'Qualificação'], ['performance', 'Desempenho'], ['spend', 'Custos']];
  return el('div', { class: 'stack relationship-context' }, [
    mutedText(`Recorte autorizado: contratos carregados por página; até 200 operações e 500 convites, propostas e solicitações; 2.000 fotografias de saldo. Os indicadores e o mapa descrevem o recorte inicial, não o histórico completo. As listas de contratos e tarefas permitem carregar mais. Cadastro ${provider.verification_state === 'EVIDENCIA_REGISTRADA' ? 'com evidência registrada; não é atestação de regularidade' : 'sem verificação registrada'}.`),
    section('Contratos e condições', contracts, contract => el('li', {}, [el('a', { ...linkAttrs(ctx, `/finance/contracts.html?abrir=contrato#contract-${contract.id}`), text: contract.title || [CONTRACT_CATEGORIES[contract.product] || (contract.product ? productLabel(contract.product) : ''), contract.ends_on ? `até ${date(contract.ends_on)}` : ''].filter(Boolean).join(' · ') || 'Contrato sem título' }), el('p', { class: 'small muted', text: `${contractState(contract)?.label || 'Estado não informado'} · início ${date(contract.starts_on)} · término ${date(contract.ends_on)}. Abra o contrato para condições, versões, obrigações e renovação.` })]), 'Nenhum contrato disponível neste recorte.'),
    section('Operações e limites', facilities, facility => {
      const balance = balances.get(facility.id);
      return el('li', {}, [el('a', { ...linkAttrs(ctx, `/finance/portfolio.html#facility-${facility.id}`), text: facility.name }), el('p', { class: 'small', text: `${FACILITY_KINDS[facility.kind] || 'Facility'} · ${facility.currency} · limite aprovado ${amount(facility.approved_limit, facility.currency)} · vencimento ${date(facility.maturity_on)}` }),
        el('p', { class: 'small muted', text: balance ? `Fotografia de ${date(balance.as_of)}: dívida ${amount(balance.outstanding_amount, facility.currency)} · limite utilizado ${amount(balance.used_limit_amount, facility.currency)}. Origem: ${balance.source_reference || 'referência não informada'}. Informação histórica; não é saldo atual nem conciliação bancária.` : 'Saldo e utilização não registrados neste recorte. Ausência não é zero.' })]);
    }, 'Nenhuma operação disponível neste recorte.'),
    section('Solicitações, convites e propostas', rfqs, rfq => {
      const invites = (detail.invites || []).filter(row => row.rfq_id === rfq.id);
      const proposals = (detail.proposals || []).filter(row => row.rfq_id === rfq.id);
      return el('li', {}, [el('a', { href: href(`/finance/rfq.html?id=${rfq.id}`), text: rfq.title || 'Solicitação' }),
        ['comparing', 'decided', 'contracted'].includes(rfq.status) ? el('a', { class: 'small', href: href(`/finance/rfq.html?id=${rfq.id}#comparacao`), text: ' · comparação e cenários' }) : null, el('p', { class: 'small muted', text: `${RFQ_STATUS[rfq.status]?.label || 'Estado não informado'} · prazo ${date(rfq.response_deadline)} · ${plural(invites.length, 'convite carregado', 'convites carregados')} · ${plural(proposals.filter(row => row.current_version > 0 && row.status !== 'withdrawn').length, 'proposta submetida', 'propostas submetidas')} não retirada(s). Abra o processo para revisão, decisão e contratação.` })]);
    }, 'Nenhuma solicitação disponível neste recorte.'),
    (__ARANDU_DEMO__ && ctx.mode === 'demo') ? null : el('nav', { class: 'row-actions', 'aria-label': 'Jornadas desta instituição' }, quickLinks.map(([page, text]) => el('a', { href: href(`/finance/${page}.html?provider_id=${encodeURIComponent(provider.id)}`), text }))),
    graphContextCard(ctx, { type: 'provider', id: provider.id, title: 'Garantias, documentos e relações financeiras' })
  ].filter(Boolean));
}

// ------------------------------------------------------------ workspace
// Resumo e pendências da instituição, derivados só do que a API carregou.
// Nada de nota, ranking ou urgência inventada: cada item diz de onde vem.
const DAY = 86400000;
const daysTo = (value, today) => (value ? Math.round((Date.parse(`${String(value).slice(0, 10)}T00:00:00Z`) - today) / DAY) : null);
const LIVE_RFQ = ['open', 'collecting', 'comparing'];
const RENEWAL_HORIZON = 90;

/**
 * Pendências do relacionamento, em ordem: vencido → próximo → em andamento → incompleto.
 * `kind` separa o que está vencido, o que vence em breve, o que está incompleto
 * e o que não foi informado — a tela nunca trata ausência como "em dia".
 */
export function relationshipAttention(detail, { today = Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()), members = [], role = null, viewerId = null } = {}) {
  const items = [];
  for (const contract of detail.contracts || []) {
    if (!['active', 'renewing'].includes(contract.status)) continue;
    const days = daysTo(contract.ends_on, today);
    const name = contract.title || CONTRACT_CATEGORIES[contract.product] || 'Contrato', swap = replacedStep({ ...contract, provider_name: contract.provider_name ?? detail.provider?.name }, new Date(today).toISOString().slice(0, 10));
    if (debtClosed(contract)) items.push({ kind: 'open', rank: 1, due: days, title: `Encerrar contrato: ${name}`, detail: debtClosedText(contract.debt_closed), target: { type: 'contract', id: contract.id } });
    else if (swap) items.push({ kind: swap.tone === 'danger' || swap.kind === 'expired' ? 'overdue' : swap.kind === 'notice' && swap.tone === 'warning' ? 'soon' : 'open', rank: { danger: 0, warning: 1 }[swap.tone] ?? 3, due: swap.kind === 'notice' ? daysTo(swap.deadline, today) : days, title: `${swap.label}: ${name}`, detail: swap.text, target: { type: 'contract', id: contract.id } });
    else if (days === null) items.push({ kind: 'missing', rank: 4, title: `Término não informado: ${name}`, detail: 'Sem data de término o Arandu não acompanha renovação nem aviso prévio.', target: { type: 'contract', id: contract.id } });
    else if (days < 0) items.push({ kind: 'overdue', rank: 0, due: days, title: `Contrato vencido: ${name}`, detail: `Término em ${formatDate(contract.ends_on)}, ainda registrado como vigente.`, target: { type: 'contract', id: contract.id } });
    else {
      // Três datas distintas: término contratual, marco de aviso prévio
      // registrado no cadastro e tarefas operacionais (abaixo).
      if (!renewalStage(contract).noticeKnown) {
        if (days <= RENEWAL_HORIZON) items.push({ kind: 'soon', rank: 1, due: days, title: `Vence em ${days} ${days === 1 ? 'dia' : 'dias'}: ${name}`, detail: `Término em ${formatDate(contract.ends_on)}. Aviso prévio não informado no registro: nenhum marco foi calculado.`, target: { type: 'contract', id: contract.id } });
        continue;
      }
      const stage = renewalStage(contract);
      const noticeDays = daysTo(stage.deadline, today);
      const notice = `Marco de aviso prévio: ${formatDate(stage.deadline)} (${contract.renewal_notice_days} dias registrados no cadastro; confira no documento).`;
      if (stage.stage === 'past_notice') items.push({ kind: 'overdue', rank: 0, due: noticeDays, title: `Aviso prévio registrado já passou: ${name}`, detail: `${notice} Término contratual em ${formatDate(contract.ends_on)}.`, target: { type: 'contract', id: contract.id } });
      else if (days <= RENEWAL_HORIZON || stage.stage === 'window') items.push({ kind: 'soon', rank: 1, due: noticeDays, title: `Decidir renovação até ${formatDate(stage.deadline)}: ${name}`, detail: `${notice} Término contratual em ${formatDate(contract.ends_on)}.`, target: { type: 'contract', id: contract.id } });
    }
  }
  for (const issue of detail.issues || []) {
    if (!['open', 'in_progress'].includes(issue.status)) continue;
    const days = daysTo(issue.due_on, today);
    items.push({ kind: days !== null && days < 0 ? 'overdue' : 'open', rank: days !== null && days < 0 ? 0 : 2, due: days, title: `Questão aberta: ${issue.title}`,
      detail: days === null ? 'Sem prazo definido.' : days < 0 ? `Prazo vencido em ${formatDate(issue.due_on)}.` : `Prazo ${formatDate(issue.due_on)}.`, target: { type: 'issue', id: issue.id } });
  }
  for (const rfq of detail.rfqs || []) {
    if (!LIVE_RFQ.includes(rfq.status)) continue;
    const days = daysTo(rfq.response_deadline, today);
    items.push({ kind: 'open', rank: 2, due: rfq.status === 'comparing' ? null : days, title: `Negociação em andamento: ${rfq.title || 'Solicitação'}`,
      detail: `${RFQ_STATUS[rfq.status]?.label || 'Em andamento'}${!rfq.response_deadline ? '' : rfq.status === 'comparing' ? ` · coleta encerrada (prazo era ${formatDate(rfq.response_deadline)})` : ` · prazo de resposta ${formatDate(rfq.response_deadline)}`}.`, target: { type: 'rfq', id: rfq.id } });
  }
  // O contrato já aparece acima com o prazo do aviso ou do término: a tarefa de renovação dele só entra se alguém a assumiu.
  const contracts = new Map((detail.contracts || []).map((row) => [row.id, row]));
  const renewing = new Set([...items.filter((item) => ['overdue', 'soon'].includes(item.kind)).map((item) => item.target.id), ...[...contracts.values()].filter(renewalOver).map((row) => row.id)]);
  const holder = (task) => task.assignee_name || members.find((row) => row.user_id === taskOwnerId(task))?.display_name || null;
  for (const { task, plan } of groupPlanTasks((detail.tasks || []).filter(row => row.status === 'open'))) {
    if (task.source?.kind === 'renewal' && renewing.has(task.source.id) && !task.assignee_id) continue;
    const due = plan ? plan.due_on : task.due_on, source = plan || taskSource(task, role, contracts.get(task.related_id), viewerId), who = holder(task);
    const days = daysTo(due, today);
    items.push({ kind: days !== null && days < 0 ? 'overdue' : 'open', rank: days !== null && days < 0 ? 0 : 3, due: days, title: plan ? plan.title : `Tarefa: ${task.title}`,
      detail: `${plan ? `O próximo é ${plan.next}. ` : ''}${due ? `Prazo operacional ${formatDate(due)}` : 'Sem prazo definido'}${who ? ` · responsável ${who}` : taskOwnerId(task) ? ' · responsável fora da sua leitura' : ' · responsável não definido'}.`, target: { type: 'task', id: task.id, ...(source ? { href: source.href, label: source.label } : {}) } });
  }
  if (!(detail.contacts || []).length) items.push({ kind: 'missing', rank: 4, title: 'Nenhum contato registrado', detail: 'Registre quem atende a empresa nesta instituição.', target: { type: 'contact' } });
  const due = (item) => (Number.isFinite(item.due) ? item.due : 9999);
  return items.sort((a, b) => a.rank - b.rank || due(a) - due(b));
}

/** Fatos do topo: responsável, produtos e próximo prazo — com a origem de cada um. */
export function relationshipSummary(detail, options) {
  const primary = (detail.contacts || []).find((row) => row.is_primary) || null;
  const categories = new Set([...(detail.map || []).map((row) => row.category), ...(detail.contracts || []).map((row) => row.product).filter(Boolean)]);
  const statuses = new Set((detail.relationships || []).map((row) => row.status));
  const attention = relationshipAttention(detail, options);
  const dated = attention.filter((item) => Number.isFinite(item.due) && item.due >= 0).sort((a, b) => a.due - b.due)[0] || null;
  return {
    status: statuses.has('active') ? 'Ativo' : statuses.has('prospect') ? 'Em prospecção' : statuses.size ? 'Inativo' : (detail.contracts || []).some((row) => ['active', 'renewing'].includes(row.status)) ? 'Com contrato vigente' : 'Estado não registrado',
    contact: primary ? [primary.name, primary.title].filter(Boolean).join(' · ') : null,
    products: [...categories].map((key) => CONTRACT_CATEGORIES[key] || productLabel(key)).filter(Boolean),
    next: dated, attention
  };
}

// ------------------------------------------------------------ cobertura
// O que este recorte cobre e a natureza de cada dado: registrado no Arandu,
// declarado por alguém da empresa, fotografia histórica ou não carregado.
// Nenhuma contagem vira "total da instituição"; ausência nunca vira zero.
const NATURE = { recorded: 'Registro no Arandu', declared: 'Declarado pela empresa', snapshot: 'Fotografia histórica com origem' };
export function relationshipCoverage(detail) {
  const pages = detail.pages || {};
  const rows = [
    ['Contratos', detail.contracts, 'recorded', pages.contracts],
    ['Tarefas abertas', detail.tasks, 'recorded', pages.tasks],
    ['Solicitações e propostas', detail.rfqs, 'recorded', null],
    ['Operações e limites', detail.facilities, 'declared', null],
    ['Saldos e utilização', detail.balances, 'snapshot', null],
    ['Questões e follow-ups', detail.issues, 'recorded', null],
    ['Histórico', detail.timeline, 'recorded', null]
  ].filter(([, list]) => Array.isArray(list));
  return rows.map(([label, list, nature, page]) => ({ label, count: list.length, nature: NATURE[nature],
    state: page?.has_more ? 'partial' : !list.length ? 'none' : page ? 'complete' : 'bounded' }));
}

const COVERAGE_TEXT = { partial: 'há mais nesta instituição; carregue mais na lista', none: 'nada registrado neste recorte (não é evidência de inexistência)', complete: 'consulta concluída neste filtro', bounded: 'recorte inicial limitado' };
export function relationshipCoverageSection(detail) {
  const rows = relationshipCoverage(detail);
  if (!rows.length) return null;
  return el('details', { class: 'cc-section rel-more rel-coverage', id: 'rel-cobertura' }, [
    el('summary', { text: `Cobertura e origem dos dados${rows.some((row) => row.state === 'partial') ? ' · leitura parcial' : ''}` }),
    el('ul', { class: 'plain-list small', role: 'list' }, rows.map((row) => el('li', { dataset: { coverage: row.state } }, `${row.label}: ${plural(row.count, 'carregado', 'carregados')} · ${row.nature} · ${COVERAGE_TEXT[row.state]}.`))),
    mutedText('Projeções não entram nesta visão. Abra cada registro para versões, documentos e autoria.')
  ]);
}
