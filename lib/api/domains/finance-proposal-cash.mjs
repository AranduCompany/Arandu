import { rest } from './finance-core.mjs';
import { loadExternalComparison } from './finance-external-proposals.mjs';
import { loadProposalsWithTerms } from './finance-proposals-read.mjs';
import { startsLater, startsText } from '../../finance/operation-start.mjs';
import { proposalCurrency } from '../../finance/comparison-context.mjs';
import { proposalAmountChecks, proposalDateChecks, proposalReplaceChecks, settlementReading } from '../../finance/proposal-plan-checks.mjs';
import { lossWithProposal } from '../../finance/line-loss.mjs';
import { ratePercent } from '../../finance/economic-impact-copy.mjs';
import { proposalValidity } from '../../finance/proposal-validity.mjs';
import { brDay } from '../../finance/format.mjs';
import { PROPOSAL_CASHFLOW_METHODOLOGY, proposalAssumptionText, proposalCashflow, proposalCashflowProblem, proposalCashflowText, proposalTermsText } from '../../finance/proposal-cashflow.mjs';

// Propostas recebidas dentro do plano de caixa (ARA-51). Lê as mesmas propostas da comparação, com o acesso de quem consulta (RLS),
// e devolve um plano por proposta com o MESMO motor de liquidez do plano sem proposta. A ordem é a da lista; nada é pontuado.

export const FUNDING_MAX = 3;
const RFQ_LIMIT = 50;
// Contratada que já começou entra pela carteira; cancelada e encerrada não são alternativa.
const RFQ_STATES = 'open,collecting,comparing,decided';

/** Como a solicitação de uma proposta é citada em lista: contratada diz desde quando vale, e refinanciamento diz o que troca. */
export const requestText = (row) => { const notes = [row.contracted ? row.contracted.text.toLowerCase() : null, row.replaces?.length ? `para substituir ${row.replaces.map((item) => item.operation).join(' e ')}` : null].filter(Boolean); return notes.length ? `${row.rfq_title} (${notes.join('; ')})` : row.rfq_title; };

/** Proposta vencida continua na leitura, porque só a instituição diz se ela ainda vale. Quem compara precisa saber antes de usar. Nulo sem nenhuma. */
export function expiredOffersText(proposals, asOf) {
  const past = proposals.flatMap((row) => { const validity = row.contracted ? null : proposalValidity(row.terms, asOf); return validity?.expired ? [`${row.provider} (${requestText(row)}), em ${brDay(validity.on)}`] : []; });
  return past.length ? `${past.length === 1 ? 'Proposta com a validade vencida' : 'Propostas com a validade vencida'}: ${past.join('; ')}. Confirme com ${past.length === 1 ? 'a instituição' : 'as instituições'} se as condições continuam valendo.` : null;
}

/** Escolhidas cujo contrato começa depois de `from`: o dinheiro ainda não entrou e a carteira não tem saldo delas. rfq_id → proposta e início. */
async function awaitingCredit(token, { org, entity, from }) {
  const rows = await rest(token, `fin_contracts?select=id,decision_id,starts_on&organization_id=eq.${org}&product=eq.credit&status=eq.active&decision_id=not.is.null&starts_on=gt.${from}&or=(legal_entity_id.eq.${entity},legal_entity_id.is.null)&order=starts_on.asc,id.asc&limit=${RFQ_LIMIT}`) || [];
  const later = rows.filter((row) => row.decision_id && startsLater(row.starts_on, from));
  if (!later.length) return new Map();
  // Dinheiro que entrou antes da data do contrato já tem saldo na carteira: incluir a proposta contaria a mesma dívida duas vezes.
  const facilities = await rest(token, `fin_facilities?select=id,contract_id&organization_id=eq.${org}&status=eq.active&contract_id=in.(${later.map((row) => row.id).join(',')})&limit=500`) || [];
  const held = facilities.length ? await rest(token, `fin_facility_balances?select=facility_id&organization_id=eq.${org}&facility_id=in.(${facilities.map((row) => row.id).join(',')})&limit=5000`) || [] : [];
  const balanced = new Set(held.map((row) => row.facility_id)), counted = new Set(facilities.filter((row) => balanced.has(row.id)).map((row) => row.contract_id));
  const contracts = new Map(later.filter((row) => !counted.has(row.id)).map((row) => [row.decision_id, row]));
  if (!contracts.size) return new Map();
  const decisions = await rest(token, `fin_decisions?select=id,rfq_id,proposal_id,external_proposal_id&organization_id=eq.${org}&id=in.(${[...contracts.keys()].join(',')})&limit=${RFQ_LIMIT}`) || [];
  return new Map(decisions.map((row) => [row.rfq_id, { proposal_id: row.proposal_id ?? row.external_proposal_id, contract_id: contracts.get(row.id).id, starts_on: contracts.get(row.id).starts_on }]));
}

