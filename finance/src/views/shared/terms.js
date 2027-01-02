// Termos de proposta: definições, cobertura, resumo e diferenças entre revisões.
// Extraído de views/shared.js (v7.0): dependências específicas, sem barrel.

import { PRODUCTS } from '../../../../lib/finance/product-fields.mjs';
import { proposalCurrency } from '../../../../lib/finance/comparison-context.mjs';
import { proposalRateText, rateFieldIdle } from '../../../../lib/finance/proposal-rate.mjs';
import { el, icon, money, fieldValue, formatDate, textStrong } from '../../core.js';
import { field } from '../../ui.js';

export const DEFINITIONS = Object.freeze({
  interest_rate_month: 'Taxa nominal mensal informada pela instituição. Não inclui tarifas nem tributos.',
  cet_year: 'Custo Efetivo Total anual declarado pela instituição: juros, tarifas, tributos e seguros. O Arandu não calcula CET.',
  index_spread: 'Acréscimo anual sobre o indexador (CDI, IPCA…). O custo final depende da variação futura do índice.',
  index_percentage: 'Parte da taxa CDI que o crédito cobra: em 110% do CDI, a taxa de cada dia útil é a do CDI vezes 1,1. O custo final depende da variação futura do CDI.',
  grace_months: 'Meses iniciais sem pagamento de principal. O tratamento dos juros na carência varia por contrato.',
  amortization: 'PRICE: parcelas iguais. SAC: amortização constante, parcelas decrescentes. Bullet: principal no fim.',
  fees_amount: 'Tarifas pontuais informadas (cadastro, estruturação, registro).',
  declared_total_cost: 'Custo total informado pela própria instituição para a operação.',
  mdr_debit: 'Merchant Discount Rate: percentual retido pelo adquirente em cada venda no débito.',
  mdr_credit_cash: 'Percentual retido em vendas no crédito à vista.',
  mdr_credit_installment: 'Percentual retido em vendas parceladas.',
  pix_fee: 'Percentual cobrado sobre recebimentos via PIX.',
  anticipation_rate: 'Taxa mensal para receber antes do prazo de liquidação.',
  settlement_days: 'Dias entre a venda e o crédito na conta (D+N).',
  early_exit_penalty: 'Multa por encerrar o contrato antes do prazo.',
  contracting_days: 'Tempo estimado pela instituição entre a escolha e a operação disponível.',
  valid_until: 'Data até a qual a instituição mantém as condições propostas.'
});

export function fieldsByKey(product) { return Object.fromEntries(PRODUCTS[product].proposalFields.map((field) => [field.key, field])); }

/** Condições a mostrar de uma proposta: sem o campo de taxa que ela própria dispensa, que em branco pareceria informação que falta. */
export const proposalTermFields = (product, terms) => PRODUCTS[product].proposalFields.filter((field) => !rateFieldIdle(field.key, terms));

export function coverage(product, terms) {
  // Campo de taxa que a própria proposta dispensa (mensal num crédito em CDI + spread) não é condição que falta.
  const comparable = PRODUCTS[product].proposalFields.filter((field) => field.comparable && !rateFieldIdle(field.key, terms));
  const filled = comparable.filter((field) => terms?.[field.key] !== undefined && terms?.[field.key] !== null && terms?.[field.key] !== '').length;
  return { filled, total: comparable.length, ratio: comparable.length ? filled / comparable.length : 0 };
}

export function definitionTip(key) {
  const text = DEFINITIONS[key];
  if (!text) return null;
  const id = `def-${key}-${Math.random().toString(36).slice(2, 7)}`;
  return el('span', { class: 'tip' }, [
    el('button', { type: 'button', class: 'tip-trigger', 'aria-label': 'O que é isto?', 'aria-describedby': id }, icon('info', { size: 13 })),
    el('span', { role: 'tooltip', id, class: 'tip-text', text })
  ]);
}

