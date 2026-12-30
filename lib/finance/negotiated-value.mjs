// O que a negociação mudou no custo (ARA-51): a mesma proposta, da primeira versão comparável à versão contratada.
// É a metodologia que "Valor e savings" já usa (custo total na linha de base menos custo total no contrato, no mesmo período e
// com os mesmos critérios); aqui só muda quem faz a conta e preenche o formulário. O custo sai do cronograma das duas versões.
// Condição diferente ou não informada tira o cálculo e diz qual é: nada é completado, estimado por spread ou tratado como zero.
import { estimateCreditTotalCost } from './products.mjs';
import { proposalCurrency } from './comparison-context.mjs';
import { addMonthsClamped } from './projected-debt-service.mjs';
import { brDay } from './format.mjs';
import { money } from './fee-presenter.mjs';

const LIST = new Intl.ListFormat('pt-BR', { type: 'conjunction' });
const SAME = Object.freeze([['offered_amount', 'valor'], ['term_months', 'prazo'], ['grace_months', 'carência'], ['index', 'indexador'], ['amortization', 'amortização']]);
const SYSTEM = Object.freeze({ price: 'PRICE', sac: 'SAC', bullet: 'Pagamento único' });
/** O registro de valor cobre até cinco anos (validação da API e do banco). */
const MAX_MONTHS = 60;
const known = (value) => value !== undefined && value !== null && String(value).trim() !== '';
const same = (a, b) => (Number.isFinite(Number(a)) && Number.isFinite(Number(b)) ? Number(a) === Number(b) : String(a).trim().toLowerCase() === String(b).trim().toLowerCase());
const pct = (value) => `${new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 6 }).format(Number(value))}%`;
const cents = (value) => Math.round(value * 100) / 100;

/** Por que as duas versões não se comparam; null quando se comparam. */
function blocked(before, after) {
  for (const side of [before, after]) {
    const missing = SAME.filter(([key]) => !known(side.terms?.[key])).map(([, label]) => label);
    if (missing.length) return `A versão ${side.version} da proposta não informou ${LIST.format(missing)}.`;
  }
  const changed = SAME.filter(([key]) => !same(before.terms[key], after.terms[key])).map(([, label]) => label);
  if (changed.length) return `Mudou ${LIST.format(changed)} entre as versões ${before.version} e ${after.version}: os custos não são do mesmo crédito.`;
  if (proposalCurrency(before) !== proposalCurrency(after) || !proposalCurrency(after)) return 'A moeda não é a mesma, ou não foi informada, nas duas versões.';
  for (const [key, label] of [['fees_amount', 'as tarifas'], ['collateral_required', 'as garantias exigidas']]) {
    if (known(before.terms[key]) !== known(after.terms[key])) return `Só uma das versões informa ${label}.`;
  }
  if (known(after.terms.collateral_required) && !same(before.terms.collateral_required, after.terms.collateral_required)) return `Mudaram as garantias exigidas entre as versões ${before.version} e ${after.version}.`;
  if (after.terms.index !== 'pre') return 'A taxa acompanha um índice: o custo do prazo inteiro depende de quanto ele vai ser, e isso não é projetado aqui.';
  return [before, after].map((side) => estimateCreditTotalCost(side.terms)).find((cost) => !cost.estimate)?.reason ?? null;
}

/** O que mudou no preço entre as versões, com os valores que a instituição informou. A taxa mensal de operação indexada é estimativa dela. */
function changeText(before, after) {
  const moved = (key) => known(before.terms[key]) && known(after.terms[key]) && !same(before.terms[key], after.terms[key]);
  const currency = proposalCurrency(after), text = [
    after.terms.index === 'pre' && moved('interest_rate_month') && `taxa de ${pct(before.terms.interest_rate_month)} para ${pct(after.terms.interest_rate_month)} ao mês`,
    after.terms.index !== 'pre' && moved('index_spread') && `spread de ${pct(before.terms.index_spread)} para ${pct(after.terms.index_spread)} ao ano`,
    after.terms.index === 'cdi' && moved('index_percentage') && `percentual do CDI de ${pct(before.terms.index_percentage)} para ${pct(after.terms.index_percentage)}`,
    moved('fees_amount') && `tarifas de ${money(before.terms.fees_amount, currency)} para ${money(after.terms.fees_amount, currency)}`].filter(Boolean).join('; ');
  return text ? text[0].toUpperCase() + text.slice(1) : null;
}

