// Qual operação atual a contratação quita. Quando a solicitação nasceu de um contrato e a carteira tem uma única operação dele com
// saldo, ela vem marcada, e a tela diz por quê; a pessoa pode trocar. Nada é inferido por título, instituição ou valor.
import { el, moneyIn } from '../../core.js';
import { field } from '../../ui.js';
import { readOrigin } from '../shared/current-operation.js';

/** @returns {Promise<{node:HTMLElement|null, control:HTMLSelectElement|null, chosen:() => object|null}>} `operations`: as da moeda da conta, do quadro de contrapartes */
export async function payoffChoice(ctx, rfq, operations) {
  const options = operations.filter((o) => o.outstanding !== null);
  if (!options.length) return { node: null, control: null, chosen: () => null };
  const origin = await readOrigin(ctx, rfq).then((contract) => ({ contract }), () => ({ failed: true }));
  const linked = origin.contract ? options.filter((o) => o.contract_id === origin.contract) : [];
  const control = el('select', { name: 'quita' }, [el('option', { value: '', text: 'Nenhuma: é dívida nova' }), ...options.map((o) => el('option', { value: o.facility_id, text: `${o.operation} (${o.institution}, ${moneyIn(o.outstanding, o.currency)})` }))]);
  if (linked.length === 1) control.value = linked[0].facility_id;
  const hint = origin.failed ? 'Não foi possível conferir agora se a solicitação nasceu de um contrato em vigor.'
    : linked.length === 1 ? 'Já marcada: a solicitação nasceu do contrato desta operação.'
      : linked.length ? `A solicitação nasceu de um contrato com ${linked.length} operações. Escolha a que será quitada.` : null;
  return { node: field({ label: 'Esta contratação quita alguma operação atual?', control, hint }), control, chosen: () => options.find((o) => o.facility_id === control.value) ?? null };
}
