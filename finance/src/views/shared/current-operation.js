// A operação em vigor que uma solicitação de crédito quer substituir: vem do contrato de origem gravado no evento da
// solicitação e do que a carteira registra hoje. É referência para quem compara; não entra na matriz, nos pesos nem em conta.
import { el, formatDate, moneyIn, todayIso } from '../../core.js';
import { button, card, linkButton, mutedText, toastError } from '../../ui.js';
import { REVOLVING_KINDS } from '../../../../lib/finance/balance-reconciliation.mjs';
import { indexTermGaps } from '../../../../lib/finance/contract-terms.mjs';
import { operationRows } from '../../../../lib/finance/portfolio-view.mjs';
import { definitionList, recordButton } from '../context-panel.js';
import { rateText } from '../portfolio-shared.js';
import { loadEntities } from '../entities.js';
import { registerFromContract } from './contract-operation.js';
import { closeoutStep as step, payoffStep, readSettlement } from './settlement.js';
import { missingPayoff } from '../../../../lib/finance/balance-reconciliation.mjs';

const origins = new WeakMap(), operations = new WeakMap();
const once = (map, key, read) => { if (!map.has(key)) map.set(key, read().catch((error) => { map.delete(key); throw error; })); return map.get(key); };

/** Contrato de origem gravado no evento mais recente; nada é inferido por título ou instituição. */
export function originContractId(events = []) {
  const row = events.find((event) => event.event_type === 'rfq_created_from_contract' && event.metadata?.contract_id);
  return row ? row.metadata.contract_id : null;
}
export const readOrigin = (ctx, rfq) => once(origins, rfq, async () => {
  const { rows = [] } = await ctx.api(`events?organization_id=${ctx.orgId}&entity_type=rfq&entity_id=${encodeURIComponent(rfq.id)}&event_type=rfq_created_from_contract`);
  return originContractId(rows);
});

