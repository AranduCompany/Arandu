import { contractOptions } from './contract-options.mjs';
import { references, date, label, method, facts, sourceLine, toDecide } from './presentation.mjs';
export const PERFORMANCE_METRICS=Object.freeze({implementation_timeliness:'Pontualidade de implantação',response_time:'Tempo de resposta',sla_adherence:'Adesão ao SLA',proposal_completeness:'Completude da proposta',issue_resolution:'Tempo de resolução de pendências',fee_accuracy:'Exatidão das tarifas',renewal_responsiveness:'Resposta à renovação',obligation_fulfillment:'Cumprimento de obrigações',obligation_responsiveness:'Entrega de obrigações',operational_incidents:'Incidentes operacionais',service_availability:'Disponibilidade do serviço'});
const UNITS = { percent: '%', days: ' dias', count: ' registros' };
/** Valor medido como a pessoa lê. Sem medição, "Sem dado": nunca zero. */
const amount = (value, unit) => {
  if (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))) return 'Sem dado';
  const text = Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 4 });
  return Number(value) === 1 && unit !== 'percent' ? `${text}${unit === 'days' ? ' dia' : ' registro'}` : `${text}${UNITS[unit] || ''}`;
};
const GOAL = { ge: 'no mínimo', le: 'no máximo', eq: 'igual a' };
const goalText = (m) => (m.operator && m.threshold != null ? `Meta: ${GOAL[m.operator] || label(m.operator)} ${amount(m.threshold, m.unit)}` : 'Sem meta definida');
/** Só a versão mais recente de cada dimensão vale para um período novo; as anteriores seguem nos períodos que as usaram. */
const latest = (dimensions) => [...dimensions].sort((a, b) => (b.version || 0) - (a.version || 0)).filter((d, i, all) => all.findIndex((x) => (x.dimension_key || x.id) === (d.dimension_key || d.id)) === i)
  .sort((a, b) => String(a.title).localeCompare(String(b.title), 'pt-BR'));
