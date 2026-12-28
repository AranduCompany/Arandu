// Provider Qualification — composição server-side. Linguagem: "qualificado
// segundo as exigências da sua empresa", "evidência aceita", "exceção
// aprovada". Nunca "aprovado pelo Arandu", nunca "verificado pelo Arandu",
// nunca recomendação de provedor. Puro: recebe linhas já autorizadas.
import { toDecide } from './presentation.mjs';
import { brDay } from './format.mjs';
import { AREAS, CATEGORIES, STATUS, TRANSITIONS, EVIDENCE_STATUS, EVIDENCE_SOURCES, EXCEPTION_STATUS, readiness, effectiveStatus } from './qualification.mjs';

const day = (v) => brDay(v);
const pairs = (map) => Object.entries(map);
const STATE = { met: { text: 'Atendida', tone: 'success' }, excepted: { text: 'Com exceção', tone: 'warning' }, under_review: { text: 'Aguarda revisão', tone: 'warning' }, missing: { text: 'Sem evidência aceita', tone: 'danger' } };
const EVIDENCE_TONES = { accepted: 'success', submitted: 'warning', rejected: 'danger', expired: 'danger' };
const EXCEPTION_TONES = { approved: 'success', requested: 'warning', rejected: 'danger', expired: 'danger' };
const EVENTS = { opened: 'Qualificação aberta', transition: 'Situação alterada', evidence_recorded: 'Evidência registrada', evidence_reviewed: 'Evidência revisada', exception_requested: 'Exceção pedida', exception_decided: 'Exceção decidida', expired: 'Validade encerrada' };

export function qualificationForms({ providers, entities, members, requirements }) {
  const owners = members.filter((m) => ['admin', 'finance_manager', 'analyst'].includes(m.role)).map((m) => [m.user_id, m.display_name || m.user_id]);
  return [
    { label: 'Abrir qualificação', primary: true, title: 'Abrir qualificação de instituição', post: 'qualifications/open',
      intro: 'Uma qualificação por instituição, categoria e entidade (vazio = grupo). As exigências aplicáveis são as definidas pela sua empresa para a categoria e a entidade.',
      fields: [['provider_id', 'Instituição', [['', 'Selecione'], ...providers.map((p) => [p.id, p.name])], { required: true }], ['category', 'Categoria', pairs(CATEGORIES)],
        ['legal_entity_id', 'Entidade (vazio = grupo)', [['', 'Grupo'], ...entities.map((e) => [e.id, e.legal_name])]], ['owner_id', 'Responsável', [['', 'Eu'], ...owners]],
        ['review_due_on', 'Revisar até', 'date']] },
    { label: 'Nova exigência', title: 'Nova exigência de qualificação', post: 'qualifications/requirement',
      intro: 'Exigência da SUA empresa (o Arandu não define critério de qualificação). Versões são imutáveis; editar cria nova versão. Só administração.',
      fields: [['area', 'Área', pairs(AREAS)], ['title', 'Exigência', 'text', { required: true, maxlength: 200 }], ['description', 'Como comprovar', 'textarea', { maxlength: 2000 }],
        ['category', 'Categoria', pairs(CATEGORIES)], ['legal_entity_id', 'Entidade (vazio = grupo)', [['', 'Grupo'], ...entities.map((e) => [e.id, e.legal_name])]],
        ['validity_days', 'Validade da evidência (dias, vazio = sem validade)', 'number', { min: 1, max: 3650, step: 1 }], ['critical', 'Exigência crítica', [['false', 'Não'], ['true', 'Sim']]]] },
    ...(requirements.length ? [{ label: 'Aposentar exigência', title: 'Aposentar exigência', post: 'qualifications/retire-requirement',
      intro: 'A exigência deixa de valer para novas decisões; evidências já registradas continuam no histórico.',
      fields: [['requirement_id', 'Exigência ativa', requirements.map((r) => [r.id, `${AREAS[r.area]} · ${r.title} · v${r.version}`])]] }] : [])
  ];
}