/** Operações ativas em reais que cada solicitação pede para substituir, pelo contrato de origem que a própria renegociação grava. */
async function replacedOperations(token, { org, entity, ids }) {
  const events = await rest(token, `fin_events?select=entity_id,metadata&organization_id=eq.${org}&entity_type=eq.rfq&event_type=eq.rfq_created_from_contract&entity_id=in.(${ids.join(',')})&order=happened_at.desc,id.desc&limit=500`) || [];
  const origin = new Map();
  for (const row of events) if (row.metadata?.contract_id && !origin.has(row.entity_id)) origin.set(row.entity_id, row.metadata.contract_id);
  if (!origin.size) return new Map();
  const facilities = await rest(token, `fin_facilities?select=id,name,contract_id,maturity_on&organization_id=eq.${org}&legal_entity_id=eq.${entity}&status=eq.active&currency=eq.BRL&kind=neq.guarantee_line&contract_id=in.(${[...new Set(origin.values())].join(',')})&order=name.asc,id.asc&limit=200`) || [];
  return new Map([...origin].map(([rfq, contract]) => [rfq, facilities.filter((row) => row.contract_id === contract).map((row) => ({ facility_id: row.id, operation: row.name || 'Operação sem nome', maturity_on: row.maturity_on ?? null }))]));
}

/**
 * Propostas de crédito da entidade (ou de solicitação sem empresa definida), com o motivo de cada uma que não dá para calcular.
 * `from`: inclui também a proposta contratada cujo contrato começa depois dessa data, porque o caixa ainda não a viu.
 * `replaces`: o que a solicitação nasceu para trocar; vazio quando ela não veio de um contrato ou ele não tem operação ativa nesta empresa.
 */
export async function cashProposals(token, { org, entity, from = null }) {
  const awaiting = from ? await awaitingCredit(token, { org, entity, from }) : new Map();
  const signed = awaiting.size ? await rest(token, `fin_rfqs?select=id,title,status&organization_id=eq.${org}&status=eq.contracted&id=in.(${[...awaiting.keys()].join(',')})&limit=${RFQ_LIMIT}`) || [] : [];
  const rfqs = await rest(token, `fin_rfqs?select=id,title,status&organization_id=eq.${org}&product=eq.credit&status=in.(${RFQ_STATES})&or=(legal_entity_id.eq.${entity},legal_entity_id.is.null)&order=updated_at.desc,id.asc&limit=${RFQ_LIMIT + 1}`) || [];
  const shown = [...signed.filter((row) => row.status === 'contracted'), ...rfqs.slice(0, RFQ_LIMIT)], ids = shown.map((row) => row.id);
  if (!ids.length) return { proposals: [], truncated: false };
  const [portal, external, replaced] = await Promise.all([loadProposalsWithTerms(token, ids), loadExternalComparison(token, ids), replacedOperations(token, { org, entity, ids })]);
  const order = new Map(shown.map((row, index) => [row.id, { ...row, index }]));
  // Da solicitação contratada só vale a escolhida; as outras já foram recusadas.
  const proposals = [...portal, ...external].filter((row) => !awaiting.has(row.rfq_id) || awaiting.get(row.rfq_id).proposal_id === row.id).map((row) => {
    const signedAs = awaiting.get(row.rfq_id) ?? null;
    const currency = proposalCurrency(row), problem = proposalCashflowProblem(row.terms, currency);
    return { id: row.id, rfq_id: row.rfq_id, rfq_title: order.get(row.rfq_id).title, provider_id: row.provider_id ?? null, provider: row.provider_name || 'Instituição', version: row.version, recorded_by_company: row.origin === 'buyer_recorded_external',
      contracted: signedAs ? { contract_id: signedAs.contract_id, starts_on: signedAs.starts_on, text: `Contratada, ${startsText(signedAs.starts_on)}` } : null, replaces: replaced.get(row.rfq_id) ?? [],
      currency, terms: row.terms, terms_text: proposalTermsText(row.terms), problem: problem ? proposalCashflowText(problem) : null,
      // Só dá para pedir o dado enquanto a instituição pode enviar nova versão; o que a empresa registrou é ela quem completa.
      can_ask: problem?.reason === 'terms_missing' && row.origin !== 'buyer_recorded_external' && ['open', 'collecting'].includes(order.get(row.rfq_id).status) };
  }).sort((a, b) => order.get(a.rfq_id).index - order.get(b.rfq_id).index || a.provider.localeCompare(b.provider, 'pt-BR'));
  return { proposals, truncated: rfqs.length > RFQ_LIMIT };
}