export function revisionDiff(product, before, after) {
  if (!before || !after) return [];
  const labels = [['title', 'Título'], ['response_deadline', 'Prazo de resposta'], ['description', 'Descrição'],
    ...PRODUCTS[product].demandFields.map((field) => [field.key, field.label, field])];
  const changes = [];
  for (const [key, label, spec] of labels) {
    const a = key in (before.demand || {}) || key in (after.demand || {}) ? before.demand?.[key] : before[key];
    const b = key in (before.demand || {}) || key in (after.demand || {}) ? after.demand?.[key] : after[key];
    if (JSON.stringify(a ?? null) === JSON.stringify(b ?? null)) continue;
    const format = (value) => (spec ? fieldValue(spec, value) : key === 'response_deadline' ? formatDate(value) : value) ?? 'não informado';
    // Descrição: mostra o trecho real, encurtado, em vez de um marcador genérico.
    const excerpt = (value) => { const text = String(value ?? '').replace(/\s+/g, ' ').trim(); return text ? (text.length > 90 ? `${text.slice(0, 90)}…` : text) : 'sem descrição'; };
    changes.push({ label, before: key === 'description' ? excerpt(a) : format(a), after: key === 'description' ? excerpt(b) : format(b) });
  }
  return changes;
}

export function keyTerms(product, terms, money = {}) {
  const keys = product === 'credit' ? ['offered_amount', 'interest_rate_month', 'cet_year', 'term_months', 'grace_months']
    : ['mdr_debit', 'mdr_credit_cash', 'mdr_credit_installment', 'pix_fee', 'anticipation_rate', 'settlement_days'];
  const specs = Object.fromEntries(PRODUCTS[product].proposalFields.map((spec) => [spec.key, spec]));
  return el('dl', { class: 'key-terms' }, keys.map((key) => {
    // O rótulo curto perde a unidade do parênteses; ela volta junto do valor.
    const unit = (specs[key].label.match(/\(([^)]*)\)$/) || [])[1] || '';
    const suffix = { meses: ' meses', dias: ' dias', '% a.m.': ' a.m.', '% a.a.': ' a.a.' }[unit] || '';
    const raw = key === 'interest_rate_month' ? null : fieldValue(specs[key], terms?.[key], money);
    const value = key === 'interest_rate_month' ? proposalRateText(terms) : raw === null ? null : `${raw}${suffix}`;
    return el('div', { class: 'key-term' }, [el('dt', { text: specs[key].label.replace(/\s*\(.*\)$/, '') }), el('dd', { class: value === null ? 'missing' : '', text: value ?? '—' })]);
  }));
}

// Linha curta com as condições principais, para listas. Ausente aparece como
// "não informado", nunca como zero; a unidade acompanha o valor.

/** As três condições que resumem uma proposta do produto, na ordem de leitura: rótulo e valor informado (ou nulo). */
export function summaryTerms(product, terms, money = {}) {
  const keys = product === 'credit' ? ['offered_amount', 'interest_rate_month', 'term_months'] : ['mdr_debit', 'mdr_credit_cash', 'settlement_days'];
  const specs = Object.fromEntries((PRODUCTS[product]?.proposalFields || []).map((spec) => [spec.key, spec]));
  return keys.filter((key) => specs[key]).map((key) => {
    const spec = specs[key];
    const unit = (spec.label.match(/\(([^)]*)\)$/) || [])[1] || '';
    if (key === 'interest_rate_month') return { key, label: 'Taxa', value: proposalRateText(terms) };
    const raw = fieldValue(spec, terms?.[key], money);
    // Singular quando o valor é 1 ("1 dia", não "1 dias").
    const one = Number(terms?.[key]) === 1;
    const suffix = { meses: one ? ' mês' : ' meses', dias: one ? ' dia' : ' dias', '% a.m.': ' a.m.', '% a.a.': ' a.a.' }[unit] || '';
    return { key, label: spec.label.replace(/\s*\(.*\)$/, ''), value: raw === null ? null : `${raw}${suffix}` };
  });
}

/** A oferta numa frase, para quem confirma um voto ou uma escolha. Só o que foi informado. */
export function offerText(product, proposal) {
  const currency = proposalCurrency(proposal ?? {});
  return summaryTerms(product, proposal?.terms, currency === 'BRL' ? {} : { currency }).filter((term) => term.value !== null).map((term) => `${term.label}: ${term.value}`).join(' · ');
}

/** A mesma frase com o nome da instituição, repetida na confirmação de um voto ou de uma decisão. */
export function offerLine(product, proposal) {
  return proposal ? el('p', { class: 'small', 'data-testid': 'offer-line' }, [textStrong(`${proposal.provider_name}. `), offerText(product, proposal)]) : null;
}

// Quem o banco deixa criar e alterar tarefas (políticas fin_task_write/fin_task_edit).
// Leitor acompanha: a interface não oferece um controle que o servidor ignoraria.