const STATUS_TONES = Object.freeze({ pending_internal_review: 'warning', pending_provider: 'accent', in_progress: 'accent', qualified: 'success', qualified_with_conditions: 'success', expired: 'danger', rejected: 'danger', suspended: 'danger' });
/** Data de revisão que passou. Quem foi recusada não espera revisão. */
const reviewLate = (q, today) => Boolean(today && q.review_due_on && q.review_due_on < today && q.status !== 'rejected');
export function presentQualificationPage({ rows, providers, entities, members, requirements, next, today }) {
  const counts = {};
  for (const r of rows) { const s = effectiveStatus(r, today); counts[s] = (counts[s] || 0) + 1; }
  const expiring = rows.filter((r) => ['qualified', 'qualified_with_conditions'].includes(r.status) && r.valid_until && r.valid_until >= today && r.valid_until <= new Date(Date.parse(`${today}T00:00:00Z`) + 30 * 864e5).toISOString().slice(0, 10)).length;
  const names = new Map(providers.map((p) => [p.id, p.name]));
  const ents = new Map(entities.map((e) => [e.id, e.legal_name]));
  return {
    cards: [
      { title: 'Qualificação de instituições', metrics: [...Object.entries(counts).map(([k, v]) => ({ label: STATUS[k], value: String(v), ...(STATUS_TONES[k] === 'danger' || STATUS_TONES[k] === 'warning' ? { tone: STATUS_TONES[k] } : {}) })), { label: 'Vencem em 30 dias', value: String(expiring), ...(expiring ? { tone: 'warning' } : {}) }],
        lines: ['Qualificação registra exigências da sua empresa, evidências e a decisão de uma pessoa. Não escolhe instituição nem substitui verificação especializada (KYC/KYB/sanções).'] },
      { title: 'Exigências ativas da empresa', after: true, items: requirements.map((r) => ({ title: r.title, tag: r.critical ? { text: 'Crítica', tone: 'warning' } : null,
        meta: [AREAS[r.area], CATEGORIES[r.category], r.legal_entity_id ? ents.get(r.legal_entity_id) || 'entidade' : null, r.validity_days ? `validade ${r.validity_days} dias` : null, `v${r.version}`].filter(Boolean).join(' · ') })),
        lines: requirements.length ? [] : ['Nenhuma exigência definida: sem exigência, nenhuma qualificação pode ser decidida como atendida.'] }
    ],
    columns: ['Instituição', 'Categoria', 'Escopo', 'Estado', 'Válida até', 'Revisar até'],
    rows: rows.map((r) => ({ id: r.id, tones: { 3: STATUS_TONES[effectiveStatus(r, today)] || 'neutral', ...(reviewLate(r, today) ? { 5: 'late' } : {}) }, cells: [names.get(r.provider_id) || r.provider_id, CATEGORIES[r.category], r.legal_entity_id ? ents.get(r.legal_entity_id) || 'Entidade' : 'Grupo', STATUS[effectiveStatus(r, today)], day(r.valid_until), `${day(r.review_due_on)}${reviewLate(r, today) ? ' (prazo ultrapassado)' : ''}`] })),
    next,
    empty: { title: 'Nenhuma qualificação no escopo', text: 'Abra uma qualificação para registrar exigências atendidas, evidências e a decisão.' },
    options: { status: pairs(STATUS), category: pairs(CATEGORIES) },
    forms: qualificationForms({ providers, entities, members, requirements })
  };
}

