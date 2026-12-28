import test from 'node:test';
import assert from 'node:assert/strict';
import { resolutionWork } from '../../../lib/finance/resolution-work.mjs';
import { buildResolutionQueue } from '../../../lib/finance/resolution-queue.mjs';
import { covenantBoard } from '../../../lib/finance/covenant-board.mjs';

// Aprovações, cláusulas e renovações na fila da Central (ARA-51). Dados sintéticos.
const id = (n) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const [E1, E2, ME, ANA, CARLOS, RFQ, RFQ2, PROP, C1] = [id(1), id(2), id(91), id(92), id(93), id(31), id(32), id(41), id(21)];
const NAMES = { [ME]: 'Helena Duarte', [ANA]: 'Ana Prado', [CARLOS]: 'Carlos Tavares' };
const TODAY = '2026-12-24';
const work = (over = {}) => resolutionWork({ approvals: [], clauses: [], contracts: [], rfqs: [], viewer: { id: ME, role: 'finance_manager' }, manage: true, today: TODAY, nameOf: (x) => NAMES[x] ?? 'Integrante', ...over });
const only = (over) => { const { items } = work(over); assert.equal(items.length, 1, JSON.stringify(items.map((i) => i.key))); return items[0]; };

const rfq = (over = {}) => ({ id: RFQ, title: 'Capital de giro', product: 'credit', status: 'comparing', owner_id: ANA, legal_entity_id: null, decision_id: null, proposals: [{ id: PROP, provider_name: 'Banco Alfa', terms: { offered_amount: 9 } }], ...over });
const request = (over = {}) => ({ id: id(51), rfq_id: RFQ, proposal_id: PROP, status: 'pending', stale: false, viewer_can_act: true, requested_by: ANA, requested_at: '2026-12-23T14:00:00Z', context_coverage: 'complete', freshness: 'current',
  snapshot: { rfq_title: 'Capital de giro', terms: { offered_amount: 12000000, institution: 'Banco Alfa' } },
  steps: [{ position: 2, approver_id: ME, status: 'pending' }, { position: 1, approver_id: CARLOS, status: 'approved' }], ...over });

test('a aprovação da vez da pessoa vem marcada como dela, com o valor enviado para aprovação', () => {
  const item = only({ approvals: [request()], rfqs: [rfq()] });
  assert.deepEqual([item.rank, item.group, item.next, item.status.label, item.mine], ['yours', 'decide', 'Decidir', 'Sua vez de decidir', true]);
  // Vale o termo congelado no pedido, não o da proposta que possa ter mudado depois.
  assert.deepEqual(item.figures, [{ amount: '12000000', currency: 'BRL', label: 'na proposta', plain: true }]);
  assert.equal(item.what, 'Proposta de Banco Alfa, pedida por Ana Prado. Etapa 2 de 2.');
  // Proposta registrada de fora traz a moeda do material; sem ela, o valor não vira real.
  const currency = (context_reference) => only({ approvals: [request({ proposal_id: null, external_proposal_id: PROP, context_reference })], rfqs: [rfq()] }).figures[0].currency;
  assert.deepEqual([currency({ currency: 'USD' }), currency({ currency: null }), currency(undefined)], ['USD', null, null]);
  assert.ok(item.approval.rfq);
});

test('a linha diz quando a validade da proposta venceu ou está para vencer, sem tirar a decisão de ninguém', () => {
  const dated = (valid_until, over = {}) => only({ approvals: [request({ snapshot: { terms: { offered_amount: 12000000, institution: 'Banco Alfa', valid_until } }, ...over })], rfqs: [rfq()] });
  assert.equal(dated('2026-12-23').what, 'Proposta de Banco Alfa, pedida por Ana Prado. Etapa 2 de 2. A validade da proposta venceu em 23/12/2026.');
  assert.deepEqual([dated('2026-12-23').rank, dated('2026-12-23').next], ['yours', 'Decidir']);
  assert.match(dated('2026-12-28').what, /A proposta vale até 28\/12\/2026\.$/);
  assert.doesNotMatch(dated('2027-03-01').what, /vale até|venceu/);
  // Aprovada e à espera do registro da escolha: a oferta também pode vencer nesse intervalo.
  assert.match(dated('2026-12-20', { status: 'approved' }).what, /seguir ao contrato\. A validade da proposta venceu em 20\/12\/2026\.$/);
  // Pedido desatualizado já precisa ser refeito: a validade antiga não acrescenta nada.
  assert.doesNotMatch(dated('2026-12-20', { stale: true, stale_reasons: ['rfq_changed'] }).what, /validade/);
});