/** Período ainda aberto depois da data de revisão. Sem o dia de hoje, não se afirma atraso. */
const reviewLate = (p, today) => Boolean(today && p.status === 'open' && p.review_due_on && p.review_due_on < today);
/** Medições do período: quantas existem e quantas esperam a revisão de outra pessoa. Sem leitura, não se afirma nada. */
export function measureText(metrics) {
  if (!metrics) return 'Não lidas agora';
  if (!metrics.length) return 'Nenhuma dimensão';
  const measured = metrics.filter((m) => m.observation_id), waiting = measured.filter((m) => !m.review_id).length;
  return `${measured.length} de ${metrics.length}${waiting ? ` · ${waiting} para revisar` : ''}`;
}
export function presentPerformancePage({ rows, contracts, dimensions, members, next, monitor = null, today = null, ...context }) {
  const names = references({ contracts, members, ...context });
  const current = latest(dimensions);
  const closed = rows.filter((p) => p.status === 'closed');
  const forms = [{ label: 'Configurar dimensão', title: 'Dimensão acompanhada pela empresa', post: 'performance/dimension', intro: 'O que a empresa mede e como mede. Períodos já abertos seguem com a versão que usaram.',
    fields: [['dimension_key', 'Esta dimensão é', [['', 'Nova'], ...current.filter((d) => d.dimension_key).map((d) => [d.dimension_key, `Nova versão de ${d.title}`])]], ['title', 'Título', 'text', { required: true, minlength: 3 }], ['metric', 'Métrica', Object.entries(PERFORMANCE_METRICS)],
      ['unit', 'Unidade', [['percent', 'Percentual'], ['days', 'Dias'], ['count', 'Contagem']]], ['methodology', 'Como se mede e o que precisa estar coberto', 'textarea', { required: true, minlength: 10, maxlength: 2000 }]] }];
  // Sem dimensão não há o que acompanhar: a tela pede a dimensão primeiro, em vez de abrir um formulário que não conclui.
  if (current.length) forms.push({ label: 'Abrir período', primary: true, title: 'Abrir período de performance', post: 'performance/open', intro: 'Escolha o contrato, o período e o que acompanhar, com a meta combinada.',
    fields: [['contract_id', 'Contrato', contractOptions(contracts), { required: true }], ['title', 'Título', 'text', { required: true, minlength: 3 }], ['period_start', 'Início', 'date', { required: true }], ['period_end', 'Fim', 'date', { required: true }],
      ['review_due_on', 'Revisar até', 'date', { required: true }], ['owner_id', 'Responsável', [['', 'Eu'], ...members.filter((m) => ['admin', 'finance_manager', 'analyst'].includes(m.role)).map((m) => [m.user_id, m.display_name || 'Membro indisponível'])]],
      ...(closed.length ? [['previous_period_id', 'Corrige um período encerrado? Use o mesmo contrato e as mesmas datas', [['', 'Não'], ...closed.map((p) => [p.id, `${p.title} · ${date(p.period_start)} a ${date(p.period_end)}`])]]] : [])],
    targets: current.map((d) => ({ id: d.id, title: d.title, unit: d.unit, meta: PERFORMANCE_METRICS[d.metric] || 'Métrica da empresa' })) });
  else forms[0].primary = true;
  return { cards: [{ title: 'Dimensões acompanhadas', after: true, items: current.map((d) => ({ title: d.title, meta: `${PERFORMANCE_METRICS[d.metric] || 'Métrica da empresa'} · versão ${d.version}`, details: [d.methodology] })),
      lines: ['Metas e métodos são definidos pela empresa. Sem nota universal ou recomendação de banco.', 'Dados ausentes permanecem indisponíveis. A comparação exige revisão independente.'] }],
    columns: ['Período', 'Contrato', 'Estado', 'Prazo de revisão', 'Medições registradas'],
    rows: rows.map((p) => ({ id: p.id, owner_id: p.owner_id || null, tones: { 2: p.status === 'open' ? 'accent' : 'neutral', ...(reviewLate(p, today) ? { 3: 'late' } : {}) }, note: `${date(p.period_start)} a ${date(p.period_end)}`, cells: [p.title, names.contract(p.contract_id), label(p.status), `${date(p.review_due_on)}${reviewLate(p, today) ? ' (prazo ultrapassado)' : ''}`, measureText(monitor && monitor.filter((m) => m.period_id === p.id))] })), next,
    empty: { title: 'Nenhum período registrado', text: current.length ? 'Abra um período de um contrato e diga o que acompanhar.' : 'Configure primeiro o que a empresa mede; depois abra o período de um contrato.' }, forms };
}
const reason = ['reason', 'Justificativa', 'textarea', { required: true, minlength: 10, maxlength: 2000 }];
export function presentPerformanceDetail({ period: p, metrics, observations, reviews, history = [], today = null, ...context }) {
  const names = references(context);
  const dimension = (id) => metrics.find((m) => m.dimension_id === id)?.dimension_title || 'Dimensão indisponível';
  const unitOf = (id) => metrics.find((m) => m.dimension_id === id)?.unit;
  const open = p.status === 'open'; const actions = [];
  const item = (id) => `dimensao:${id}`;
  for (const m of metrics) if (open) {
    if (m.observation_id && !m.review_id) actions.push({ item: item(m.dimension_id), short: 'Revisar', primary: true, label: `Revisar: ${m.dimension_title}`, title: 'Revisão independente', post: 'performance/review', fixed: { observation_id: m.observation_id },
      intro: 'Quem registrou a medição não pode revisá-la.', fields: [['status', 'Conclusão', toDecide([m.availability === 'not_available' ? ['not_available', 'Indisponibilidade confirmada'] : ['confirmed', 'Confirmar medição'], ['rejected', 'Rejeitar']]), { required: true }], reason] });
    actions.push({ item: item(m.dimension_id), short: m.observation_id ? 'Corrigir medição' : 'Registrar medição', label: `Registrar: ${m.dimension_title}`, title: `Medição de ${m.dimension_title}`, post: 'performance/measure', fixed: { period_id: p.id, dimension_id: m.dimension_id, expected_observation_id: m.observation_id },
      intro: 'O Arandu só mede sozinho pontualidade de implantação, pendências, tarifas e entrega de obrigações (origem "Fonte interna"). As demais pedem dado declarado ou importado. Ausência não é zero.',
      fields: [['source_type', 'Origem', [['declared', 'Declarada'], ['imported', 'Importada'], ['internal', 'Fonte interna']]], ['availability', 'Disponibilidade', [['measured', 'Medida'], ['not_available', 'Indisponível']]], ['value', `Valor${UNITS[m.unit] ? ` em ${{ percent: '%', days: 'dias', count: 'registros' }[m.unit]}` : ''} (só quando medido)`, 'number', { step: 'any', min: 0 }],
        ['observed_on', 'Data observada', 'date', { required: true }], ['source_reference', 'Referência', 'text', { required: true, minlength: 3 }], ['provenance', 'Origem e método', 'textarea', { required: true, minlength: 10 }],
        ['coverage_numerator', 'Registros cobertos', 'number', { min: 0, step: 1, required: true }], ['coverage_denominator', 'Registros esperados', 'number', { min: 0, step: 1, required: true }],
        ...(m.observation_id ? [['correction_reason', 'Motivo da correção', 'textarea', { required: true, minlength: 10 }]] : [])] });
  }
  // O banco só encerra depois do fim do período e com todas as dimensões revisadas: a tela diz o que falta em vez de oferecer um botão recusado.
  const settled = (m) => ['confirmed', 'not_available'].includes(m.verification_status);
  const unmeasured = (m) => !m.observation_id || m.verification_status === 'rejected';
  const waiting = metrics.filter((m) => !settled(m));
  const running = Boolean(today && p.period_end && today < p.period_end);
  if (open && !waiting.length && !running) actions.push({ label: 'Encerrar período', primary: true, title: 'Encerrar período', post: 'performance/close', fixed: { period_id: p.id, expected_version: p.version }, intro: 'Depois de encerrado, o período só muda por um novo período de correção.', fields: [['confirm', 'Confirmar encerramento', [['false', 'Não'], ['true', 'Sim']]], reason] });
  const verdict = (m) => (!m.observation_id && m.actual == null ? { text: 'Sem medição', tone: 'neutral' } : m.verification_status === 'rejected' ? { text: 'Medição rejeitada', tone: 'danger' } : !m.verification_status ? { text: 'Aguarda revisão', tone: 'warning' }
    : m.verification_status === 'not_available' ? { text: 'Sem dado, confirmado', tone: 'neutral' } : m.target_met == null ? { text: 'Medição confirmada', tone: 'success' } : m.target_met ? { text: 'Meta atendida', tone: 'success' } : { text: 'Meta não atendida', tone: 'danger' });
  const cover = (m) => (m.coverage_denominator == null ? null : `cobertura ${m.coverage_numerator ?? 0} de ${m.coverage_denominator}`);
  const met = metrics.filter((m) => m.target_met === true).length, compared = metrics.filter((m) => m.target_met != null).length;
  return { title: p.title,
    facts: [{ label: 'Situação', value: label(p.status), note: `${date(p.period_start)} a ${date(p.period_end)}` },
      { label: 'Dimensões revisadas', value: metrics.length ? `${metrics.length - waiting.length} de ${metrics.length}` : 'Nenhuma', ...(open && waiting.length ? { tone: 'warning' } : {}) },
      { label: 'Metas atendidas', value: compared ? `${met} de ${compared}` : 'Sem comparação', note: compared && compared < metrics.length ? `${metrics.length - compared} sem comparação` : null },
      { label: open ? 'Revisar até' : 'Encerrado em', value: open ? date(p.review_due_on) : date(p.closed_at), ...(reviewLate(p, today) ? { tone: 'warning', note: 'prazo ultrapassado' } : {}) }],
    lines: open ? [waiting.length ? `Para encerrar: ${[['falta medir', waiting.filter(unmeasured)], ['falta revisar', waiting.filter((m) => !unmeasured(m))]].filter(([, list]) => list.length).map(([what, list]) => `${what} ${list.map((m) => m.dimension_title).join('; ')}`).join('. Também ')}.` : running ? `Tudo revisado. O período pode ser encerrado a partir de ${date(p.period_end)}.` : 'Tudo revisado: o período pode ser encerrado.'] : [`Encerrado por ${names.member(p.closed_by)}: ${p.close_reason || 'sem justificativa registrada'}`],
    sections: [
      { title: 'Dimensões', lead: true, empty: 'Sem dimensões.', items: metrics.map((m) => ({ id: item(m.dimension_id), title: m.dimension_title, value: amount(m.actual, m.unit), tag: verdict(m), meta: [goalText(m), cover(m)].filter(Boolean).join(' · '),
        details: [m.target_source ? `Origem da meta: ${m.target_source}` : null, m.source_reference ? `Fonte da medição: ${sourceLine(m.source_reference)}` : null, m.provenance || null, m.formula_version ? method(m.formula_version) : null].filter(Boolean) })) },
      { title: 'Comparação com outros períodos', fold: true, empty: 'Sem histórico de períodos.', items: history.map((m) => ({ title: m.dimension_title, value: amount(m.actual, m.unit), meta: [`${date(m.period_start)} a ${date(m.period_end)}`, `versão ${m.dimension_version} do método`, label(m.verification_status, 'Sem revisão'), cover(m)].filter(Boolean).join(' · ') })) },
      { title: 'Histórico de medições', fold: true, empty: 'Sem observações.', items: observations.map((o) => ({ title: `${dimension(o.dimension_id)}, ${o.revision > 1 ? `correção ${o.revision - 1}` : 'primeiro registro'}`, value: amount(o.value, unitOf(o.dimension_id)), meta: `${date(o.observed_on)} · ${names.member(o.recorded_by)}`,
        details: [`Fonte: ${sourceLine(o.source_reference)}`, o.provenance || null, `${method(o.formula_version)} · ${facts(o.source_facts)}`, o.correction_reason ? `Motivo da correção: ${o.correction_reason}` : null].filter(Boolean) })) },
      { title: 'Revisões independentes', fold: true, empty: 'Sem revisão.', items: reviews.map((r) => ({ title: label(r.status), meta: `${names.member(r.reviewed_by)} · ${date(r.reviewed_at)}`, details: [r.reason] })) }],
    fields: [{ title: 'Sobre este período', items: [['Contrato', names.contract(p.contract_id)], ['Instituição', names.provider(p.provider_id)], ['Entidade', names.entity(p.legal_entity_id)], ['Responsável', names.member(p.owner_id)], ...(p.previous_period_id ? [['Correção', 'Este período corrige um período encerrado']] : [])] }],
    links: [{ href: `/finance/contracts.html?id=${encodeURIComponent(p.contract_id)}`, text: 'Contrato' }, { href: `/finance/providers.html?provider_id=${encodeURIComponent(p.provider_id)}`, text: 'Instituição' }, { href: `/finance/spend.html?provider_id=${p.provider_id}`, text: 'Custos com a instituição' }], actions };
}
