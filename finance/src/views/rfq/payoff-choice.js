// Qual operação atual a contratação quita. Quando a solicitação nasceu de um contrato e a carteira tem uma única operação dele com
// saldo, ela vem marcada, e a tela diz por quê; a pessoa pode trocar. Nada é inferido por título, instituição ou valor.
import { el, moneyIn } from '../../core.js';
import { field } from '../../ui.js';
import { readOrigin } from '../shared/current-operation.js';

// Sem vínculo no registro, "dívida nova" é suposição da conta, e a tela diz isso até alguém escolher.
const ASSUMED = 'O registro da solicitação não diz qual. A conta parte de dívida nova; se ela substitui uma operação, escolha qual.';

/** Operações com saldo do contrato de onde a solicitação nasceu. `failed`: a origem não pôde ser lida. */
async function linkedOperations(ctx, rfq, options) {
  const origin = await readOrigin(ctx, rfq).then((contract) => ({ contract }), () => ({ failed: true }));
  return { failed: Boolean(origin.failed), linked: origin.contract ? options.filter((o) => o.contract_id === origin.contract) : [] };
}

/** A operação quitada para quem só lê: a escolhida nesta sessão ou a única ligada ao contrato de origem. */
export async function assumedPayoff(ctx, rfq, operations) {
  const options = operations.filter((o) => o.outstanding !== null), made = ctx.payoffs?.[rfq.id];
  if (made !== undefined) return { payoff: options.find((o) => o.facility_id === made) ?? null, failed: false };
  const { failed, linked } = await linkedOperations(ctx, rfq, options);
  return { payoff: linked.length === 1 ? linked[0] : null, failed };
}

/** @returns {Promise<{node:HTMLElement|null, control:HTMLSelectElement|null, chosen:() => object|null}>} `operations`: as da moeda da conta, do quadro de contrapartes */
export async function payoffChoice(ctx, rfq, operations) {
  const options = operations.filter((o) => o.outstanding !== null);
  if (!options.length) return { node: null, control: null, chosen: () => null };
  const { failed, linked } = await linkedOperations(ctx, rfq, options);
  const control = el('select', { name: 'quita' }, [el('option', { value: '', text: 'Nenhuma: é dívida nova' }), ...options.map((o) => el('option', { value: o.facility_id, text: `${o.operation} (${o.institution}, ${moneyIn(o.outstanding, o.currency)})` }))]);
  // A escolha já feita nesta sessão vale mais do que a do registro; vale para as duas análises e para o dossiê.
  const made = ctx.payoffs?.[rfq.id];
  if (made !== undefined && (made === '' || options.some((o) => o.facility_id === made))) control.value = made;
  else if (linked.length === 1) control.value = linked[0].facility_id;
  control.addEventListener('change', () => { (ctx.payoffs ??= {})[rfq.id] = control.value; });
  const hint = failed ? 'Não foi possível conferir agora se a solicitação nasceu de um contrato em vigor.'
    : linked.length === 1 ? `A solicitação nasceu do contrato da operação ${linked[0].operation}.`
      : linked.length ? `A solicitação nasceu de um contrato com ${linked.length} operações. Escolha a que será quitada.`
        : made === undefined ? ASSUMED : null;
  const node = field({ label: 'Esta contratação quita alguma operação atual?', control, hint });
  if (hint === ASSUMED) control.addEventListener('change', () => node.querySelector('.field-hint')?.remove());
  return { node, control, chosen: () => options.find((o) => o.facility_id === control.value) ?? null };
}
