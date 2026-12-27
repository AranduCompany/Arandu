// Propostas contra o limite de um covenant: dívida sobre EBITDA ou cobertura de juros. Lê as cláusulas só ao abrir; EBITDA, dívida e despesa
// são os que a pessoa informa, e a conta é a de covenant-proposals.mjs ou coverage-proposals.mjs. Mostra fatos na ordem das propostas, sem destacar nem sugerir nenhuma. Nada é gravado.
import { cutoffToday, el, formatDate, moneyIn, textSpan } from '../../core.js';
import { button, emptyState, errorState, field, linkButton, loading, mutedText, onSubmit, pill } from '../../ui.js';
import { payoffChoice } from './payoff-choice.js';
import { proposalCurrency } from '../../../../lib/finance/comparison-context.mjs';
import { moneyInput } from '../../../../lib/finance/money-input.mjs';
import { covenantWithProposals, debtLimit, ratioText, validEbitdaDrop } from '../../../../lib/finance/covenant-proposals.mjs';
import { COVERAGE_PERIODS, coverageLimit, coverageWithProposals, validCdi } from '../../../../lib/finance/coverage-proposals.mjs';
import { OPERATORS } from '../../../../lib/finance/covenants.mjs';
import { covenantValue } from '../record/covenant-shared.js';
import { registeredDebt } from '../shared/registered-debt.js';
import { debtOfClause } from '../../../../lib/finance/registered-debt.mjs';
import { recordLink } from '../context-panel.js';
import { entityName, loadEntities } from '../entities.js';

const UNREAD = 'As operações atuais não puderam ser lidas agora: a conta trata a contratação como dívida nova.';
const ELSEWHERE_SHOWN = 4;
/** De quem são os valores a informar quando a cláusula não é da própria entidade da solicitação. */
const whose = (item, { mine, parent, name }) => (!name ? null : !item.legal_entity_id ? 'Cláusula do nível do grupo: informe os valores do grupo.'
  : mine && item.legal_entity_id === parent ? `Cláusula de ${name}, a empresa desta unidade: informe os valores da empresa inteira.` : `Cláusula de ${name}: informe os valores dela.`);
const NO_AMOUNT = { amount_missing: 'Sem o valor da proposta não há conta.', other_currency: 'Proposta em outra moeda: sem conta em reais.', currency_missing: 'Proposta sem moeda informada: sem conta.' };
const facts = (item) => ({ metric: item.metric, operator: item.operator, threshold: item.threshold, unit: item.unit, currency: item.currency });
const covered = (item) => debtLimit(facts(item), item.title) ?? coverageLimit(facts(item), item.title);
const isCoverage = (item) => Boolean(coverageLimit(facts(item), item.title));
const capital = (text) => text.charAt(0).toLocaleUpperCase('pt-BR') + text.slice(1);
const limitText = (item) => `${OPERATORS[item.operator]} ${covenantValue(item.threshold, item)}`;
const lower = (text) => text.charAt(0).toLocaleLowerCase('pt-BR') + text.slice(1);
const pct = (value) => `${value.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`;
const brl = (value) => moneyIn(String(value).replace('-', ''), 'BRL');

// Dívida tem teto; cobertura tem piso. O índice que não atende está acima de um e abaixo do outro.
function caseCell(reading, base, threshold, coverage = false) {
  const label = base.key === 'stress' ? `Índice com EBITDA ${pct(base.drop_pct)} menor` : 'Índice depois';
  return el('div', { class: 'cpx-cell' }, [el('span', { class: 'cpx-label', text: label }),
    el('span', { class: 'cpx-value', text: reading.ratio === null ? `Sem ${coverage ? 'despesa' : 'dívida'}` : ratioText(reading.ratio, threshold) }),
    pill({ label: reading.within ? 'Dentro do limite' : coverage ? 'Abaixo do mínimo' : 'Acima do limite', tone: reading.within ? 'neutral' : 'warning' }, { size: 'sm' }),
    reading.within && reading.room !== null ? mutedText(`Folga de ${brl(reading.room)}${coverage ? ' de despesa' : ''}`, 'span') : null,
    !reading.within ? mutedText(`${brl(reading.room)} ${coverage ? 'de despesa além do que ele permite' : 'além do limite'}`, 'span') : null].filter(Boolean));
}