test('com outra pessoa a linha diz com quem está; quem decide é o servidor, não a posição na lista', () => {
  const item = only({ approvals: [request({ viewer_can_act: false, steps: [{ position: 1, approver_id: CARLOS, status: 'pending' }] })], rfqs: [rfq()] });
  assert.deepEqual([item.rank, item.who, item.next], ['decide', 'Carlos Tavares', 'Ver pedido']);
  // Sem resposta do servidor sobre a etapa, vale o próximo aprovador em ordem.
  assert.equal(only({ approvals: [request({ viewer_can_act: undefined })], rfqs: [rfq()] }).rank, 'yours');
});

test('pedido desatualizado ou sem contexto conferido não pede decisão a ninguém', () => {
  for (const over of [{ stale: true }, { freshness: 'unknown' }, { context_coverage: 'incomplete' }]) {
    const item = only({ approvals: [request(over)], rfqs: [rfq()] });
    assert.deepEqual([item.rank, item.group, item.next], ['blocked', 'act', 'Ver pedido']);
  }
  const label = (over) => only({ approvals: [request(over)], rfqs: [rfq()] }).status.label;
  assert.equal(label({ stale: true, stale_reasons: ['rfq_changed'] }), 'Pedido desatualizado');
  assert.equal(label({ expired: true }), 'Pedido vencido');
  // Contexto que não foi lido não prova que algo mudou.
  assert.equal(label({ stale: true, stale_reasons: ['context_unavailable'] }), 'Decisão bloqueada');
});

test('o que voltou da aprovação só aparece pelo pedido mais recente e para quem conduz a solicitação', () => {
  const old = request({ id: id(52), status: 'rejected' });
  const back = request({ status: 'changes_requested', steps: [{ position: 1, approver_id: CARLOS, status: 'changes_requested', comment: 'Falta o CET.' }] });
  assert.equal(only({ approvals: [back, old], rfqs: [rfq()] }).what, 'Carlos Tavares: “Falta o CET.”');
  assert.equal(only({ approvals: [request({ status: 'approved' })], rfqs: [rfq()] }).next, 'Registrar decisão');
  assert.deepEqual(work({ approvals: [back], rfqs: [rfq()], manage: false }).items, []);
  // Decidida, contratada ou fora da leitura: não há o que retomar.
  for (const row of [rfq({ decision_id: id(61) }), rfq({ status: 'contracted' })]) assert.deepEqual(work({ approvals: [request({ status: 'approved' })], rfqs: [row] }).items, []);
  assert.deepEqual(work({ approvals: [request({ status: 'approved' })], rfqs: [rfq({ id: RFQ2 })] }).items.map((i) => i.key), [`rfq:${RFQ2}`], 'o pedido é de outra solicitação');
});

