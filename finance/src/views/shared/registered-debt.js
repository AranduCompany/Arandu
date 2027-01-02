// A dívida que já está na carteira, ao lado do campo que pede a dívida de um índice. Mostra a soma, de quando são os saldos e o que falta;
// só leva o valor ao campo quando a pessoa pede e a soma está completa. A definição de dívida continua sendo a do contrato.
import { el, formatDate, moneyIn, plural, textSpan } from '../../core.js';
import { button, field, linkButton, mutedText } from '../../ui.js';
import { moneyInput } from '../../../../lib/finance/money-input.mjs';
import { operationActionHref, portfolioHref } from '../../../../lib/finance/intent-actions.mjs';
import { repeatedBrief } from '../../../../lib/finance/repeated-debt-copy.mjs';
import { balanceDatesText, debtForIndex, missingGroups, outsideTexts, refusedText, registryOf } from '../../../../lib/finance/registered-debt.mjs';

const MISSING_SHOWN = 5;
const doubled = (registry) => registry.operations.filter((row) => row.repeats && Number(row.amount));
const twice = (registry) => { const rows = doubled(registry); return rows.length ? `, com ${plural(rows.length, 'operação que parece repetida', 'operações que parecem repetidas')} (${rows.map((row) => moneyIn(row.amount, row.currency)).join(' e ')})` : ''; };
const typed = (control, decimals) => { const value = moneyInput(control.value); return Number.isFinite(value) && value >= 0 && value < 1e13 ? value.toFixed(decimals) : null; };

/**
 * @param {{ entity:string|null, on:string, limit:{net:boolean, part:string, said:string}, onUse:(found:{debt:string, provenance:string}) => void }} options
 *   `clause`: falso quando o campo não responde a uma cláusula (Perfil financeiro). `entity`: empresa ou unidade da cláusula; nulo = cláusula do grupo. `on`: data da dívida. `limit`: a dívida de que a cláusula fala (debtOfClause).
 */
