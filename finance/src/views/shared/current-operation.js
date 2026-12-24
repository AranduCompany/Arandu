// A operação em vigor que uma solicitação de crédito quer substituir: vem do contrato de origem gravado no evento da
// solicitação e do que a carteira registra hoje. É referência para quem compara; não entra na matriz, nos pesos nem em conta.
import { el, formatDate, moneyIn } from '../../core.js';
import { card, linkButton, mutedText } from '../../ui.js';
import { operationRows } from '../../../../lib/finance/portfolio-view.mjs';
import { definitionList, recordButton } from '../context-panel.js';
import { rateText } from '../portfolio-shared.js';

const origins = new WeakMap(), operations = new WeakMap();
const once = (map, key, read) => { if (!map.has(key)) map.set(key, read().catch((error) => { map.delete(key); throw error; })); return map.get(key); };

/** Contrato de origem gravado no evento mais recente; nada é inferido por título ou instituição. */
export function originContractId(events = []) {
  const row = events.find((event) => event.event_type === 'rfq_created_from_contract' && event.metadata?.contract_id);
  return row ? row.metadata.contract_id : null;
}
export const readOrigin = (ctx, rfq) => once(origins, rfq, async () => {
  const { rows = [] } = await ctx.api(`events?organization_id=${ctx.orgId}&entity_type=rfq&entity_id=${encodeURIComponent(rfq.id)}`);
  return originContractId(rows);
});

/** Operações ativas da carteira ligadas ao contrato de origem, com o último saldo e a próxima parcela registrada. */
export const readCurrentOperations = (ctx, rfq) => once(operations, rfq, async () => {
  const contractId = await readOrigin(ctx, rfq);
  if (!contractId) return { contractId: null, rows: [] };
  const result = await ctx.api(`portfolio?organization_id=${ctx.orgId}`);
  const flows = new Map((result.debt_schedule?.items ?? []).filter((item) => item.status === 'available').map((item) => [item.facility_id, item.cashflows ?? []]));
  return { contractId, rows: operationRows({ facilities: result.facilities ?? [], balances: result.balances ?? [] }).filter((row) => row.active && row.facility.contract_id === contractId).map((row) => ({ ...row, next: flows.get(row.id)?.[0] ?? null })) };
});

const value = (main, note = null) => el('span', { class: 'current-operation-value' }, [el('strong', { text: main }), note ? mutedText(note, 'span') : null].filter(Boolean));
const facts = ({ facility, last, outstanding, next }) => definitionList([
  ['Saldo devedor', outstanding === null ? value('Sem saldo registrado') : value(moneyIn(outstanding, facility.currency), `em ${formatDate(last.as_of)}`)],
  ['Taxa', value(rateText(facility) ?? 'Não informada')],
  ['Próxima parcela', next ? value(moneyIn(next.principal, facility.currency), `de principal em ${formatDate(next.due_on)}`) : value('Sem parcela registrada')],
  ['Vencimento final', value(facility.maturity_on ? formatDate(facility.maturity_on) : 'Não informado')]
]);

/** Cartão acima da matriz. Sem contrato de origem não há cartão; falha de leitura é dita, porque a referência faz falta. */
export function currentOperationCard(ctx, rfq, proposals) {
  const slot = el('div', { class: 'current-operation-slot' });
  readCurrentOperations(ctx, rfq).then(({ contractId, rows }) => {
    if (!contractId) { slot.remove(); return; }
    const cash = (row) => (row.facility.currency === 'BRL' && row.facility.legal_entity_id && proposals.length
      ? linkButton('Ver o caixa quitando esta operação', ctx.href(`/finance/economic-impact.html?${new URLSearchParams({ entidade: row.facility.legal_entity_id, propostas: proposals.slice(0, 3).map((item) => item.id).join(','), quita: row.id })}`), { size: 'sm', variant: 'secondary' }) : null);
    slot.replaceChildren(card({ className: 'current-operation', title: rows.length > 1 ? 'Operações em vigor' : 'Operação em vigor', subtitle: 'O que a empresa tem hoje, para ler ao lado das propostas. Não entra na matriz nem nos pesos.',
      body: rows.length ? rows.map((row) => el('section', { class: 'current-operation-row', 'aria-label': row.facility.name }, [
        el('h4', { text: [row.facility.name, row.facility.provider_name].filter(Boolean).join(' · ') }), facts(row),
        el('div', { class: 'context-links' }, [cash(row), recordButton(ctx, 'operacao', row.id, 'Abrir a operação')].filter(Boolean))
      ])) : [mutedText('O contrato de origem não tem operação ativa na carteira. Sem ela, não há saldo nem taxa atual para comparar.'), recordButton(ctx, 'contrato', contractId, 'Abrir contrato')] }));
  }).catch(() => slot.replaceChildren(el('p', { class: 'callout callout-warning compact', role: 'status', text: 'Não foi possível ler a operação em vigor. A comparação das propostas segue abaixo.' })));
  return slot;
}