function todayText(reading, base, study) {
  const lead = base.key === 'stress' ? `Com o EBITDA ${pct(base.drop_pct)} menor (${brl(base.ebitda)}), sem contratar nada: ` : 'Hoje: ';
  if (reading.ratio === null) return `${lead}sem ${study.kind === 'coverage' ? 'despesa' : 'dívida'}, sem índice a comparar.`;
  const index = `${lead}${ratioText(reading.ratio, study.threshold)}. `, what = lower((study.debt ?? study.expense).name);
  if (!reading.within) return study.kind === 'coverage' ? `${index}Já está abaixo do mínimo, com ${brl(reading.room)} de ${what} além do que ele permite.` : `${index}Já passa do limite em ${brl(reading.room)} de ${what}.`;
  return Number(reading.room) === 0 ? `${index}Está exatamente no limite.` : `${index}O limite permite mais ${brl(reading.room)} de ${what}${study.months ? ' no período' : ''}.`;
}

const value = (label, text) => el('div', { class: 'cpx-cell' }, [el('span', { class: 'cpx-label', text: label }), el('span', { class: 'cpx-value', text })]);
function coverageResults(study, settled) {
  const row = (item) => el('li', { class: 'cpe-row cvp-row', 'data-testid': 'covenant-effect-row' }, [el('strong', { class: 'cpe-name', text: item.name }),
    ...(item.amount === null ? [el('div', { class: 'cpe-shares' }, mutedText(item.text, 'span'))]
      : [value('Juros da proposta no período', brl(item.amount)), value(`${capital(study.expense.name)} depois`, brl(item.expense_after)), ...item.cases.map((reading, index) => caseCell(reading, study.bases[index], study.threshold, true))])]);
  const left = !settled ? '' : study.declared.payoff_interest === null ? `Os juros de ${settled.operation} continuam na conta, porque não foram informados. ` : `Considera quitar ${settled.operation}, com ${brl(study.declared.payoff_interest)} de juros a menos. `;
  return [el('div', { class: 'cvp-today' }, study.today.map((reading, index) => el('p', { text: todayText(reading, study.bases[index], study) }))),
    el('ul', { class: 'cpe-rows', role: 'list' }, study.rows.map(row)),
    mutedText(`Soma os juros de ${COVERAGE_PERIODS[study.months]} a partir de ${formatDate(study.start_on)} ao período informado${study.rows.length > 1 ? ', uma proposta por vez' : ''}. ${left}${study.declared.cdi_pct === null ? '' : `CDI de ${pct(study.declared.cdi_pct)} ao ano, constante. `}`
      + 'Tarifas, tributos e rendimento do dinheiro em caixa ficam fora. Nada foi gravado, e a conformidade depende da medição e da revisão do período.')];
}

function results(study, settled) {
  const debt = lower(study.debt.name);
  const row = (item) => el('li', { class: 'cpe-row cvp-row', 'data-testid': 'covenant-effect-row' }, [el('strong', { class: 'cpe-name', text: item.name }),
    ...(item.amount === null ? [el('div', { class: 'cpe-shares' }, mutedText(NO_AMOUNT[item.reason], 'span'))]
      : [el('div', { class: 'cpx-cell' }, [el('span', { class: 'cpx-label', text: 'Valor da proposta' }), el('span', { class: 'cpx-value', text: brl(item.amount) })]),
        el('div', { class: 'cpx-cell' }, [el('span', { class: 'cpx-label', text: `${study.debt.name} depois` }), el('span', { class: 'cpx-value', text: brl(item.debt_after) })]),
        ...item.cases.map((reading, index) => caseCell(reading, study.bases[index], study.threshold))])]);
  const how = study.debt.net
    ? `A conta supõe que ${study.declared.payoff ? 'o que sobrar da quitação' : 'todo o valor'} sai do caixa. Dinheiro mantido em caixa não muda a dívida líquida.`
    : `O valor da proposta entra inteiro na ${debt}${study.declared.payoff ? ', e o saldo da operação quitada sai' : ''}.`;
  return [el('div', { class: 'cvp-today' }, study.today.map((reading, index) => el('p', { text: todayText(reading, study.bases[index], study) }))),
    el('ul', { class: 'cpe-rows', role: 'list' }, study.rows.map(row)),
    mutedText(`${settled ? `Considera quitar ${settled.operation} (${brl(settled.outstanding)}). ` : ''}${how}${study.rows.length > 1 ? ' Cada linha supõe contratar apenas aquela proposta.' : ''} Conta sobre os valores que você informou: nada foi gravado, e a conformidade depende da medição e da revisão do período.`)];
}

