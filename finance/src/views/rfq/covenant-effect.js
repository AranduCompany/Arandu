// Propostas contra o limite de dívida de um covenant. Lê as cláusulas só ao abrir; EBITDA e dívida são os que a pessoa informa, e a conta
// é a de lib/finance/covenant-proposals.mjs. Mostra fatos na ordem das propostas, sem destacar nem sugerir nenhuma. Nada é gravado.
import { el, formatDate, moneyIn, plural, textSpan } from '../../core.js';
import { button, emptyState, errorState, field, linkButton, loading, mutedText, onSubmit, pill } from '../../ui.js';
import { payoffChoice } from './payoff-choice.js';
import { proposalCurrency } from '../../../../lib/finance/comparison-context.mjs';
import { moneyInput } from '../../../../lib/finance/money-input.mjs';
import { covenantWithProposals, debtLimit, validEbitdaDrop } from '../../../../lib/finance/covenant-proposals.mjs';
import { OPERATORS } from '../../../../lib/finance/covenants.mjs';
import { covenantValue } from '../record/covenant-shared.js';
import { recordLink } from '../context-panel.js';

const UNREAD = 'As operações atuais não puderam ser lidas agora: a conta trata a contratação como dívida nova.';
const NO_AMOUNT = { amount_missing: 'Sem o valor da proposta não há conta.', other_currency: 'Proposta em outra moeda: sem conta em reais.', currency_missing: 'Proposta sem moeda informada: sem conta.' };
const facts = (item) => ({ metric: item.metric, operator: item.operator, threshold: item.threshold, unit: item.unit, currency: item.currency });
const limitText = (item) => `${OPERATORS[item.operator]} ${covenantValue(item.threshold, item)}`;
const lower = (text) => text.charAt(0).toLocaleLowerCase('pt-BR') + text.slice(1);
const pct = (value) => `${value.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`;
const brl = (value) => moneyIn(String(value).replace('-', ''), 'BRL');
/** Duas casas bastam para ler, menos quando o arredondamento faria um índice acima do limite parecer igual a ele. */
export function indexText(ratio, threshold) {
  const short = Math.round(Number(ratio) * 100) / 100;
  return covenantValue(short === Number(threshold) ? ratio : short, { unit: 'ratio' });
}

function caseCell(reading, base, threshold) {
  const label = base.key === 'stress' ? `Índice com EBITDA ${pct(base.drop_pct)} menor` : 'Índice depois';
  return el('div', { class: 'cpx-cell' }, [el('span', { class: 'cpx-label', text: label }),
    el('span', { class: 'cpx-value', text: reading.ratio === null ? 'Sem dívida' : indexText(reading.ratio, threshold) }),
    pill({ label: reading.within ? 'Dentro do limite' : 'Acima do limite', tone: reading.within ? 'neutral' : 'warning' }, { size: 'sm' }),
    reading.within && reading.room !== null ? mutedText(`Folga de ${brl(reading.room)}`, 'span') : null,
    !reading.within ? mutedText(`${brl(reading.room)} além do limite`, 'span') : null].filter(Boolean));
}