const costOf = (terms) => { const cost = estimateCreditTotalCost(terms); return cents(cost.total_interest + Number(terms.fees_amount ?? 0)); };

/**
 * contract: { id, title, starts_on, current_version }; versions: [{ version, terms, currency?, submitted_at }]; accepted: a versão contratada.
 * → null sem versão anterior; { reason } quando não há valor a registrar (não dá para calcular, ou o custo é o mesmo); senão a conta pronta.
 */
export function negotiatedValue({ contract, versions = [], accepted }) {
  const after = versions.find((row) => row.version === accepted);
  const earlier = versions.filter((row) => row.version < accepted).sort((a, b) => a.version - b.version);
  if (!after || !earlier.length) return null;
  const before = earlier.find((row) => !blocked(row, after));
  if (!before) {
    const reason = blocked(earlier[0], after);
    // Mesmas condições, custo sem cálculo (índice, carência): o que mudou no preço continua sendo fato e é dito, sem virar total.
    return { reason, change: SAME.every(([key]) => known(earlier[0].terms[key]) && known(after.terms[key]) && same(earlier[0].terms[key], after.terms[key])) && proposalCurrency(earlier[0]) === proposalCurrency(after) && proposalCurrency(after) ? changeText(earlier[0], after) : null };
  }
  const term = Number(after.terms.term_months);
  if (term > MAX_MONTHS) return { reason: `O prazo é de ${term} meses, e um registro de valor cobre até cinco anos.` };
  const asOf = String(before.submitted_at ?? '').slice(0, 10);
  if (!contract.starts_on || !asOf) return { reason: 'Falta a data de início do contrato ou a de envio da proposta.' };
  if (asOf > contract.starts_on) return { reason: `O contrato começa em ${brDay(contract.starts_on)}, antes do envio da versão ${before.version} da proposta.` };
  const costs = [costOf(before.terms), costOf(after.terms)];
  if (costs[0] === costs[1]) return { reason: `Juros e tarifas são os mesmos nas versões ${before.version} e ${after.version}: ${money(costs[1], proposalCurrency(after))} no prazo inteiro.` };
  return {
    reason: null, from: before.version, to: after.version, currency: proposalCurrency(after), months: term, as_of: asOf, before: costs[0], after: costs[1], difference: cents(costs[0] - costs[1]),
    period_start: contract.starts_on, period_end: addMonthsClamped(contract.starts_on, term), change: changeText(before, after),
    system: SYSTEM[after.terms.amortization], amount: Number(after.terms.offered_amount), grace: Number(after.terms.grace_months), guarantee: known(after.terms.collateral_required) ? after.terms.collateral_required.trim() : null,
    // O que nenhuma das versões diz não vira "não há": a pessoa confere e declara.
    fees_known: known(after.terms.fees_amount)
  };
}

/** A conta e o que a pessoa declarou → entrada do registro de valor (validateValueInput), com os nove critérios iguais dos dois lados. */
export function negotiatedValueInput(found, { organization_id, contract_id, title, reason, guarantee = null, provider = null, request = null }) {
  const dimensions = {
    service: 'Crédito', unit: `Juros e tarifas do prazo inteiro, em ${found.currency}`, volume: money(found.amount, found.currency).replace(/\s/g, ' '), indexer: 'Prefixado', term_months: String(found.months), amortization: found.system,
    fees: found.fees_known ? 'Tarifas informadas em cada versão' : 'Sem tarifas nas duas versões, conferido por quem registrou', guarantee: found.guarantee ?? String(guarantee ?? '').trim(), grace_months: String(found.grace)
  };
  return {
    organization_id, contract_id, kind: 'NEGOTIATED_SAVINGS', title, reason, currency: found.currency, period_start: found.period_start, period_end: found.period_end, target_amount: found.after, comparability: 'comparable',
    evidence_reference: `Versão ${found.to} da proposta, a contratada. Custo pelo cronograma ${found.system} de ${found.months} meses das duas versões`,
    target_dimensions: dimensions,
    baseline: { source: 'proposal', reference: [`Versão ${found.from} da proposta`, provider && `de ${provider}`, request && `em “${request}”`].filter(Boolean).join(' ').replace(/[<>]/g, '').slice(0, 200), as_of: found.as_of, amount: found.before,
      currency: found.currency, unit: 'period_total', period_start: found.period_start, period_end: found.period_end, dimensions }
  };
}

