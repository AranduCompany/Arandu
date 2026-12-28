// Operações que ficaram fora da conta de um cenário (ARA-51): nome, motivo e o passo que resolve, ao lado do resultado. Sem isso, um
// efeito calculado só com parte da dívida passaria pelo efeito inteiro.
import { cutoffToday, el, textSpan } from '../core.js';
import { linkButton } from '../ui.js';
import { dataStep } from '../../../lib/finance/resolution-queue.mjs';
import { portfolioHref } from '../../../lib/finance/intent-actions.mjs';

const BATCH = { balance: ['Atualizar saldos', 'atualizar-saldos'], schedule_missing: ['Registrar cronogramas', 'registrar-cronogramas'] };

const LIST = new Intl.ListFormat('pt-BR', { type: 'conjunction' });

/** Passos de quem falta. Completar só faz sentido na leitura de hoje: numa data passada, o que faltava pode já existir. */
function steps(ctx, rows, asOf) {
  const wanted = rows[0].steps;
  if (asOf !== cutoffToday() || !wanted.length || rows.some((row) => !row.facility_id)) return [];
  const edits = Boolean(ctx.can?.('edit_profile')), keys = edits ? wanted : wanted.slice(0, 1);
  const link = (key, row, many) => { const step = dataStep(key, row, null, edits); return linkButton(many ? row.operation : step.verb, ctx.href(step.href), { size: 'sm', attrs: { 'aria-label': `${step.verb}: ${row.operation}` } }); };
  if (rows.length === 1) return [el('div', { class: 'outside-steps' }, keys.map((key) => link(key, rows[0], false)))];
  // Mesmo motivo em várias operações: o passo é dito uma vez e cada botão traz o nome da operação.
  return keys.map((key) => el('div', { class: 'outside-steps' }, [el('span', { class: 'muted small', text: `${dataStep(key, rows[0], null, edits).verb}:` }), ...rows.map((row) => link(key, row, true))]));
}

/** @param {{channel:string,operation:string,text:string,steps:string[],facility_id:string|null,contract_id:string|null}[]} rows
 *  `factor`: diz de qual fator cada operação saiu, quando a conta junta vários. */
export function outsideOperations(ctx, rows, { asOf, entity, factor = false, id = 'scenario-outside' }) {
  if (!rows?.length) return null;
  const groups = [...rows.reduce((map, row) => {
    const key = JSON.stringify([row.channel, row.text, row.steps]);
    return map.set(key, [...(map.get(key) ?? []), row]);
  }, new Map()).values()];
  const batch = asOf === cutoffToday() && ctx.can?.('edit_profile') ? Object.entries(BATCH).filter(([step]) => rows.filter((row) => row.steps.includes(step)).length > 1).map(([, [label, action]]) => linkButton(label, ctx.href(portfolioHref(entity, action)), { variant: 'secondary', size: 'sm' })) : [];
  const one = rows.length === 1, count = one ? '1 operação' : `${rows.length} operações`;
  const title = rows.some((row) => row.partial) ? `${count} ${one ? 'não entrou' : 'não entraram'} por inteiro nesta conta` : `${count} ${one ? 'ficou' : 'ficaram'} fora desta conta`;
  return el('section', { class: 'eco-block', 'aria-labelledby': id, 'data-testid': 'scenario-outside' }, [
    el('header', { class: 'eco-block-head' }, el('h4', { id, text: title })),
    el('ul', { class: 'impact-list', role: 'list' }, groups.map((group) => el('li', {}, [
      el('p', {}, [el('strong', { text: LIST.format(group.map((row) => row.operation)) }), textSpan(` · ${factor ? `${group[0].channel} · ` : ''}${group[0].text}`)]), ...steps(ctx, group, asOf)
    ]))),
    batch.length ? el('div', { class: 'outside-steps' }, batch) : null
  ].filter(Boolean));
}