const readPortfolio = async (ctx) => {
  const result = await ctx.api(`portfolio?organization_id=${ctx.orgId}`);
  const schedules = new Map((result.debt_schedule?.items ?? []).map((item) => [item.facility_id, item]));
  return operationRows({ facilities: result.facilities ?? [], balances: result.balances ?? [], today: todayIso() }).map((row) => {
    const schedule = schedules.get(row.id);
    return { ...row, next: schedule?.status === 'available' ? schedule.cashflows?.[0] ?? null : null, unscheduled: Boolean(schedule?.reasons?.includes('future_schedule_missing')) };
  });
};
/** Operações da carteira, com o último saldo e a próxima parcela registrada; só lidas quando há contrato de origem. */
const readOperations = (ctx, rfq) => once(operations, rfq, async () => {
  const contractId = await readOrigin(ctx, rfq);
  return { contractId, rows: contractId ? await readPortfolio(ctx) : [] };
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
 * Depois do contrato novo, o que falta para a carteira dizer a verdade: a operação nova com saldo e cronograma e, no
 * refinanciamento, a anterior encerrada. O estado vem dos registros. A dívida só aparece duas vezes quando as duas têm saldo.
 */
export function contractCloseout(ctx, rfq, resulting, onState = null) {
  const slot = el('div', { class: 'refi-closeout-slot' });
  readOrigin(ctx, rfq).then(async (contractId) => ({ contractId, rows: contractId ? (await readOperations(ctx, rfq)).rows : await readPortfolio(ctx) })).then(async ({ contractId, rows }) => {
    const previous = contractId && contractId !== resulting.id ? ofContract(rows, contractId) : [];
    // Da anterior já encerrada, se o pagamento da quitação está lançado. Leitura que falha é dita, não vira "falta" nem "feito".
    const settled = await Promise.all(previous.filter((row) => row.facility.status === 'matured').map((row) => readSettlement(ctx, row.facility).then((operation) => ({ row, operation }), () => ({ row, unread: true }))));
    const next = ofContract(rows, resulting.id), live = next.filter((row) => row.active), open = previous.filter((row) => row.active), manage = ctx.can('edit_profile');
    // O contrato antigo segue pedindo renovação até alguém encerrá-lo.
    const old = !contractId || contractId === resulting.id ? null : (ctx.data.contracts || []).find((row) => row.id === contractId) ?? null;
    const oldLive = ['active', 'renewing'].includes(old?.status);
    const closeOld = () => import('../contract-center/close-contract.js').then((m) => m.closeContract(ctx, old)).catch(toastError);
    const form = (run) => () => import('../portfolio-forms.js').then(run).catch(toastError);
    const schedule = (row) => form(async (forms) => forms.scheduleForm(ctx, await loadEntities(ctx), rows.map((item) => item.facility), row.facility));
    const bare = live.filter((row) => row.outstanding === null && row.used === null), waiting = bare.filter((row) => row.begins), unfunded = bare.filter((row) => !waiting.includes(row));
    const unscheduled = live.filter((row) => row.unscheduled && Number(row.outstanding) > 0 && !REVOLVING_KINDS.includes(row.facility.kind));
    const twice = open.some((row) => Number(row.outstanding) > 0) && live.some((row) => Number(row.outstanding) > 0);
    // Sem os termos, a dívida indexada tem saldo mas nenhuma taxa contratual que o Twin e os cenários possam usar.
    // Termos gravados podem não bastar para a conta do índice: "feito" só quando bastam. Leitura que falha não vira falta.
    const indexed = resulting.current_version > 0 && live.some((row) => ['cdi', 'ipca'].includes(row.facility.indexer));
    const gaps = indexed ? await ctx.api(`contract-detail?id=${encodeURIComponent(resulting.id)}`).then((detail) => indexTermGaps((detail.effective ?? detail.scheduled)?.terms), () => null) : null;
    const partial = gaps?.missing.length ? `Nos termos do contrato novo falta, para os cenários de ${gaps.index}: ${gaps.missing.map((spec) => (spec.key === 'payment_schedule' ? 'periodicidade do pagamento' : spec.label.replace(/ \(.*\)$/, ''))).join(', ')}.` : null;
    const untermed = resulting.current_version === 0 && ['active', 'renewing'].includes(resulting.status), termsNext = { title: 'Registre os termos do contrato novo', text: 'As condições da proposta aceita já vêm sugeridas; confira no contrato assinado. Sem os termos, dívida em CDI ou IPCA fica fora dos cenários de juros.' };
    const terms = () => import('../contract-center.js').then((m) => m.openContract(ctx, resulting, { start: 'terms' })).catch(toastError);
    onState?.(!next.length ? { title: open.length ? 'Registre a operação nova na carteira' : 'Registre a operação na carteira', text: open.length ? 'Depois, encerre a anterior. Até lá, a carteira e o plano de caixa seguem com a dívida antiga.'
      : previous.length ? 'A anterior já foi encerrada; falta a operação do contrato novo.' : 'Sem ela, a dívida deste contrato não aparece na exposição, no caixa nem nos cenários.' }
      : untermed && waiting.length ? termsNext
      : waiting.length ? { title: `O contrato novo começa em ${formatDate(waiting[0].facility.starts_on)}`, text: `Quando o valor for liberado, registre o saldo da operação nova${open.length ? ' e encerre a anterior' : ''}.` }
      : unfunded.length ? { title: 'Registre o saldo da operação nova', text: `Sem saldo, ela fica fora da dívida, do caixa e dos cenários.${open.length ? ' Depois, encerre a anterior.' : ''}` }
      : open.length ? { title: 'Encerre a operação anterior', text: `A operação nova já está na carteira.${twice ? ' Enquanto a anterior seguir ativa, a dívida aparece duas vezes.' : ''}` }
      : untermed ? termsNext
      : partial ? { title: 'Complete os termos do contrato novo', text: `${partial} Sem isso, a dívida nova fica fora deles.` }
      : unscheduled.length ? { title: 'Registre o cronograma da operação nova', text: 'Sem as parcelas, ela não entra no calendário nem no plano de caixa.' }
      : settled.some((item) => missingPayoff(item.operation)) ? { title: 'Registre o pagamento da quitação', text: 'A operação anterior foi encerrada, e o pagamento dela ainda não está nos lançamentos. Sem ele, o custo e a conferência do saldo ficam incompletos.' }
      : oldLive ? { title: 'Encerre o contrato anterior', text: 'A dívida já foi trocada na carteira. O contrato antigo ainda está entre os vigentes e segue pedindo renovação.' }
      : contractId ? { title: 'Refinanciamento fechado', text: 'A operação nova está na carteira e a anterior foi encerrada. Os marcos de renovação aparecem em Contratos.' }
      : { title: 'Dívida na carteira', text: 'A operação já tem saldo e entra na exposição, no caixa e nos cenários. Os marcos de renovação aparecem em Contratos.' });
    // Com saldo, a dívida nova já muda a leitura da empresa: daqui se vê onde.
    const seen = live.find((row) => Number(row.outstanding) > 0 && row.facility.legal_entity_id);
    const act = (label, name, onClick) => (manage ? button(label, { size: 'sm', attrs: name ? { 'aria-label': `${label}: ${name}` } : {}, onClick }) : null);
    const title = contractId ? 'Fechar o refinanciamento' : 'Levar a dívida para a carteira';
    slot.replaceChildren(el('section', { class: 'refi-closeout', 'aria-label': title }, [
      el('h3', { text: title }),
      twice ? el('p', { class: 'callout callout-warning compact', role: 'status', text: 'A operação nova e a anterior estão ativas na carteira: a dívida aparece duas vezes até a anterior ser encerrada.' }) : null,
      el('ul', { role: 'list' }, [
        next.length ? step(true, `Operação nova na carteira: ${next.map((row) => row.facility.name).join(', ')}`, recordButton(ctx, 'operacao', next[0].id, 'Abrir'))
          : step(false, 'O contrato novo ainda não virou operação da carteira.', act('Registrar operação', null, () => registerFromContract(ctx, resulting.id))),
        resulting.current_version === undefined ? null : untermed ? step(false, 'Os termos do contrato novo ainda não estão registrados.', ctx.can('create_rfq') ? button('Registrar termos', { size: 'sm', onClick: terms }) : null)
          : partial ? step(false, partial, ctx.can('create_rfq') ? button('Completar termos', { size: 'sm', onClick: terms }) : null)
          : step(true, 'Termos do contrato novo registrados.', recordButton(ctx, 'contrato', resulting.id, 'Abrir')),
        ...waiting.map((row) => step('later', `Saldo de ${row.facility.name}: o contrato começa em ${formatDate(row.facility.starts_on)}. Registre quando o valor for liberado.`)),
        ...unfunded.map((row) => step(false, `${row.facility.name} ainda está sem saldo.`, act('Registrar saldo', row.facility.name, form((forms) => forms.balanceForm(ctx, row.facility, { balances: [] }))))),
        ...unscheduled.map((row) => step(false, `${row.facility.name} ainda está sem parcelas registradas.`, act('Registrar cronograma', row.facility.name, schedule(row)))),
        ...previous.map((row) => (row.active ? step(false, `Operação anterior ainda ativa: ${row.facility.name}`, manage ? button('Encerrar operação', { size: 'sm', attrs: { 'aria-label': `Encerrar operação: ${row.facility.name}` }, onClick: form((forms) => forms.settleForm(ctx, row, { follow: false })) }) : null)
          : step(true, `Operação anterior encerrada: ${row.facility.name}`, recordButton(ctx, 'operacao', row.id, 'Abrir')))),
        ...settled.map(({ row, operation, unread }) => (unread ? step('unread', `Não foi possível conferir agora se o pagamento da quitação de ${row.facility.name} está lançado.`, recordButton(ctx, 'operacao', row.id, 'Abrir')) : payoffStep(ctx, row.facility, operation, { named: true, onSaved: () => ctx.reload() }))),
        old ? step(!oldLive, `Contrato anterior ${oldLive ? 'ainda vigente' : 'encerrado'}: ${old.title || old.provider_name || 'contrato de origem'}`, oldLive ? (ctx.can('create_rfq') ? button('Encerrar contrato', { size: 'sm', onClick: closeOld }) : null) : recordButton(ctx, 'contrato', old.id, 'Abrir')) : null
      ].filter(Boolean)),
      seen ? el('div', { class: 'context-links' }, [
        linkButton('Ver a dívida da empresa', ctx.href(`/finance/twin.html?entidade=${encodeURIComponent(seen.facility.legal_entity_id)}`), { size: 'sm', variant: 'secondary' }),
        seen.facility.currency === 'BRL' ? linkButton('Ver no plano de caixa', ctx.href(`/finance/economic-impact.html?entidade=${encodeURIComponent(seen.facility.legal_entity_id)}&cenario=liquidity`), { size: 'sm', variant: 'ghost' }) : null
      ].filter(Boolean)) : null
    ].filter(Boolean)));
  }).catch(() => slot.replaceChildren(mutedText('Não foi possível conferir agora o que já está na carteira para este contrato.')));
  return slot;
}