const decimalText = (amount) => Number(amount).toLocaleString('pt-BR', { maximumFractionDigits: 4 });
const nextMonthStart = () => { const now = new Date(); return new Date(Date.UTC(now.getFullYear(), now.getMonth() + 1, 1)).toISOString().slice(0, 10); };
/** O CDI mais recente lido do Banco Central. A leitura é por empresa; sem empresa, sem leitura ou defasada, a pessoa informa. */
async function observedCdi(ctx, rfq) {
  if (!rfq.legal_entity_id) return null;
  try {
    const { events } = await ctx.api(`economic-twin/events?${new URLSearchParams({ organization_id: ctx.organization.id, legal_entity_id: rfq.legal_entity_id })}`);
    const cdi = events.find((event) => event.kind === 'cdi');
    return cdi?.after && ['changed', 'steady'].includes(cdi.state) ? cdi.after : null;
  } catch { return null; }
}

/**
 * `id` e `summary` mudam quando a mesma conta aparece em outro lugar. Com `link`, a operação quitada é a escolhida lá (`link.payoff`),
 * e mudar a escolha limpa o resultado, que já não vale.
 */
export function covenantEffectPanel(ctx, rfq, proposals, { id = 'covenant-effect-panel', summary = 'Covenants: cada proposta contra o limite', link = null } = {}) {
  const box = el('div', { class: 'stack cpe-body cvp-body' });
  const org = encodeURIComponent(ctx.organization.id);
  const list = proposals.map((p) => ({ id: p.id, provider_name: p.provider_name || 'Instituição', amount: p.terms?.offered_amount, terms: p.terms ?? {}, currency: proposalCurrency(p) }));
  const inCdi = list.some((p) => p.terms.index === 'cdi');
  const load = async () => {
    box.replaceChildren(loading('Lendo os covenants…'));
    try {
      // Sem a carteira a conta continua valendo: só a escolha da operação a quitar deixa de aparecer, e a tela diz isso.
      const [board, entities, debts] = await Promise.all([ctx.api(`covenants?organization_id=${org}&format=board`), loadEntities(ctx), link ? null : ctx.api(`counterparties?organization_id=${org}`).catch(() => null)]);
      // A dívida que uma unidade contrata entra no índice da empresa dela: a cláusula da empresa também se compara aqui.
      const mine = rfq.legal_entity_id ?? null, parent = entities.byId.get(mine)?.parent_id ?? null;
      const owner = (item) => ((item.legal_entity_id ?? null) === mine ? null : item.legal_entity_id ? entityName(entities, item.legal_entity_id) : 'nível do grupo');
      const named = (item) => (owner(item) ? `${item.title} (${owner(item)})` : item.title);
      const own = board.items.filter((item) => !mine || !item.legal_entity_id || item.legal_entity_id === mine || item.legal_entity_id === parent);
      const clauses = own.filter(covered);
      const others = own.filter((item) => item.metric && !clauses.includes(item)), elsewhere = board.items.filter((item) => item.metric && !own.includes(item));
      const all = linkButton('Ver covenants', ctx.href('/finance/covenants.html'), { variant: 'secondary', size: 'sm' });
      const scope = [others.length ? `Fora desta conta, por não serem limite de dívida sobre EBITDA nem cobertura de juros: ${others.map(named).join('; ')}.` : null,
        elsewhere.length ? `Fora desta conta, por serem de outra empresa ou unidade: ${elsewhere.slice(0, ELSEWHERE_SHOWN).map(named).join('; ')}${elsewhere.length > ELSEWHERE_SHOWN ? ` e mais ${elsewhere.length - ELSEWHERE_SHOWN}` : ''}.` : null].filter(Boolean).join(' ');
      if (!clauses.length) return void box.replaceChildren(emptyState({ title: 'Nenhum limite de dívida ou de cobertura de juros registrado', text: scope || 'Registre a cláusula do contrato para ver as propostas contra o limite.', action: all }));
      const input = (name, placeholder) => el('input', { class: 'input', name, type: 'text', inputmode: 'decimal', autocomplete: 'off', placeholder });
      const clause = el('select', { name: 'clausula' }, clauses.map((item, index) => el('option', { value: String(index), text: `${named(item)}, ${limitText(item)}` })));
      const ebitda = input('ebitda', 'Ex.: 19.700.000,00'), debt = input('divida', 'Ex.: 41.300.000,00'), drop = input('queda', 'Ex.: 15'), expense = input('despesa', 'Ex.: 2.550.000,00'), saved = input('juros_quitada', 'Ex.: 180.000,00'), cdi = input('cdi', 'Ex.: 14,90');
      const months = el('select', { name: 'periodo' }, [el('option', { value: '', text: 'Escolha o período' }), ...Object.entries(COVERAGE_PERIODS).map(([key, text]) => el('option', { value: key, text: capital(text) }))]);
      const choice = link ? null : await payoffChoice(ctx, rfq, (debts?.operations ?? []).filter((o) => o.currency === 'BRL'));
      const settled = () => (link ? link.payoff : choice)?.chosen() ?? null;
      const cdiField = el('div', {}, field({ label: 'CDI (% ao ano)', control: cdi, optionalLabel: true, hint: 'Vale para as propostas em CDI. Sem ele, elas ficam sem conta.' }));
      let observed = null;
      const suggestCdi = () => (observed ??= observedCdi(ctx, rfq).then((found) => {
        if (!found || cdi.value.trim()) return;
        cdi.value = decimalText(found.value);
        cdiField.replaceChildren(field({ label: 'CDI (% ao ano)', control: cdi, optionalLabel: true, hint: `Último CDI lido do Banco Central, de ${formatDate(found.date)}. Troque se a sua hipótese for outra.` }));
      }));
      const fields = el('div', { class: 'field-grid span-2 cvp-form' }), how = el('p', { class: 'muted' }), about = el('div', { class: 'cvp-clause' }), out = el('div', { class: 'stack', 'aria-live': 'polite' }), error = el('p', { class: 'field-error', role: 'alert', hidden: true });
      const chosen = () => clauses[Number(clause.value)], fall = field({ label: 'Queda do EBITDA (%)', control: drop, optionalLabel: true });
      const describe = () => {
        const item = chosen(), coverage = isCoverage(item), name = capital(covered(item).name);
        // O valor é sempre o de quem calcula; a carteira só mostra o que já tem e preenche a pedido.
        const known = coverage ? null : registeredDebt(ctx, { entity: item.legal_entity_id ?? null, on: cutoffToday(), limit: debtOfClause(facts(item), item.title), onUse: (found) => {
          debt.value = Number(found.debt).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
          (ebitda.value.trim() ? debt : ebitda).focus();
        } });
        fields.replaceChildren(...(coverage
          ? [field({ label: 'EBITDA do período (R$)', control: ebitda }), field({ label: `${name} do período (R$)`, control: expense }), field({ label: 'Período dos dois valores', control: months, hint: 'O mesmo da apuração no contrato. Os juros de cada proposta são somados na mesma quantidade de meses.' }),
            ...(inCdi ? [cdiField] : []), choice?.node, field({ label: 'Juros da operação quitada no período (R$)', control: saved, optionalLabel: true, hint: 'Só se a contratação quitar uma operação.' }), fall]
          : [field({ label: 'EBITDA (R$)', control: ebitda }), field({ label: `${name} hoje (R$)`, control: debt }), el('div', { class: 'span-2' }, known), fall, choice?.node]).filter(Boolean));
        how.textContent = coverage ? 'Informe os valores com a definição do contrato.' : 'Informe os dois valores do mesmo período, com a definição do contrato.';
        if (coverage && inCdi) suggestCdi();
        about.replaceChildren(el('p', { class: 'cpx-note muted' }, textSpan([whose(item, { mine, parent, name: owner(item) }), item.source_clause ? `${item.source_clause}.` : `Limite: ${limitText(item)}.`,
          item.last ? `Última medição: ${covenantValue(item.last.value, item)}, período até ${formatDate(item.last.period_end)}.` : 'Ainda sem medição registrada.',
          item.status === 'waived' && item.waiver_until ? `Exceção vigente até ${formatDate(item.waiver_until)}.` : null].filter(Boolean).join(' '))),
          item.last ? recordLink(ctx, 'covenant', item.last.period_id, 'Ver a medição e a origem dos valores') : recordLink(ctx, 'covenant', item.period_id, 'Abrir a cláusula'));
        error.hidden = true;
        out.replaceChildren();
      };
      // Entre dívida e cobertura o EBITDA pode ser de outro período: a troca pede o valor de novo.
      let shown = isCoverage(chosen());
      clause.addEventListener('change', () => { if (isCoverage(chosen()) !== shown) ebitda.value = ''; shown = isCoverage(chosen()); describe(); });
      const form = el('form', { class: 'field-grid cvp-form', novalidate: true, 'data-draft': 'false', 'aria-label': 'Propostas contra o limite do covenant' }, [
        clauses.length > 1 ? el('div', { class: 'span-2' }, field({ label: 'Cláusula', control: clause, hint: 'Confira cada uma: a definição de EBITDA, de dívida e de despesa pode mudar entre contratos.' })) : null,
        fields,
        el('div', { class: 'span-2' }, [error, button('Calcular', { type: 'submit' })])].filter(Boolean));
      const refuse = (text, control) => { out.replaceChildren(); error.textContent = text; error.hidden = false; control.focus(); };
      const inRange = (amount) => amount >= 0 && amount < 1e13;
      const debtStudy = (item, common) => {
        const name = lower(debtLimit(facts(item), item.title).name), today = moneyInput(debt.value);
        if (!inRange(today)) return refuse(`Informe a ${name} em reais. Use zero se não houver.`, debt);
        return covenantWithProposals({ ...common, debt: today.toFixed(2), payoff: settled()?.outstanding ?? null });
      };
      const coverageStudy = (item, common) => {
        const name = lower(coverageLimit(facts(item), item.title).name), today = moneyInput(expense.value), less = saved.value.trim() ? moneyInput(saved.value) : null, rate = cdi.value.trim() ? moneyInput(cdi.value.replace('%', '')) : null;
        if (!inRange(today)) return refuse(`Informe a ${name} do período em reais. Use zero se não houver.`, expense);
        if (!months.value) return refuse('Escolha o período dos valores informados.', months);
        if (rate !== null && !validCdi(rate)) return refuse('Informe o CDI ao ano, maior que zero e até 100%.', cdi);
        if (less !== null && !inRange(less)) return refuse('Informe os juros da operação quitada em reais, ou deixe em branco.', saved);
        if (less !== null && !settled()) return refuse(link ? 'Escolha acima a operação que esta contratação quita, ou deixe os juros em branco.' : 'Escolha a operação que a contratação quita, ou deixe os juros em branco.', saved);
        if (less !== null && less > today) return refuse(`Os juros da operação quitada não podem passar da ${name} informada.`, saved);
        return coverageWithProposals({ ...common, expense: today.toFixed(2), months: Number(months.value), startOn: nextMonthStart(), cdiPct: inCdi ? rate : null, payoffInterest: less === null ? null : less.toFixed(2) });
      };
      onSubmit(form, (event) => {
        event.preventDefault();
        error.hidden = true;
        const item = chosen(), coverage = isCoverage(item), profit = moneyInput(ebitda.value), dropPct = drop.value.trim() ? moneyInput(drop.value.replace('%', '')) : null;
        if (!(profit > 0 && profit < 1e13)) return refuse('Informe o EBITDA em reais, maior que zero.', ebitda);
        if (dropPct !== null && !validEbitdaDrop(dropPct)) return refuse('A queda do EBITDA vai de 0,01% a 99,99%.', drop);
        const study = (coverage ? coverageStudy : debtStudy)(item, { facts: facts(item), title: item.title, ebitda: profit.toFixed(2), ebitdaDropPct: dropPct, proposals: list });
        if (!study) return;
        if (!study.ok) return refuse('Não foi possível fazer a conta com estes valores.', ebitda);
        // O dossiê da análise cita a última conta de cada cláusula nesta sessão, com as premissas dela.
        ((ctx.covenantStudies ??= {})[rfq.id] ??= {})[item.obligation_id] = { study, title: named(item), limit: limitText(item), settled: settled()?.operation ?? null };
        out.replaceChildren(...(coverage ? coverageResults : results)(study, settled()), ...(link && !link.payoff ? [mutedText(UNREAD)] : []));
      });
      describe();
      if (link) link.changed = () => out.replaceChildren();
      box.replaceChildren(...[about, how, form, out,
        debts || link ? null : mutedText(UNREAD), scope ? mutedText(scope) : null].filter(Boolean));
    } catch (error) { box.replaceChildren(errorState({ title: 'Não foi possível ler os covenants', error, onRetry: load })); }
  };
  load();
  return el('details', { id }, [el('summary', { text: summary }), box]);
}
