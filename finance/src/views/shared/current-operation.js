// A operação em vigor que uma solicitação de crédito quer substituir: vem do contrato de origem gravado no evento da
// solicitação e do que a carteira registra hoje. É referência para quem compara; não entra na matriz, nos pesos nem em conta.
import { el, formatDate, moneyIn } from '../../core.js';
import { button, card, linkButton, mutedText, tag, toastError } from '../../ui.js';
import { operationRows } from '../../../../lib/finance/portfolio-view.mjs';
import { definitionList, recordButton } from '../context-panel.js';
import { rateText } from '../portfolio-shared.js';
import { loadEntities } from '../entities.js';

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

/** Operações da carteira, com o último saldo e a próxima parcela registrada; só lidas quando há contrato de origem. */
const readOperations = (ctx, rfq) => once(operations, rfq, async () => {
  const contractId = await readOrigin(ctx, rfq);
  if (!contractId) return { contractId: null, rows: [] };
  const result = await ctx.api(`portfolio?organization_id=${ctx.orgId}`);
  const flows = new Map((result.debt_schedule?.items ?? []).filter((item) => item.status === 'available').map((item) => [item.facility_id, item.cashflows ?? []]));
  return { contractId, rows: operationRows({ facilities: result.facilities ?? [], balances: result.balances ?? [] }).map((row) => ({ ...row, next: flows.get(row.id)?.[0] ?? null })) };
});
/** Operações ativas do contrato que a solicitação quer renovar. Sem contrato de origem, lista vazia. */
export const originOperations = (ctx, rfq) => readOperations(ctx, rfq).then(({ contractId, rows }) => (contractId ? ofContract(rows, contractId).filter((row) => row.active) : []));
const ofContract = (rows, id) => rows.filter((row) => row.facility.contract_id === id);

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
  readOperations(ctx, rfq).then(({ contractId, rows: all }) => {
    // Contratado: a operação antiga já não é alternativa, e o fechamento fica no cartão da renegociação.
    if (!contractId || rfq.status === 'contracted') { slot.remove(); return; }
    const rows = ofContract(all, contractId).filter((row) => row.active);
    const cash = (row) => (row.facility.currency === 'BRL' && row.facility.legal_entity_id && proposals.length
      ? linkButton('Ver o caixa quitando esta operação', ctx.href(`/finance/economic-impact.html?${new URLSearchParams({ entidade: row.facility.legal_entity_id, propostas: proposals.slice(0, 3).map((item) => item.id).join(','), quita: row.id })}`), { size: 'sm', variant: 'secondary' }) : null);
    slot.replaceChildren(card({ className: 'current-operation', title: rows.length > 1 ? 'Operações em vigor' : 'Operação em vigor', subtitle: 'O que a empresa tem hoje, para ler ao lado das propostas. Não entra na matriz nem nos pesos.',
      body: rows.length ? rows.map((row) => el('section', { class: 'current-operation-row', 'aria-label': row.facility.name }, [
        el('h4', { text: [row.facility.name, row.facility.provider_name].filter(Boolean).join(' · ') }), facts(row),
        el('div', { class: 'context-links' }, [cash(row), recordButton(ctx, 'operacao', row.id, 'Abrir a operação')].filter(Boolean)),
        !row.facility.legal_entity_id && proposals.length ? mutedText('Operação no nível do grupo. O plano de caixa é por entidade, então a quitação dela não entra nele.') : null
      ].filter(Boolean))) : [mutedText('O contrato de origem não tem operação ativa na carteira. Sem ela, não há saldo nem taxa atual para comparar.'), recordButton(ctx, 'contrato', contractId, 'Abrir contrato')] }));
  }).catch(() => slot.replaceChildren(el('p', { class: 'callout callout-warning compact', role: 'status', text: 'Não foi possível ler a operação em vigor. A comparação das propostas segue abaixo.' })));
  return slot;
}

/**
 * Depois do contrato novo, o que falta para a carteira dizer a verdade: a operação nova registrada e a anterior encerrada.
 * O estado vem dos registros; enquanto a anterior estiver ativa, a dívida aparece duas vezes, e o texto diz isso.
 */