test('pedido de solicitação que a visão geral não trouxe continua na fila, com o caminho da caixa', () => {
  const item = only({ approvals: [request()], rfqs: [] });
  assert.equal(item.approval, null);
  assert.match(item.href, /approvals\.html#request-/);
  assert.equal(item.title, 'Capital de giro');
});

const period = (over = {}, facts = {}) => ({ id: id(71), obligation_id: id(81), title: 'Dívida líquida / EBITDA', kind: 'financial_covenant', contract_id: C1, legal_entity_id: E1, owner_id: ANA, period_start: '2026-09-01', period_end: '2026-11-30', due_on: '2026-12-03',
  facts: { metric: 'Dívida líquida / EBITDA', operator: 'le', threshold: '2.5', unit: 'ratio', status: 'awaiting_data', has_data: false, ...facts }, ...over });
const board = (...rows) => covenantBoard({ rows, today: TODAY }).items;

test('covenant sem medição depois do prazo entra como prazo vencido e abre a medição do período', () => {
  const item = only({ clauses: board(period()) });
  assert.deepEqual([item.rank, item.group, item.next, item.who], ['late', 'data', 'Registrar medição', 'Ana Prado']);
  assert.deepEqual(item.record, { ref: `covenant:${id(71)}`, act: 'covenants/data' });
  assert.match(item.what, /não é conformidade/);
  // Quem não pode medir vê o período, sem botão que o servidor recusaria.
  const viewer = only({ clauses: board(period()), viewer: { id: ME, role: 'viewer' } });
  assert.deepEqual([viewer.next, viewer.record.act], ['Ver período', null]);
});

test('revisão e descumprimento têm passo próprio; cláusula em dia não entra', () => {
  assert.deepEqual((({ rank, group, next }) => [rank, group, next])(only({ clauses: board(period({}, { status: 'non_compliant', has_data: true, factual_result: false })) })), ['limit', 'act', 'Tratar descumprimento']);
  assert.equal(only({ clauses: board(period({ due_on: '2027-01-10' }, { status: 'under_review', has_data: true })) }).next, 'Revisar período');
  assert.deepEqual(work({ clauses: board(period({}, { status: 'compliant', has_data: true })) }).items, []);
});

const contract = (over = {}) => ({ id: C1, title: 'Ponte', provider_name: 'Banco Alfa', product: 'credit', status: 'active', ends_on: '2027-01-15', renewal_notice_days: 60, auto_renew: false, owner_id: ME, legal_entity_id: E2, ...over });

test('renovação: aviso vencido, janela aberta, aviso desconhecido e vigência encerrada; contrato distante não entra', () => {
  const late = only({ contracts: [contract()] });
  assert.deepEqual([late.rank, late.group, late.next, late.record.ref], ['late', 'decide', 'Decidir renovação', `contrato:${C1}`]);
  assert.match(only({ contracts: [contract({ auto_renew: true })] }).what, /renova sozinho/);
  assert.equal(only({ contracts: [contract({ status: 'renewing' })] }).next, 'Acompanhar renovação');
  const window = only({ contracts: [contract({ ends_on: '2027-03-19' })] });
  assert.deepEqual([window.rank, window.when], ['due', { at: '2027-01-18', label: 'Avisar até' }]);
  // Renovação em andamento pode estar sem solicitação ou sem proposta: o texto não manda comparar o que talvez não exista.
  const going = only({ contracts: [contract({ status: 'renewing', ends_on: '2027-03-19' })] });
  assert.match(going.what, /Conclua a renovação, ou avise que não vai renovar, antes do prazo do aviso\.$/);
  assert.doesNotMatch(going.what, /proposta/);
  // Sem aviso registrado a data-limite é desconhecida: nunca vira um prazo.
  const unknown = only({ contracts: [contract({ renewal_notice_days: null })] });
  assert.deepEqual([unknown.group, unknown.when.label], ['data', 'Termina em']);
  assert.equal(only({ contracts: [contract({ ends_on: '2026-12-01' })] }).next, 'Atualizar contrato');
  assert.deepEqual(work({ contracts: [contract({ ends_on: '2028-01-15' }), contract({ status: 'ended' })] }).items, []);
  // Sem saber se já há substituto, o pedido de renovação continua e o aviso diz que pode sobrar.
  const unsure = work({ contracts: [contract({ endings_unread: true })] });
  assert.equal(unsure.items.length, 1);
  assert.match(unsure.unread[0], /já foram quitados ou têm um novo já assinado/);
  assert.deepEqual(work({ contracts: [contract()] }).unread, []);
  assert.equal(only({ contracts: [contract()], manage: false }).next, 'Ver contrato');
});

test('leitura que falhou é dita; o que está fora do acesso não é dito como falha nem como vazio', () => {
  assert.equal(work({ approvals: null, clauses: null }).unread.length, 2);
  for (const text of work({ approvals: null, clauses: null }).unread) assert.match(text, /não puderam ser lidos agora/);
  assert.deepEqual(work({ clauses: undefined }).unread, []);
  assert.match(work({ partial: true }).unread[0], /Só parte/);
});

const queue = (over = {}) => buildResolutionQueue({ entity: E1, briefing: { monitor: { enabled: true }, facts: [], material_events: [], pending_decisions: [] }, operations: { gaps: [], groups: {} }, investigations: [], tasks: [], viewer: { id: ME, role: 'finance_manager' },
  structure: { structure: { status: 'available', operations: [], coverage: [], by_currency: [] }, covenants: { status: 'available', items: [], counts: { not_measured: 0 } } }, ...over });

test('na fila da Central: o que só espera pela pessoa vem primeiro, depois o que passou do prazo e o que espera decisão', () => {
  const q = queue({ work: work({ approvals: [request({ id: id(53), rfq_id: RFQ2, viewer_can_act: false }), request()], rfqs: [rfq(), rfq({ id: RFQ2, title: 'Linha nova' })], clauses: board(period()), contracts: [contract({ ends_on: '2027-03-19' })] }) });
  assert.deepEqual(q.items.map((i) => i.rank), ['yours', 'late', 'decide', 'due']);
  assert.equal(q.items[0].reason, 'Espera a sua decisão');
  assert.equal(q.counts.decide, 3);
});

test('a mesma cláusula lida pelo Twin e pelo acompanhamento aparece uma vez, com o prazo e o passo do período', () => {
  const twin = { obligation_id: id(81), title: 'Dívida líquida / EBITDA', contract_id: C1, attention: 'awaiting_data', overdue_periods: 1, next: { due_on: '2027-03-03' } };
  const structure = { structure: { status: 'available', operations: [], coverage: [], by_currency: [] }, covenants: { status: 'available', items: [twin], counts: { not_measured: 0 } } };
  const q = queue({ structure, work: work({ clauses: board(period()) }) });
  assert.equal(q.items.length, 1);
  assert.deepEqual([q.items[0].when, q.items[0].next, q.items[0].rank], [{ at: '2026-12-03', label: 'Venceu em' }, 'Registrar medição', 'late']);
  assert.equal(q.items[0].assign.length, 1);
  assert.equal(q.items[0].who, 'Ana Prado');
  // Sem o acompanhamento, o Twin sozinho ainda diz que o prazo passou.
  assert.equal(queue({ structure }).items[0].rank, 'late');
});

test('cláusula não cumprida na revisão fica com quem trata; com exceção pedida, espera a decisão', () => {
  const twin = { obligation_id: id(81), title: 'Dívida líquida / EBITDA', legal_entity_id: null, contract_id: C1, attention: 'outside_limit', next: null, last_measurement: { waived_until: null, concluded: 'non_compliant' } };
  const structure = { structure: { status: 'available', operations: [], coverage: [], by_currency: [] }, covenants: { status: 'available', items: [twin], counts: { not_measured: 0 } } };
  const facts = { status: 'non_compliant', has_data: true, factual_result: false, measured_value: '2.5852' };
  const [treat] = queue({ structure, work: work({ clauses: board(period({}, facts)) }) }).items;
  assert.deepEqual([treat.group, treat.status.label, treat.next], ['act', 'Não conforme após revisão', 'Tratar descumprimento']);
  assert.match(treat.what, /não há exceção em vigor/);
  const row = period({}, facts);
  const asked = covenantBoard({ rows: [row], waivers: [{ period_id: row.id, status: 'requested', requested_by: ME }], today: TODAY }).items;
  const other = { id: id(98), role: 'admin' };
  const [decide] = queue({ structure, viewer: other, work: work({ clauses: asked, viewer: other }) }).items;
  assert.deepEqual([decide.group, decide.next], ['decide', 'Decidir exceção']);
  assert.equal(decide.what, 'A revisão concluiu que o limite não foi cumprido. Há um pedido de exceção à espera de decisão.');
  // Quem pediu lê que a decisão é de outra pessoa, sem um botão que o banco recusaria.
  const [mine] = queue({ structure, work: work({ clauses: asked, viewer: { id: ME, role: 'finance_manager' } }) }).items;
  assert.deepEqual([mine.next, mine.what], ['Ver período', 'A revisão concluiu que o limite não foi cumprido. Você pediu a exceção. A decisão precisa ser de outra pessoa.']);
});

test('cláusula fora do limite com exceção em vigor mantém o responsável e abre no próprio período; sem leitura, não afirma que falta responsável', () => {
  const twin = { obligation_id: id(81), title: 'Cobertura de juros', legal_entity_id: null, contract_id: C1, attention: 'outside_limit', next: null, last_measurement: { waived_until: '2027-01-19' } };
  const structure = { structure: { status: 'available', operations: [], coverage: [], by_currency: [] }, covenants: { status: 'available', items: [twin], counts: { not_measured: 0 } } };
  const waived = (over = {}) => board(period(over, { status: 'waived', has_data: true, factual_result: false, measured_value: '1.8', waiver_until: '2027-01-19' }));
  assert.deepEqual(work({ clauses: waived() }).items, [], 'exceção em vigor não tem passo pendente');
  const [item] = queue({ structure, work: work({ clauses: waived() }) }).items;
  assert.deepEqual([item.who, item.status.label, item.next, item.record.ref, item.record.act], ['Ana Prado', 'Fora do limite, com exceção', 'Ver covenant', `covenant:${id(71)}`, null]);
  assert.match(item.href, /covenants\.html/);
  assert.equal(queue({ structure, work: work({ clauses: waived({ owner_id: null }) }) }).items[0].who, 'Sem responsável');
  assert.equal(queue({ structure, work: work({ clauses: null }) }).items[0].who, 'Responsável não lido');
  // Tarefa interna aberta diz quem está com o item, mesmo sem ler as cláusulas.
  const tasks = [{ id: id(99), title: 'Revisar covenant: Cobertura de juros', status: 'open', related_type: 'contract', related_id: C1, assignee_id: ANA, assignee_name: 'Ana Prado' }];
  assert.equal(queue({ structure, tasks, work: work({ clauses: null }) }).items[0].who, 'Ana Prado');
});

test('solicitação em que a vez é da empresa entra na fila com o passo dela; a que espera instituição ou aprovador, não', () => {
  const invites = [{ provider_id: id(71), status: 'accepted' }, { provider_id: id(72), status: 'accepted' }];
  const offer = (n, valid_until) => ({ id: id(80 + n), provider_id: id(70 + n), provider_name: `Banco ${n}`, rfq_revision: 1, terms: { offered_amount: 9, valid_until } });
  const open = (over = {}) => rfq({ status: 'collecting', revision: 1, demand: { amount: 5000000 }, response_deadline: '2026-12-20', invites, proposals: [offer(1), offer(2)], ...over });
  const late = only({ rfqs: [open()] });
  assert.deepEqual([late.key, late.group, late.rank, late.status.label, late.next, late.href, late.who, late.entity_id], [`rfq:${RFQ}`, 'act', 'late', 'Prazo de resposta encerrado', 'Encerrar coleta', `/finance/rfq.html?id=${RFQ}`, 'Ana Prado', null]);
  assert.equal(late.what, '2 de 2 responderam. Falta encerrar a coleta e avaliar.');
  assert.deepEqual([late.when, late.figures[0].amount, late.figures[0].nature], [{ at: '2026-12-20', label: 'Prazo venceu em' }, '5000000', 'request']);
  // Validade vencida aparece antes de a coleta ser encerrada: depois, a instituição não envia outra versão.
  assert.match(only({ rfqs: [open({ proposals: [offer(1, '2026-12-22'), offer(2)] })] }).what, /A validade de 1 das 2 propostas venceu: confirme com as instituições/);
  const answered = only({ rfqs: [open({ response_deadline: '2026-12-30' })] });
  assert.deepEqual([answered.rank, answered.status.label, answered.when.label], ['due', 'Todas responderam', 'Respostas até']);
  assert.equal(only({ rfqs: [open({ response_deadline: '2026-12-30', invites: [invites[0], { provider_id: id(72), status: 'declined' }], proposals: [offer(1)] })] }).status.label, 'Ninguém mais a esperar');
  // Vez da instituição, contratada ou cancelada: nada a fazer aqui.
  for (const row of [open({ response_deadline: '2026-12-30', proposals: [offer(1)] }), open({ status: 'contracted' }), open({ status: 'cancelled' })]) assert.deepEqual(work({ rfqs: [row] }).items, []);
  const compare = only({ rfqs: [open({ status: 'comparing' })] }), decided = only({ rfqs: [open({ status: 'decided' })] });
  assert.deepEqual([compare.group, compare.rank, compare.next, compare.href, compare.what], ['decide', 'decide', 'Comparar', `/finance/rfq.html?id=${RFQ}#comparacao`, '2 propostas recebidas. Falta comparar, pedir aprovação e decidir.']);
  assert.deepEqual([decided.group, decided.next, decided.href], ['act', 'Registrar contrato', `/finance/rfq.html?id=${RFQ}#decisao`]);
  assert.equal(only({ rfqs: [open({ response_deadline: null, invites: [], proposals: [] })] }).next, 'Convidar');
  // Adquirência não tem valor de dívida: nenhum número entra no lugar.
  assert.deepEqual(only({ rfqs: [open({ product: 'acquiring' })] }).figures, []);
  // Só para quem conduz solicitações; rascunho, só para quem responde por ele.
  assert.deepEqual(work({ rfqs: [open()], manage: false }).items, []);
  const draft = (owner_id) => work({ rfqs: [rfq({ status: 'draft', owner_id, proposals: [], invites: [], demand: { amount: 1, purpose: 'giro' } })] }).items.map((i) => [i.rank, i.next, i.what]);
  assert.deepEqual(draft(ANA), []);
  assert.deepEqual(draft(ME), [['open', 'Completar demanda', 'Falta informar prazo desejado. É o que as instituições convidadas leem para propor. Falta completar a demanda.']]);
});

test('solicitação com pedido de aprovação na fila, ou que substitui uma operação já na fila, não ganha segunda linha', () => {
  const row = rfq({ status: 'comparing', proposals: [{ id: PROP, provider_id: id(71), provider_name: 'Banco Alfa', terms: {} }] });
  for (const status of ['pending', 'approved', 'rejected']) assert.deepEqual(work({ approvals: [request({ status })], rfqs: [row] }).items.map((i) => i.kind), ['approval'], status);
  const collecting = rfq({ status: 'collecting', revision: 1, response_deadline: '2026-12-20', invites: [{ provider_id: id(71), status: 'accepted' }], proposals: [{ id: PROP, provider_id: id(71), rfq_revision: 1, terms: {} }] });
  const ending = { facility_id: id(11), operation: 'Ponte IPCA', legal_entity_id: E1, contract_id: C1, currency: 'BRL', maturity_on: '2027-01-15', days: 22, outstanding: '4200000.00', balance_state: 'known', used: null, last_principal: '4200000.00', limit: null, state: 'request', request: { id: RFQ, title: 'Capital de giro', status: 'collecting', offers: { received: 1, late: [], unknown: 0 } } };
  const queue = (rfqs, items = [ending]) => buildResolutionQueue({ entity: E1, viewer: { id: ME, role: 'finance_manager' }, manage: true, briefing: { material_events: [], pending_decisions: [], recent_results: [], in_flight: [], facts: [] }, structure: { structure: { status: 'available', operations: [], coverage: [] }, endings: { status: 'available', items } }, work: work({ rfqs }) }).items;
  const [joined, ...rest] = queue([collecting]);
  assert.deepEqual([joined.key, joined.rank, joined.reason, rest], [`ending:${id(11)}`, 'late', 'Prazo vencido', []]);
  assert.match(joined.what, /está em coleta de propostas\. .*Falta encerrar a coleta e avaliar\.$/);
  // Outra solicitação, sem ligação com a operação, continua com a própria linha.
  assert.deepEqual(queue([{ ...collecting, id: RFQ2 }]).map((i) => i.key).sort(), [`ending:${id(11)}`, `rfq:${RFQ2}`].sort());
  assert.deepEqual(queue([collecting], []).map((i) => i.key), [`rfq:${RFQ}`]);
});