function todayText(reading, base, study) {
  const lead = base.key === 'stress' ? `Com o EBITDA ${pct(base.drop_pct)} menor (${brl(base.ebitda)}), sem contratar nada: ` : 'Hoje: ';
  if (reading.ratio === null) return `${lead}sem dívida, sem índice a comparar.`;
  const index = `${lead}${indexText(reading.ratio, study.threshold)}. `;
  if (!reading.within) return `${index}Já passa do limite em ${brl(reading.room)} de ${lower(study.debt.name)}.`;
  return Number(reading.room) === 0 ? `${index}Está exatamente no limite.` : `${index}O limite permite mais ${brl(reading.room)} de ${lower(study.debt.name)}.`;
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

/**
 * `id` e `summary` mudam quando a mesma conta aparece em outro lugar. Com `link`, a operação quitada é a escolhida lá (`link.payoff`),
 * e mudar a escolha limpa o resultado, que já não vale.
 */
export function covenantEffectPanel(ctx, rfq, proposals, { id = 'covenant-effect-panel', summary = 'Covenants: cada proposta contra o limite de dívida', link = null } = {}) {
  const box = el('div', { class: 'stack cpe-body cvp-body' });
  const org = encodeURIComponent(ctx.organization.id);
  const list = proposals.map((p) => ({ id: p.id, provider_name: p.provider_name || 'Instituição', amount: p.terms?.offered_amount, currency: proposalCurrency(p) }));
  const load = async () => {
    box.replaceChildren(loading('Lendo os covenants…'));
    try {
      // Sem a carteira a conta continua valendo: só a escolha da operação a quitar deixa de aparecer, e a tela diz isso.
      const [board, debts] = await Promise.all([ctx.api(`covenants?organization_id=${org}&format=board`), link ? null : ctx.api(`counterparties?organization_id=${org}`).catch(() => null)]);
      const own = board.items.filter((item) => !rfq.legal_entity_id || !item.legal_entity_id || item.legal_entity_id === rfq.legal_entity_id);
      const clauses = own.filter((item) => debtLimit(facts(item), item.title));
      const others = own.filter((item) => item.metric && !clauses.includes(item)), elsewhere = board.items.length - own.length;
      const all = linkButton('Ver covenants', ctx.href('/finance/covenants.html'), { variant: 'secondary', size: 'sm' });
      const scope = [others.length ? `Fora desta conta, por não limitarem dívida sobre EBITDA: ${others.map((item) => item.title).join('; ')}.` : null,
        elsewhere ? `${plural(elsewhere, 'cláusula é', 'cláusulas são')} de outra entidade.` : null].filter(Boolean).join(' ');
      if (!clauses.length) return void box.replaceChildren(emptyState({ title: 'Nenhum limite de dívida sobre EBITDA registrado', text: scope || 'Registre a cláusula do contrato para ver as propostas contra o limite.', action: all }));
      const input = (name, placeholder) => el('input', { class: 'input', name, type: 'text', inputmode: 'decimal', autocomplete: 'off', placeholder });
      const clause = el('select', { name: 'clausula' }, clauses.map((item, index) => el('option', { value: String(index), text: `${item.title}, ${limitText(item)}` })));
      const ebitda = input('ebitda', 'Ex.: 19.700.000,00'), debt = input('divida', 'Ex.: 41.300.000,00'), drop = input('queda', 'Ex.: 15');
      const choice = link ? null : await payoffChoice(ctx, rfq, (debts?.operations ?? []).filter((o) => o.currency === 'BRL'));
      const settled = () => (link ? link.payoff : choice)?.chosen() ?? null;
      const debtField = el('div'), about = el('div', { class: 'cvp-clause' }), out = el('div', { class: 'stack', 'aria-live': 'polite' }), error = el('p', { class: 'field-error', role: 'alert', hidden: true });
      const chosen = () => clauses[Number(clause.value)];
      const describe = () => {
        const item = chosen(), name = debtLimit(facts(item), item.title).name;
        debtField.replaceChildren(field({ label: `${name} hoje (R$)`, control: debt }));
        about.replaceChildren(el('p', { class: 'cpx-note muted' }, textSpan([item.source_clause ? `${item.source_clause}.` : `Limite: ${limitText(item)}.`,
          item.last ? `Última medição: ${covenantValue(item.last.value, item)}, período até ${formatDate(item.last.period_end)}.` : 'Ainda sem medição registrada.'].join(' '))),
          item.last ? recordLink(ctx, 'covenant', item.last.period_id, 'Ver a medição e a origem dos valores') : recordLink(ctx, 'covenant', item.period_id, 'Abrir a cláusula'));
        out.replaceChildren();
      };
      clause.addEventListener('change', describe);
      const form = el('form', { class: 'field-grid cvp-form', novalidate: true, 'aria-label': 'Propostas contra o limite do covenant' }, [
        clauses.length > 1 ? el('div', { class: 'span-2' }, field({ label: 'Cláusula', control: clause, hint: 'Confira cada uma: a definição de EBITDA e de dívida pode mudar entre contratos.' })) : null,
        field({ label: 'EBITDA (R$)', control: ebitda }), debtField,
        field({ label: 'Queda do EBITDA (%)', control: drop, optionalLabel: true }),
        choice?.node,
        el('div', { class: 'span-2' }, [error, button('Calcular', { type: 'submit' })])].filter(Boolean));
      const refuse = (text, control) => { out.replaceChildren(); error.textContent = text; error.hidden = false; control.focus(); };
      onSubmit(form, (event) => {
        event.preventDefault();
        error.hidden = true;
        const item = chosen(), name = lower(debtLimit(facts(item), item.title).name);
        const values = [moneyInput(ebitda.value), moneyInput(debt.value)], fall = drop.value.trim() ? moneyInput(drop.value.replace('%', '')) : null;
        if (!(values[0] > 0 && values[0] < 1e13)) return refuse('Informe o EBITDA em reais, maior que zero.', ebitda);
        if (!(values[1] >= 0 && values[1] < 1e13)) return refuse(`Informe a ${name} em reais. Use zero se não houver.`, debt);
        if (fall !== null && !validEbitdaDrop(fall)) return refuse('A queda do EBITDA vai de 0,01% a 99,99%.', drop);
        const study = covenantWithProposals({ facts: facts(item), title: item.title, ebitda: values[0].toFixed(2), debt: values[1].toFixed(2), ebitdaDropPct: fall, proposals: list,
          payoff: settled()?.outstanding ?? null });
        if (!study.ok) return refuse('Não foi possível fazer a conta com estes valores.', ebitda);
        out.replaceChildren(...results(study, settled()), ...(link && !link.payoff ? [mutedText(UNREAD)] : []));
      });
      describe();
      if (link) link.changed = () => out.replaceChildren();
      box.replaceChildren(...[about, mutedText('Informe os dois valores do mesmo período, com a definição do contrato.'), form, out,
        debts || link ? null : mutedText(UNREAD), scope ? mutedText(scope) : null].filter(Boolean));
    } catch (error) { box.replaceChildren(errorState({ title: 'Não foi possível ler os covenants', error, onRetry: load })); }
  };
  load();
  return el('details', { id }, [el('summary', { text: summary }), box]);
}