export function registeredDebt(ctx, { entity, on, limit, onUse, clause = true }) {
  const { net, part, said } = limit, some = { usd: ' em dólar', foreign: ' em moeda estrangeira' }[part] ?? '';
  const box = el('div', { class: 'reg-debt', 'data-testid': 'registered-debt' });
  const ask = button(`Ver a dívida registrada em ${formatDate(on)}`, { size: 'sm', variant: 'ghost', iconName: 'search', onClick: load });
  box.replaceChildren(ask);

  async function load() {
    ask.disabled = true;
    box.replaceChildren(el('p', { role: 'status', text: 'Lendo os saldos da carteira…' }));
    try {
      const { registry } = await ctx.api(`registered-debt?${new URLSearchParams({ organization_id: ctx.organization.id, on, ...(entity ? { legal_entity_id: entity } : {}) })}`);
      box.replaceChildren(...show(registryOf(registry, part)));
    } catch {
      ask.disabled = false;
      box.replaceChildren(el('p', { role: 'alert', text: 'Não foi possível ler os saldos da carteira agora.' }), button('Tentar de novo', { size: 'sm', onClick: load }));
    }
  }

  function show(registry) {
    const link = (row) => el('a', { href: ctx.href(`/finance/portfolio.html#facility-${row.facility_id}`), text: row.operation });
    if (registry.status === 'none') return [el('p', { role: 'status', text: `Nenhuma operação${some} registrada era devida em ${formatDate(on)}.` }), ...outsideTexts(registry, { clause }).map((text) => mutedText(text))];
    const total = registry.currencies.map((row) => `${moneyIn(row.total, row.currency) ?? row.total} em ${plural(row.operations, 'operação', 'operações')}`).join(' e ');
    const complete = registry.status === 'complete';
    const nodes = [total ? el('p', { role: 'status' }, [el('strong', { text: total }), textSpan(` ${complete ? 'na carteira' : 'com saldo na carteira, ainda incompleto'}. ${balanceDatesText(registry) ?? ''}`.trimEnd())])
      : el('p', { role: 'status' }, el('strong', { text: `Nenhum saldo registrado até ${formatDate(on)}.` }))];
    if (registry.missing.length) {
      const groups = missingGroups(registry.missing, on), rest = groups.slice(MISSING_SHOWN).reduce((n, { rows }) => n + rows.length, 0);
      const names = (rows) => { const shown = rows.slice(0, MISSING_SHOWN), more = rows.length - shown.length;
        return [...shown.flatMap((row, i) => [...(i ? [i === shown.length - 1 && !more ? ' e ' : ', '] : []), link(row)]), ...(more ? [` e mais ${more}`] : [])]; };
      nodes.push(el('p', { text: `Para completar esta soma, falta resolver ${plural(registry.missing.length, 'operação', 'operações')}:` }),
        el('ul', { class: 'impact-list', role: 'list' }, [...groups.slice(0, MISSING_SHOWN).map(({ text, rows }) => el('li', {}, el('span', {}, [...names(rows), `. ${text}`]))), ...(rest > 0 ? [el('li', { text: `Mais ${rest}.` })] : [])]));
      if (ctx.can('edit_profile')) nodes.push(linkButton(`Registrar saldos de ${formatDate(on)}`, ctx.href(`${portfolioHref(entity, 'atualizar-saldos')}&em=${on}`), { size: 'sm' }));
    } else if (!registry.movements_read) nodes.push(mutedText('Não foi possível conferir se houve pagamento depois dos saldos. Tente de novo antes de usar a soma.'));
    // Não impede o uso: só a pessoa sabe se são dívidas diferentes. A dúvida vem antes do botão e segue na origem do valor.
    for (const row of doubled(registry)) nodes.push(el('p', { 'data-testid': 'registered-debt-repeated' }, [textSpan(`${repeatedBrief({ ...row, outstanding: row.amount, first: row.repeats }, 'nesta soma')} `),
      ctx.can('edit_profile') ? el('a', { href: ctx.href(operationActionHref('comparar-operacao', row.facility_id)), text: 'Comparar registros', 'aria-label': `Comparar registros: ${row.operation}` }) : link(row)]));
    if (part === 'part') nodes.push(el('p', { text: `A cláusula fala de “${said}”, e esta soma é de toda a dívida registrada. Informe no campo só a parte que a cláusula conta.` }));
    else if (complete) nodes.push(...use(registry));
    if (some) nodes.push(mutedText(`Só as operações${some}, como diz a cláusula.`));
    if (registry.operations.length) nodes.push(el('details', { class: 'eco-details' }, [el('summary', { text: `Ver ${plural(registry.operations.length, 'operação somada', 'operações somadas')}` }),
      el('ul', { class: 'context-amounts', role: 'list' }, registry.operations.map((row) => el('li', {}, [link(row), el('strong', { text: moneyIn(row.amount, row.currency) ?? row.amount }), mutedText(`Saldo de ${formatDate(row.balance_as_of)}`, 'span')])))]));
    nodes.push(...outsideTexts(registry, { clause }).map((text) => mutedText(text)));
    return nodes;
  }

  /** O que só a pessoa sabe: a cotação do dólar e o caixa a descontar. */
  function use(registry) {
    const usd = registry.currencies.some((row) => row.currency === 'USD' && Number(row.total) > 0);
    // Sem `name`: são da referência, não hipóteses do formulário em volta. Enter usa o valor, em vez de enviar esse formulário.
    const input = (placeholder) => el('input', { class: 'input', type: 'text', inputmode: 'decimal', autocomplete: 'off', placeholder });
    const rate = usd ? input('Ex.: 5,4321') : null, cash = net ? input('Ex.: 1.200.000,00') : null;
    const error = el('p', { class: 'field-error', role: 'alert', hidden: true });
    const go = button(net ? 'Usar a dívida menos o caixa' : 'Usar esta dívida', { size: 'sm', onClick: () => {
      const found = debtForIndex({ registry, net, cash: cash && typed(cash, 2), usdRate: rate && typed(rate, 6) });
      error.hidden = found.ok;
      if (!found.ok) { error.textContent = refusedText(found.reason); (found.reason === 'rate_missing' ? rate : cash)?.focus(); return; }
      const quote = rate ? `, com o dólar a R$ ${rate.value.trim()}` : '';
      const provenance = `${moneyIn(found.gross, 'BRL')} de saldos registrados na carteira em ${plural(registry.operations.length, 'operação', 'operações')}${some} até ${formatDate(on)}${twice(registry)}${quote}${found.cash === null ? '' : `, menos ${moneyIn(found.cash, 'BRL')} de caixa informado`}`;
      // Valor levado: a referência encolhe para uma linha, e o resultado da conta fica à vista.
      const open = [...box.childNodes];
      box.replaceChildren(el('p', { role: 'status', text: `Valor levado ao campo: ${provenance}.` }), button('Rever os saldos', { size: 'sm', variant: 'ghost', onClick: () => box.replaceChildren(...open) }));
      onUse({ debt: found.debt, provenance });
    } });
    for (const control of [rate, cash]) control?.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); go.click(); } });
    const fields = [rate && field({ label: `Dólar em ${formatDate(on)} (R$ por US$)`, control: rate }), cash && field({ label: 'Caixa a descontar, na mesma data (R$)', control: cash })].filter(Boolean);
    return [...(fields.length ? [el('div', { class: 'reg-debt-fields' }, fields)] : []), error, go, mutedText(clause ? 'Confira se a cláusula define dívida do mesmo jeito: juros já incorridos, garantias e outras obrigações podem entrar nela.' : 'É a soma dos saldos registrados. Confira se falta dívida que não está na carteira e se todas estas operações são bancárias.')];
  }
  return box;
}

/** A mesma referência para a cláusula escolhida numa lista: troca com ela e some quando a cláusula não é de dívida ou falta a data.
 * O valor trazido é da dívida daquela cláusula: trocar para outra o tira do campo. O que a pessoa digitou fica.
 * @param {{ title:HTMLSelectElement, control:HTMLInputElement, clauses:() => {title:string, debt?:object|null}[]|null|undefined, on:string|null, next?:HTMLInputElement }} options
 *   `title`: a escolha, com o `title` da cláusula como valor; `debt`: debtOfClause; `next`: campo que recebe o foco se ainda estiver vazio */
export function clauseDebtField(ctx, { title, control, clauses, on, next = null }) {
  const node = el('div', { class: 'impact-wide', hidden: true });
  let shown = null, brought = null;
  const put = (value) => { control.value = value; control.dispatchEvent(new Event('input', { bubbles: true })); };
  function refresh() {
    const debt = (on && clauses()?.find((row) => row.title === title.value)?.debt) || null;
    if (debt && shown && ['net', 'part', 'said', 'entity'].every((key) => debt[key] === shown[key])) return;
    if (brought !== null && control.value === brought) put('');
    shown = debt; brought = null;
    node.hidden = !debt;
    node.replaceChildren(...(debt ? [registeredDebt(ctx, { entity: debt.entity, on, limit: debt, onUse: (found) => {
      brought = Number(found.debt).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
      put(brought);
      (next && !next.value.trim() ? next : control).focus();
    } })] : []));
  }
  title.addEventListener('change', refresh);
  refresh();
  return { node, refresh };
}