export function presentQualificationDetail({ qualification: q, provider, entity, requirements, evidence, exceptions, events, today }) {
  const ready = readiness(requirements, evidence, exceptions, today);
  const reqTitle = new Map(requirements.map((r) => [r.id, r.title]));
  const status = effectiveStatus(q, today);
  const actions = [];
  const open = ['not_started', 'in_progress', 'pending_provider', 'pending_internal_review', 'qualified', 'qualified_with_conditions'].includes(q.status);
  const item = (id) => `exigencia:${id}`;
  // Cada exigência traz as próprias ações: a pessoa não escolhe de novo, num formulário, o que acabou de ler.
  for (const r of ready.items) {
    if (open) actions.push({ item: item(r.requirement_id), short: 'Registrar evidência', label: `Registrar evidência: ${r.title}`, title: `Evidência de ${r.title}`, post: 'qualifications/evidence', fixed: { qualification_id: q.id, requirement_id: r.requirement_id },
      intro: 'Evidência é fato com origem e validade. Resultado de serviço especializado (KYC/KYB/sanções) entra como evidência externa, com o nome do serviço; o Arandu não faz essa verificação.',
      fields: [['source', 'Origem', pairs(EVIDENCE_SOURCES)], ['external_service', 'Serviço externo (só para origem externa)', 'text', { maxlength: 80 }],
        ['evidence_reference', 'Referência da evidência', 'text', { required: true, maxlength: 200 }], ['valid_until', 'Válida até (vazio = validade da exigência)', 'date']] });
    if (open && ['missing', 'under_review'].includes(r.state) && !exceptions.some((x) => x.requirement_id === r.requirement_id && x.status === 'requested')) actions.push({ item: item(r.requirement_id), short: 'Pedir exceção', label: `Pedir exceção: ${r.title}`, title: `Exceção para ${r.title}`, post: 'qualifications/exception', fixed: { qualification_id: q.id, requirement_id: r.requirement_id },
      intro: 'Exceção é temporária (até 366 dias), exige motivo e é decidida por outra pessoa. Com exceção, a decisão só pode ser "qualificado com condições".',
      fields: [['reason', 'Motivo', 'textarea', { required: true, maxlength: 2000 }], ['compensating_controls', 'Controles compensatórios', 'textarea', { maxlength: 2000 }], ['expires_on', 'Vence em', 'date', { required: true }]] });
  }
  for (const e of evidence.filter((x) => x.status === 'submitted')) actions.push({ item: `evidencia:${e.id}`, short: 'Revisar', label: `Revisar evidência: ${e.evidence_reference}`, title: 'Revisar evidência', post: 'qualifications/evidence-review', fixed: { evidence_id: e.id },
    intro: `${reqTitle.get(e.requirement_id) || 'Exigência'} · ${e.evidence_reference}. Quem registrou a evidência não pode aceitá-la (segregação de funções). Recusar exige motivo.`,
    fields: [['status', 'Resultado', toDecide([['accepted', 'Aceitar'], ['rejected', 'Recusar']]), { required: true }], ['reason', 'Motivo (obrigatório para recusar)', 'textarea', { maxlength: 1000 }]] });
  for (const x of exceptions.filter((e) => e.status === 'requested')) actions.push({ item: `excecao:${x.id}`, short: 'Decidir', label: `Decidir exceção: ${reqTitle.get(x.requirement_id) || 'Exigência'}`, title: 'Decidir exceção', post: 'qualifications/exception-decision', fixed: { exception_id: x.id },
    intro: `${reqTitle.get(x.requirement_id) || 'Exigência'} · até ${day(x.expires_on)}. Quem pediu não decide a própria exceção.`,
    fields: [['status', 'Decisão', toDecide([['approved', 'Aprovar'], ['rejected', 'Recusar']]), { required: true }], ['reason', 'Motivo', 'textarea', { required: true, maxlength: 1000 }]] });
  const targets = (TRANSITIONS[q.status] || []).filter((to) => !['qualified', 'qualified_with_conditions'].includes(to) || ready.allowed.includes(to));
  if (targets.length) actions.push({ label: 'Mudar estado / decidir', primary: ready.items.length > 0 && ready.allowed.length > 0 && q.status === 'pending_internal_review', title: 'Mudar estado ou decidir', post: 'qualifications/transition', fixed: { qualification_id: q.id, expected_status: q.status },
    intro: `Decisão é humana e auditada (administração ou gestão financeira). ${ready.missing ? `${ready.missing === 1 ? 'Falta 1 exigência' : `Faltam ${ready.missing} exigências`}: decisão de qualificar indisponível.` : ready.excepted ? 'Há exceção aprovada: só "qualificado com condições".' : 'Todas as exigências atendidas.'}`,
    fields: [['to_status', 'Novo estado', toDecide(targets.map((t) => [t, STATUS[t]])), { required: true }], ['reason', 'Justificativa (obrigatória para decisões)', 'textarea', { maxlength: 2000 }], ['conditions', 'Condições (obrigatórias para "com condições")', 'textarea', { maxlength: 2000 }], ['valid_until', 'Válida até (opcional; nunca além da evidência mais curta)', 'date']] });
  const covered = ready.met + ready.excepted, total = ready.items.length;
  const deciding = ['not_started', 'in_progress', 'pending_provider', 'pending_internal_review'].includes(q.status);
  const shown = new Set(ready.items.map((r) => r.requirement_id));
  const pending = ready.items.filter((r) => ['missing', 'under_review'].includes(r.state)).map((r) => r.title);
  return {
    title: `${provider?.name || 'Instituição'} · ${CATEGORIES[q.category]} · ${entity || 'Grupo'}`,
    facts: [
      { label: 'Situação', value: STATUS[status], ...(['warning', 'danger'].includes(STATUS_TONES[status]) ? { tone: STATUS_TONES[status] } : {}) },
      { label: 'Exigências cobertas', value: total ? `${covered} de ${total}` : 'Nenhuma', note: ready.excepted ? `${ready.excepted} com exceção` : null, ...(total && covered < total ? { tone: 'warning' } : {}) },
      { label: q.valid_until ? 'Válida até' : 'Revisar até', value: q.valid_until ? day(q.valid_until) : day(q.review_due_on), note: q.valid_until && q.review_due_on ? `revisar até ${day(q.review_due_on)}${reviewLate(q, today) ? ', prazo ultrapassado' : ''}` : reviewLate(q, today) ? 'prazo ultrapassado' : null, ...(reviewLate(q, today) ? { tone: 'warning' } : {}) }
    ],
    lines: [
      ...(status !== q.status ? [`${STATUS[status]} (registrada como ${STATUS[q.status]}; validade encerrada em ${day(q.valid_until)}).`] : []),
      ...(deciding ? [!total ? 'Qualificar indisponível: sua empresa ainda não definiu exigência para esta categoria.' : pending.length ? `Qualificar indisponível até atender as pendências: ${pending.join('; ')}.`
        : q.status === 'pending_internal_review' ? `Desfechos permitidos agora: ${ready.allowed.map((a) => STATUS[a]).join(', ')}. A decisão é de uma pessoa.` : 'Exigências cobertas. Leve para a revisão interna para decidir.'] : []),
      ...(q.decided_at ? [`Decisão em ${day(q.decided_at)}: ${q.decision_reason}`] : []),
      ...(q.conditions ? [`Condições: ${q.conditions}`] : [])
    ],
    sections: [
      { title: 'Exigências', lead: true, empty: 'Nenhuma exigência aplicável: defina exigências da empresa.', items: ready.items.map((r) => ({ id: item(r.requirement_id), title: r.title, tag: STATE[r.state],
        meta: [AREAS[r.area], r.critical ? 'crítica' : null, r.valid_until ? `vale até ${day(r.valid_until)}` : null].filter(Boolean).join(' · ') })) },
      { title: 'Evidências', lead: evidence.some((e) => e.status === 'submitted'), empty: 'Nenhuma evidência registrada.', items: evidence.map((e) => ({ id: `evidencia:${e.id}`, title: e.evidence_reference, tag: { text: EVIDENCE_STATUS[e.status], tone: EVIDENCE_TONES[e.status] || 'neutral' },
        meta: `${reqTitle.get(e.requirement_id) || 'Exigência'}${shown.has(e.requirement_id) ? '' : ' (não se aplica mais)'}`,
        details: [`${e.external_service ? `Serviço especializado externo: ${e.external_service}` : EVIDENCE_SOURCES[e.source]} · registrada em ${day(e.created_at)}${e.valid_until ? ` · vale até ${day(e.valid_until)}` : ''}`, e.review_reason ? `Revisão: ${e.review_reason}` : null].filter(Boolean) })) },
      { title: 'Exceções', lead: exceptions.some((x) => x.status === 'requested'), empty: 'Nenhuma exceção.', items: exceptions.map((x) => ({ id: `excecao:${x.id}`, title: reqTitle.get(x.requirement_id) || 'Exigência', tag: { text: EXCEPTION_STATUS[x.status], tone: EXCEPTION_TONES[x.status] || 'neutral' }, meta: `Vale até ${day(x.expires_on)}`,
        details: [`Motivo: ${x.reason}`, x.compensating_controls ? `Controles: ${x.compensating_controls}` : null, x.decision_reason ? `Decisão: ${x.decision_reason}` : null].filter(Boolean) })) },
      { title: 'Histórico', fold: true, empty: 'Sem eventos.', items: events.map((e) => ({ title: EVENTS[e.event_type] || 'Mudança registrada', meta: e.created_at,
        details: [[e.from_status ? `${STATUS[e.from_status] || 'Situação anterior'} →` : null, e.to_status ? STATUS[e.to_status] || EVIDENCE_STATUS[e.to_status] || EXCEPTION_STATUS[e.to_status] || null : null].filter(Boolean).join(' '), e.reason || null].filter(Boolean) })) }
    ],
    links: [{ href: `/finance/providers.html?provider_id=${q.provider_id}`, text: 'Abrir instituição' }],
    actions
  };
}