export function refinancingCloseout(ctx, rfq, resulting, onState = null) {
  const slot = el('div', { class: 'refi-closeout-slot' });
  readOperations(ctx, rfq).then(({ contractId, rows }) => {
    const previous = contractId ? ofContract(rows, contractId) : [];
    if (!previous.length) { slot.remove(); return; }
    const next = ofContract(rows, resulting.id), open = previous.filter((row) => row.active), manage = ctx.can('edit_profile');
    // O contrato antigo segue pedindo renovação até alguém encerrá-lo.
    const old = contractId === resulting.id ? null : (ctx.data.contracts || []).find((row) => row.id === contractId) ?? null;
    const oldLive = ['active', 'renewing'].includes(old?.status);
    const closeOld = () => import('../contract-center/close-contract.js').then((m) => m.closeContract(ctx, old)).catch(toastError);
    const form = (run) => () => import('../portfolio-forms.js').then(run).catch(toastError);
    const register = form(async (forms) => {
      const [{ draft }, entities] = await Promise.all([ctx.api(`contract-operations?contract_id=${encodeURIComponent(resulting.id)}`), loadEntities(ctx)]);
      forms.facilityForm(ctx, entities, null, draft);
    });
    onState?.(!next.length ? { title: 'Registre a operação nova na carteira', text: open.length ? 'Depois, encerre a anterior. Até lá, a carteira e o plano de caixa seguem com a dívida antiga.' : 'A anterior já foi encerrada; falta a operação do contrato novo.' }
      : open.length ? { title: 'Encerre a operação anterior', text: 'A operação nova já está na carteira. Enquanto a anterior seguir ativa, a dívida aparece duas vezes.' }
        : oldLive ? { title: 'Encerre o contrato anterior', text: 'A dívida já foi trocada na carteira. O contrato antigo ainda está entre os vigentes e segue pedindo renovação.' }
        : { title: 'Refinanciamento fechado', text: 'A operação nova está na carteira e a anterior foi encerrada. Os marcos de renovação aparecem em Contratos.' });
    const step = (done, text, action) => el('li', { class: 'refi-step', dataset: { done: String(done) } }, [tag(done ? 'Feito' : 'Falta', done ? 'success' : 'warning'), el('span', { class: 'refi-step-text', text }), action].filter(Boolean));
    slot.replaceChildren(el('section', { class: 'refi-closeout', 'aria-label': 'Fechar o refinanciamento' }, [
      el('h3', { text: 'Fechar o refinanciamento' }),
      open.length && next.some((row) => row.active) ? el('p', { class: 'callout callout-warning compact', role: 'status', text: 'A operação nova e a anterior estão ativas na carteira: a dívida aparece duas vezes até a anterior ser encerrada.' }) : null,
      el('ul', { role: 'list' }, [
        next.length ? step(true, `Operação nova na carteira: ${next.map((row) => row.facility.name).join(', ')}`, recordButton(ctx, 'operacao', next[0].id, 'Abrir'))
          : step(false, 'O contrato novo ainda não virou operação da carteira.', manage ? button('Registrar operação', { size: 'sm', onClick: register }) : null),
        ...previous.map((row) => (row.active ? step(false, `Operação anterior ainda ativa: ${row.facility.name}`, manage ? button('Encerrar operação', { size: 'sm', attrs: { 'aria-label': `Encerrar ${row.facility.name}` }, onClick: form((forms) => forms.settleForm(ctx, row)) }) : null)
          : step(true, `Operação anterior encerrada: ${row.facility.name}`, recordButton(ctx, 'operacao', row.id, 'Abrir')))),
        old ? step(!oldLive, `Contrato anterior ${oldLive ? 'ainda vigente' : 'encerrado'}: ${old.title || old.provider_name || 'contrato de origem'}`, oldLive ? (ctx.can('create_rfq') ? button('Encerrar contrato', { size: 'sm', onClick: closeOld }) : null) : recordButton(ctx, 'contrato', old.id, 'Abrir')) : null
      ].filter(Boolean))
    ].filter(Boolean)));
  }).catch(() => slot.replaceChildren(mutedText('Não foi possível conferir agora se a operação nova está na carteira e se a anterior foi encerrada.')));
  return slot;
}