const money = (value) => `${value / 100n}.${String(value % 100n).padStart(2, '0')}`;

/**
 * Um plano por proposta. `project` é o motor de liquidez já com os canais e as premissas do plano atual.
 * @param {{ chosen: object[], asOf: string, receivedOn: string, settles: { facility_id: string, operation: string, amount: string, channel: 'cdi'|'ipca'|'fixed'|'declared', flows: object[], interest_note?: string }|null, annualDiPct: string|null, annualIpca?: {value:string,from:string,through:string}|null, project: Function,
 *   loss?: {month:string,institution:string,provider_id:string,operations:object[]}|null,
 *   stress?: {project:Function,annualDiPct:string|null,settles:object|null}|null }} input `loss`: a instituição em estudo de perda; cada proposta é vista também no lugar dela.
 *   `stress`: o mesmo motor sob o estresse declarado; o valor de quitação é o que o banco informou e não muda com ele
 */
export function proposalPlans({ chosen, asOf, receivedOn, settles, annualDiPct, annualIpca = null, project, loss = null, stress = null }) {
  const month = receivedOn.slice(0, 7), annualIpcaPct = annualIpca?.value ?? null;
  // Principal que ainda restaria na operação quitada: o que sai do plano depois da data. A correção futura do IPCA ainda não é dívida.
  const remaining = settles ? settles.flows.filter((flow) => flow.due_on > receivedOn).reduce((sum, flow) => sum + flow.principal - (flow.correction ?? 0n), 0n) : null;
  const settlement = settles ? settlementReading({ amount: settles.amount, principal: remaining, on: receivedOn }) : null;
  // Duas propostas da mesma instituição precisam de nomes diferentes no gráfico e na tabela.
  const repeated = (pick) => (row) => chosen.filter((other) => pick(other) === pick(row)).length > 1;
  const sameProvider = repeated((row) => row.provider), sameRequest = repeated((row) => `${row.provider}|${row.rfq_id}`);
  const labelOf = (row) => (sameRequest(row) ? `${row.provider} (${row.recorded_by_company ? 'registrada pela empresa' : 'enviada pela instituição'})` : sameProvider(row) ? `${row.provider} (${row.rfq_title})` : row.provider);
  const proposals = chosen.map((row) => {
    const base = { proposal_id: row.id, rfq_id: row.rfq_id, rfq_title: row.rfq_title, provider: row.provider, label: labelOf(row), version: row.version, recorded_by_company: row.recorded_by_company, terms_text: row.terms_text, ...(row.contracted ? { contracted: row.contracted } : {}) };
    const flow = proposalCashflow({ terms: row.terms, currency: row.currency, receivedOn, annualDiPct, annualIpcaPct });
    if (!flow.ok) return { ...base, status: 'not_calculated', reason_text: proposalCashflowText(flow) };
    const events = [
      { month, inflow: flow.gross, outflow: null, label: `Crédito de ${row.provider}` },
      ...(flow.fees !== null && Number(flow.fees) ? [{ month, inflow: null, outflow: flow.fees, label: `Tarifas de ${row.provider}` }] : []),
      ...(settles ? [{ month, inflow: null, outflow: settles.amount, label: `Quitação de ${settles.operation}` }] : [])
    ];
    const run = (engine, payments, own) => engine({ events, hypothesis: { payments, settled: own ? { channel: own.channel, facility_id: own.facility_id, on: receivedOn, flows: own.flows } : null } });
    const plan = run(project, flow.payments, settles);
    if (!plan.ok) return { ...base, status: 'not_calculated', reason_text: 'O recebimento cai fora do período do plano.' };
    // Contrato assinado: validade e prazo de contratação da proposta já foram cumpridos.
    const checks = [...(row.contracted ? [] : proposalDateChecks({ validUntil: row.terms.valid_until, contractingDays: row.terms.contracting_days }, { receivedOn, asOf })), ...proposalAmountChecks(flow, settles), ...proposalReplaceChecks(row.replaces, { receivedOn, settledId: settles?.facility_id })];
    const moved = stress ? proposalCashflow({ terms: row.terms, currency: row.currency, receivedOn, annualDiPct: stress.annualDiPct, annualIpcaPct }) : null, worse = moved?.ok ? moved : null;
    const withLoss = loss ? lossWithProposal({ loss, provider: { id: row.provider_id ?? null, name: row.provider }, receivedOn, study: { events, payments: flow.payments, settles }, project, stress: worse ? { payments: worse.payments, settles: stress.settles, project: stress.project } : null }) : null;
    const stressed = worse ? run(stress.project, worse.payments, stress.settles) : null;
    const last = plan.months.at(-1).month;
    const inside = flow.payments.filter((payment) => payment.due_on.slice(0, 7) <= last).reduce((sum, payment) => sum + payment.principal + payment.interest, 0n);
    return { ...base, status: 'calculated', gross: flow.gross, fees: flow.fees, first_payment_on: flow.payments[0].due_on, last_payment_on: flow.payments.at(-1).due_on, payments_in_period: money(inside),
      payments_after_period: money(flow.payments.reduce((sum, payment) => sum + payment.principal + payment.interest, 0n) - inside), known_total: plan.known_total, position: plan.position,
      months: plan.months.map((m) => ({ month: m.month, known_total: m.known_total, balance: m.balance })), assumptions: flow.assumptions.map(proposalAssumptionText).filter(Boolean),
      ...(stressed?.ok ? { stressed: { position: stressed.position } } : {}), ...(checks.length ? { checks } : {}), ...(withLoss ? { with_loss: withLoss } : {}) };
  });
  // Índice só é citado quando alguma proposta calculada depende dele.
  const reads = (key) => proposals.some((row, index) => row.status === 'calculated' && chosen[index].terms.index === key), readsIpca = reads('ipca');
  const rates = [reads('cdi') ? `CDI de ${ratePercent(annualDiPct)}` : null, readsIpca ? `IPCA de ${ratePercent(annualIpca.value).replace(' a.a.', '')} em 12 meses, até ${annualIpca.through.split('-').reverse().join('/')}` : null].filter(Boolean);
  return { methodology: PROPOSAL_CASHFLOW_METHODOLOGY, received_on: receivedOn, annual_di_pct: annualDiPct, ...(readsIpca ? { annual_ipca: { value: annualIpca.value, from: annualIpca.from, through: annualIpca.through } } : {}), ...(rates.length ? { rates_text: rates.join('; ') } : {}), settles: settles ? { operation: settles.operation, amount: settles.amount, ...(settlement ? { reading: settlement } : {}), ...(settles.interest_note ? { interest_note: settles.interest_note } : {}) } : null, proposals };
}