export const NEGOTIATION_TITLE = 'O que a negociação mudou no custo';
/** Leitura que falhou não vira "não há negociação". */
export const NEGOTIATION_UNREAD = Object.freeze({ title: NEGOTIATION_TITLE, after: true, lines: ['As versões das propostas não puderam ser lidas agora. Recarregue para conferir se há negociação a registrar.'] });
const NOTE = 'Custo calculado pelo cronograma das duas versões. Mede o que mudou na proposta desta instituição: não é economia realizada, nem diz quanto custaria com outra.';
/** rows: [{ contract: {id, title, provider_name, current_version}, found }] → cartão de "Valor e savings"; null sem negociação a mostrar. */
export function negotiatedValueCard(rows) {
  const name = (contract) => contract.title || contract.rfq_title || 'Contrato sem título';
  const ready = rows.filter(({ found }) => !found.reason), stopped = rows.filter(({ found }) => found.reason);
  if (!ready.length && !stopped.length) return null;
  const items = ready.map(({ contract, found: f }) => {
    const less = f.difference > 0;
    const base = { title: name(contract), value: `${money(f.before, f.currency)} → ${money(f.after, f.currency)}`,
      meta: [contract.provider_name, `versão ${f.from} da proposta → versão ${f.to}, a contratada`].filter(Boolean).join(' · '),
      details: [`Juros e tarifas em ${f.months} meses: ${money(Math.abs(f.difference), f.currency)} ${less ? 'a menos' : 'a mais'} na versão contratada. ${f.change}.`] };
    // O registro guarda a versão do contrato: sem os termos registrados, o próximo passo é outro.
    if (!Number(contract.current_version)) return { ...base, details: [...base.details, 'Para registrar o valor, registre antes os termos do contrato.'], link: { label: 'Registrar termos', href: `/finance/contracts.html?abrir=termos#contract-${contract.id}` } };
    return { ...base, form: { label: 'Conferir e registrar', title: 'Registrar o que a negociação mudou', post: 'value/negotiated', fixed: { contract_id: contract.id, from: f.from },
      intro: `${money(f.before, f.currency)} na versão ${f.from} e ${money(f.after, f.currency)} na versão ${f.to}, a contratada: juros e tarifas de ${brDay(f.period_start)} a ${brDay(f.period_end)}. Valor, prazo, carência, indexador e amortização são iguais nas duas. ${NOTE}`,
      fields: [['title', 'Título', 'text', { required: true, value: `Negociação: ${name(contract)}`.slice(0, 200) }],
        ...(f.fees_known ? [] : [['no_fees', 'Conferi: não há tarifas em nenhuma das versões', 'checkbox', { required: true }]]),
        ...(f.guarantee === null ? [['guarantee', 'Garantias, iguais nas duas versões', 'text', { required: true, placeholder: 'Ex.: sem garantia' }]] : []),
        ['reason', 'Justificativa', 'textarea', { required: true, value: `${f.change}, com as demais condições iguais.` }]] } };
  });
  // Sem nada a registrar, a explicação fica depois da lista: não ocupa o lugar de quem veio ver os valores.
  return { title: NEGOTIATION_TITLE, items, note: NOTE, after: !items.length,
    more: stopped.length ? { label: `${stopped.length} sem valor a registrar`, items: stopped.map(({ contract, found }) => ({ title: name(contract), meta: contract.provider_name ?? '', details: [found.change ? `${found.change}.` : null, found.reason].filter(Boolean) })) } : null };
}
