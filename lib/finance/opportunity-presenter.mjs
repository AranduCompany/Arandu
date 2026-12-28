// Opportunity Engine: catálogo e composição server-side da worklist. Uma
// oportunidade é fato + regra versionada + fonte + data + ação possível +
// pessoa revisora. Nunca recomendação, nunca decisão: a linguagem diz o que
// disparou e qual ação uma pessoa pode avaliar.
import { day, money } from './fee-presenter.mjs';
import { pluralText } from './display-text.mjs';
import { startInvestigationHref } from './economic-investigation-copy.mjs';
import { recordPage } from './record-links.mjs';
import { ENDING_UNREAD } from './settled-contracts.mjs';

const DAY = 86400000;
/** Quanto falta, contado de hoje: o número guardado com o fato é o do dia em que a regra foi verificada e envelhece com ele. */
const away = (date, today) => {
  const left = today ? Math.round((Date.parse(date) - Date.parse(today)) / DAY) : NaN;
  return Number.isNaN(left) ? '' : left === 0 ? ' (hoje)' : left > 0 ? ` (em ${left} ${left === 1 ? 'dia' : 'dias'})` : ` (há ${-left} ${left === -1 ? 'dia' : 'dias'})`;
};

// Sinal → tema de investigação que o servidor sabe analisar. Tipo fora da lista não oferece investigação.
const SIGNAL_JOURNEY = /* @__PURE__ */ Object.freeze({
  covenant_due: 'covenants', covenant_awaiting_data: 'covenants', covenant_non_compliance: 'covenants', waiver_expiry: 'covenants',
  facility_maturity: 'commitments', repricing_window: 'refinancing', provider_concentration: 'concentration', fee_variance_review: 'costs'
});

export const OPPORTUNITY_TYPES = /* @__PURE__ */ Object.freeze({
  performance_review_due: 'Revisão de performance com prazo atingido',
  performance_sla_issue: 'Medição revisada abaixo da meta contratual',
  covenant_due: 'Covenant com prazo próximo',
  covenant_awaiting_data: 'Covenant aguardando dados',
  covenant_non_compliance: 'Não conformidade revisada',
  waiver_expiry: 'Waiver expirado',
  contractual_obligation_overdue: 'Obrigação com prazo ultrapassado',

  implementation_overdue: 'Implantação com prazo ultrapassado', implementation_blocked: 'Implantação bloqueada',
  contract_renewal: 'Renovação de contrato se aproxima', repricing_window: 'Janela de repricing se aproxima', facility_maturity: 'Vencimento de operação se aproxima',
  guarantee_review: 'Garantia vence em breve', passport_stale: 'Dados do perfil a revalidar', facility_data_stale: 'Dados de operação desatualizados',
  fee_variance_review: 'Diferença de tarifa aguardando revisão', fee_resolution_value_review: 'Diferença de tarifa resolvida: avaliar registro de valor',
  value_realization_review: 'Economia negociada sem realização registrada', proposal_count_below: 'Propostas abaixo do mínimo da sua política',
  provider_concentration: 'Concentração acima da política da sua empresa', facility_utilization: 'Utilização acima da política da sua empresa',
  approval_exception_frequency: 'Exceções de aprovação acima da sua política', contract_without_sourcing: 'Contrato sem cotação no período da sua política'
});
export const OPPORTUNITY_ACTIONS = /* @__PURE__ */ Object.freeze({
  open_sourcing: 'Avaliar abrir processo de cotação', review_contract: 'Revisar contrato', review_facility: 'Revisar operação', review_guarantee: 'Revisar garantia',
  update_passport: 'Atualizar perfil', review_fee: 'Revisar tarifa', review_value: 'Avaliar registro de valor', review_realization: 'Revisar realização',
  review_policy_exceptions: 'Revisar exceções de política', contact_provider: 'Contatar instituição'
});
export const OPPORTUNITY_STATUS = /* @__PURE__ */ Object.freeze({ open: 'Aberta', acknowledged: 'Ciente', under_review: 'Em revisão', acted: 'Ação registrada', dismissed: 'Descartada', expired: 'Expirada' });
export const OPPORTUNITY_TRANSITIONS = /* @__PURE__ */ Object.freeze({ open: ['acknowledged', 'under_review', 'dismissed'], acknowledged: ['under_review', 'acted', 'dismissed'], under_review: ['acted', 'dismissed'] });
export const DISMISSAL_REASONS = /* @__PURE__ */ Object.freeze({ not_relevant: 'Não se aplica', already_handled: 'Já tratado', data_incorrect: 'Dado incorreto na fonte', accepted_risk: 'Risco aceito pela empresa', duplicate: 'Duplicada', other: 'Outro' });
export const EXPIRY_REASONS = /* @__PURE__ */ Object.freeze({ deadline_passed: 'prazo passou', condition_cleared: 'o fato deixou de existir', rule_disabled: 'regra desativada', rule_superseded: 'regra substituída por nova versão' });
export const SOURCES = /* @__PURE__ */ Object.freeze({ contract: 'Contrato', contract_milestone: 'Marco contratual', facility: 'Operação', guarantee: 'Garantia', passport: 'Perfil', fee_variance: 'Diferença de tarifa', value_record: 'Registro de valor', rfq: 'Solicitação', provider: 'Instituição', organization: 'Organização' });
const EVENT_TYPES = /* @__PURE__ */ Object.freeze({ opened: 'Aberta', reopened: 'Reaberta', expired: 'Expirada', acknowledged: 'Ciência registrada', review_started: 'Revisão iniciada', acted: 'Ação registrada', dismissed: 'Descartada', rfq_draft_created: 'Rascunho de solicitação criado' });
// Parâmetros: limiares financeiros SEM padrão (a empresa define); janelas de
// data com padrão operacional editável, mostrado e gravado explicitamente.
export const RULES = /* @__PURE__ */ Object.freeze({
  performance_review_due: {cooldown_days:30},
  performance_sla_issue: {cooldown_days:30},
  covenant_due: {cooldown_days:30,lead_days:30},
  covenant_awaiting_data: {cooldown_days:30,lead_days:30},
  covenant_non_compliance: {cooldown_days:30,lead_days:30},
  waiver_expiry: {cooldown_days:30,lead_days:30},
  contractual_obligation_overdue: {cooldown_days:30,lead_days:30},

  implementation_overdue: { cooldown_days: 30 }, implementation_blocked: { cooldown_days: 30 },
  contract_renewal: { lead_days: 30, cooldown_days: 30 }, repricing_window: { cooldown_days: 30 }, facility_maturity: { lead_days: 120, cooldown_days: 30 },
  guarantee_review: { lead_days: 60, cooldown_days: 30 }, passport_stale: { lead_days: 30, cooldown_days: 30 }, facility_data_stale: { cooldown_days: 30 },
  fee_variance_review: { min_age_days: 0, cooldown_days: 30 }, fee_resolution_value_review: { cooldown_days: 30 }, value_realization_review: { grace_days: 30, cooldown_days: 30 },
  proposal_count_below: { min_proposals: null, cooldown_days: 30 }, provider_concentration: { max_share_pct: null, cooldown_days: 30 },
  facility_utilization: { max_utilization_pct: null, cooldown_days: 30 }, approval_exception_frequency: { window_days: null, min_count: null, cooldown_days: 30 },
  contract_without_sourcing: { lookback_months: null, cooldown_days: 30 }
});
export const PARAMETER_LABELS = /* @__PURE__ */ Object.freeze({
  lead_days: 'Antecedência (dias)', cooldown_days: 'Silêncio após descarte/ação (dias)', min_age_days: 'Idade mínima da diferença (dias)', grace_days: 'Carência após o período (dias)',
  min_proposals: 'Mínimo de propostas da sua política', max_share_pct: 'Participação máxima por instituição (%)', max_utilization_pct: 'Utilização máxima do limite (%)',
  window_days: 'Janela de observação (dias)', min_count: 'Quantidade de exceções que pede revisão', lookback_months: 'Meses sem cotação'
});

const ended = (on, today) => Boolean(today && on && String(on).slice(0, 10) < today);
const n = (v) => (v === null || v === undefined ? '—' : String(v));
/** Por que disparou, com os fatos e o parâmetro da regra (nada inferido). Sinal encerrado vem sem `today`, e então só com as datas. */
export function whyText(type, f = {}, p = {}, today = null) {
  switch (type) {
    case 'performance_review_due': return 'Chegou a data de revisar a performance da instituição. Revise as medições do período e registre a conclusão.';
    case 'performance_sla_issue': return `Medição revisada ${f.actual ?? 'indisponível'} versus meta ${f.operator || ''} ${f.threshold ?? 'indisponível'}; confira fonte e método.`;
    case 'covenant_due': if (today && f.due_on && f.due_on < today) return `O prazo do covenant era ${day(f.due_on)}${away(f.due_on, today)}. Registre os dados do período e anexe a evidência.`;
      return 'O prazo do covenant está próximo. Registre os dados do período e anexe a evidência antes do vencimento.';
    case 'covenant_awaiting_data': return 'Período devido sem dados registrados. Ausência de informação não estabelece conformidade.';
    case 'covenant_non_compliance': return 'Revisão humana registrou não conformidade com dados e evidência do período.';
    case 'waiver_expiry': return 'O waiver aprovado para este covenant venceu. Peça novo waiver ou volte a conferir a cláusula.';
    case 'contractual_obligation_overdue': return 'Prazo da obrigação e tolerância ultrapassados, sem conclusão nem waiver vigente.';

    case 'implementation_overdue': return `Prazo de implantação ultrapassado; fonte: contrato e marcos. Entrada em operação prevista ${day(f.target_go_live)}.`;
    case 'implementation_blocked': return 'Implantação com marco bloqueado ou impedimento aberto; uma pessoa deve revisar a evidência.';
    case 'contract_renewal': return `Aviso prévio em ${day(f.notice_date)}${away(f.notice_date, today)}; contrato ${ended(f.ends_on, today) ? 'terminou' : 'termina'} em ${day(f.ends_on)}; regra: avisar ${n(p.lead_days)} dias antes do aviso.`;
    case 'repricing_window': return `Revisão de taxa em ${day(f.due_on)}${away(f.due_on, today)}, antecedência do marco: ${n(f.lead_days)} dias.`;
    case 'facility_maturity': return `Vencimento em ${day(f.maturity_on)}${away(f.maturity_on, today)}; regra: ${n(p.lead_days)} dias de antecedência.`;
    case 'guarantee_review': return `Garantia ${ended(f.ends_on, today) ? 'terminou' : 'termina'} em ${day(f.ends_on)}${away(f.ends_on, today)}; regra: ${n(p.lead_days)} dias de antecedência.`;
    case 'passport_stale': return pluralText(`${n(f.fields)} campo(s) do perfil com validade até ${day(f.earliest_valid_until)}; regra: ${n(p.lead_days)} dias de antecedência.`);
    case 'facility_data_stale': return `Última verificação: ${f.verified_at ? day(f.verified_at) : 'nunca'}; a operação pede revisão a cada ${n(f.review_after_days)} dias.`;
    case 'fee_variance_review': return `Diferença de tarifa (${f.comparison_status === 'comparable' ? 'comparável' : 'não comparável'}) em ${n(f.service)}, ${day(f.period_start)} – ${day(f.period_end)}, sem revisão iniciada.`;
    case 'fee_resolution_value_review': return `Diferença confirmada por pessoa e resolvida (${money(f.variance_amount, f.currency || 'BRL')}); um registro de valor só existe se alguém o criar com linha de base e metodologia.`;
    case 'value_realization_review': return `Período encerrado em ${day(f.period_end)} sem realização verificada registrada; carência da regra: ${n(p.grace_days)} dias.`;
    case 'proposal_count_below': return pluralText(`${n(f.proposals)} proposta(s) enviada(s); mínimo da sua política: ${n(p.min_proposals)}.`);
    case 'provider_concentration': return `${n(f.share_pct)}% dos limites aprovados em ${n(f.currency)} com esta instituição; máximo da sua política: ${n(p.max_share_pct)}%.`;
    case 'facility_utilization': return `${n(f.utilization_pct)}% do limite usado em ${day(f.as_of)}; máximo da sua política: ${n(p.max_utilization_pct)}%.`;
    case 'approval_exception_frequency': return pluralText(`${n(f.exceptions)} exceção(ões) de política em ${n(p.window_days)} dias; sua política pede revisão a partir de ${n(p.min_count)}.`);
    case 'contract_without_sourcing': return `Sem solicitação do mesmo produto nos últimos ${n(p.lookback_months)} meses; contrato vigente desde ${day(f.starts_on)}.`;
    default: return 'Fato registrado pela regra.';
  }
}
// O registro que o sinal cita, e não a lista onde ele está. O motor grava o período, a implantação ou o contrato nos fatos.
export function sourceHref(o) {
  const id = o.source_object_id, f = o.current_facts || {}, one = (page, value) => (value ? `/finance/${page}.html?id=${encodeURIComponent(value)}` : null);
  const contract = () => recordPage('contrato', f.contract_id ?? (o.source_object_type === 'contract' ? id : null)) ?? '/finance/contracts.html';
  if (o.source_object_type === 'contract' && f.period_id) return one(o.opportunity_type?.startsWith('performance_') ? 'performance' : 'covenants', f.period_id);
  if (o.source_object_type === 'contract' && f.implementation_id) return one('implementations', f.implementation_id);
  return { contract, contract_milestone: contract, facility: () => recordPage('operacao', id) ?? '/finance/portfolio.html', guarantee: () => '/finance/portfolio.html',
    passport: () => '/finance/passport.html', fee_variance: () => one('fees', id), value_record: () => one('value', id), rfq: () => one('rfq', id),
    provider: () => recordPage('instituicao', id) ?? '/finance/providers.html', organization: () => '/finance/settings.html' }[o.source_object_type]?.() || null;
}
/** Registro mais próximo do fato: a cláusula, o plano ou a revisão; sem um deles, o contrato. */
const recordOf = (o) => { const f = o.current_facts || {}; return f.obligation_id ?? f.implementation_id ?? f.period_id ?? f.contract_id ?? (o.source_object_type === 'contract' ? o.source_object_id : null); };
// O que se faz no registro que o sinal cita. O verbo diz o que a pessoa vai encontrar lá; nada é executado pelo link.
const SIGNAL_ACTION = Object.freeze({
  covenant_due: 'Registrar os dados', covenant_awaiting_data: 'Registrar os dados', covenant_non_compliance: 'Tratar a cláusula', waiver_expiry: 'Rever a exceção', contractual_obligation_overdue: 'Registrar a entrega',
  performance_review_due: 'Revisar o período', performance_sla_issue: 'Ver o período', implementation_overdue: 'Ver a implantação', implementation_blocked: 'Ver a implantação',
  contract_renewal: 'Decidir a renovação', repricing_window: 'Ver o contrato', contract_without_sourcing: 'Ver o contrato', facility_maturity: 'Ver a operação', facility_data_stale: 'Atualizar a operação', facility_utilization: 'Ver a operação',
  guarantee_review: 'Ver as garantias', passport_stale: 'Atualizar o perfil', fee_variance_review: 'Revisar a diferença', fee_resolution_value_review: 'Ver a diferença', value_realization_review: 'Ver o registro de valor',
  proposal_count_below: 'Ver a solicitação', provider_concentration: 'Ver a instituição', approval_exception_frequency: 'Ver as regras'
});
const ACTIVE_SIGNAL = Object.freeze(['open', 'acknowledged', 'under_review']);
/** Renovação que já não é a pergunta (substituto assinado ou dívida encerrada): o sinal só sai quando o contrato for encerrado, e até lá diz isso. */
const renewalOver = (o, names) => (o.opportunity_type === 'contract_renewal' && ACTIVE_SIGNAL.includes(o.status) ? names?.over?.[o.source_object_id] ?? null : null);
/** Sem a conferência, o sinal segue como está e diz o que não foi visto. */
const overUnread = (o, names) => o.opportunity_type === 'contract_renewal' && ACTIVE_SIGNAL.includes(o.status) && Boolean(names?.over_unread?.includes(o.source_object_id));
const whyNow = (o, names, today) => { const over = renewalOver(o, names); return `${whyText(o.opportunity_type, o.current_facts, o.rule_snapshot?.parameters, ACTIVE_SIGNAL.includes(o.status) ? today : null)}${over ? ` ${over}: não há renovação a decidir.` : overUnread(o, names) ? ` ${ENDING_UNREAD}` : ''}`; };
/** Ação direta de um sinal ativo; encerrado ou sem registro para abrir, null. */
export function signalAction(o, names) {
  const href = sourceHref(o), label = renewalOver(o, names) ? 'Ver o contrato' : SIGNAL_ACTION[o.opportunity_type];
  return ACTIVE_SIGNAL.includes(o.status) && href && label ? { label, href } : null;
}
/** A que o sinal se refere, pelo nome: a cláusula, o plano, a operação ou o contrato, e a instituição. Sem nome lido, null. */
export function signalSubject(o, { contracts = {}, obligations = {}, plans = {}, reviews = {}, providers = {} } = {}) {
  const f = o.current_facts || {}, provider = providers[o.provider_id] ?? null;
  const contract = contracts[f.contract_id ?? (o.source_object_type === 'contract' ? o.source_object_id : null)] ?? null;
  const name = obligations[f.obligation_id] ?? plans[f.implementation_id] ?? reviews[f.period_id] ?? f.title ?? f.name ?? f.description ?? f.service ?? contract ?? null;
  return [name, provider && !String(name ?? '').includes(provider) ? provider : null].filter(Boolean).join(' · ') || null;
}

const sourceLabel = (o) => { const f = o.current_facts || {}; return f.period_id ? (o.opportunity_type?.startsWith('performance_') ? 'Abrir a revisão de performance' : 'Abrir o período do covenant') : f.implementation_id ? 'Abrir a implantação' : `Abrir ${SOURCES[o.source_object_type].toLowerCase()}`; };
function latestRules(rules) {
  const current = new Map();
  for (const r of rules) if (!current.has(r.rule_key) || current.get(r.rule_key).version < r.version) current.set(r.rule_key, r);
  return current;
}
export function presentRules(rules) {
  const current = latestRules(rules);
  return Object.keys(RULES).map((key) => {
    const r = current.get(key);
    return r ? `${OPPORTUNITY_TYPES[key]} · v${r.version} · ${r.enabled ? 'ativa' : 'desativada'} · ${Object.entries(r.parameters).map(([k, v]) => `${PARAMETER_LABELS[k]}: ${v}`).join(', ')}`
      : `${OPPORTUNITY_TYPES[key]} · não configurada${Object.values(RULES[key]).includes(null) ? ' (limiar definido pela sua empresa)' : ` (padrão operacional editável: ${Object.entries(RULES[key]).map(([k, v]) => `${PARAMETER_LABELS[k]} ${v}`).join(', ')})`}`;
  });
}
const STATUS_TONES = Object.freeze({ open: 'accent', acknowledged: 'neutral', under_review: 'warning', acted: 'success' });
/** Regras em dois grupos: as que disparam hoje e as que a empresa ainda não configurou (recolhidas). */
function ruleGroups(rules) {
  const latest = latestRules(rules);
  const parameters = (values) => Object.entries(values).map(([k, v]) => `${PARAMETER_LABELS[k]}: ${v}`).join(' · ');
  const configured = Object.keys(RULES).filter((key) => latest.has(key)).map((key) => {
    const r = latest.get(key);
    return { title: OPPORTUNITY_TYPES[key], meta: `${parameters(r.parameters)} · v${r.version}`, tag: r.enabled ? { text: 'Ativa', tone: 'success' } : { text: 'Desativada', tone: 'neutral' } };
  });
  const missing = Object.keys(RULES).filter((key) => !latest.has(key)).map((key) => ({ title: OPPORTUNITY_TYPES[key],
    meta: Object.values(RULES[key]).includes(null) ? 'O limite é definido pela sua empresa' : `Sugestão inicial, editável: ${parameters(RULES[key])}` }));
  return { items: configured, more: missing.length ? { label: `${missing.length} ${missing.length === 1 ? 'regra não configurada' : 'regras não configuradas'}`, items: missing } : null,
    note: configured.length ? null : 'Nenhuma regra configurada ainda: sem regra ativa, nenhum sinal dispara.' };
}
export function ruleForm(rules) {
  const latest = (key) => Math.max(0, ...rules.filter((r) => r.rule_key === key).map((r) => r.version));
  return { label: 'Configurar regra', title: 'Configurar regra de oportunidade', post: 'opportunities/rules',
    intro: 'Cada alteração cria uma nova versão; oportunidades já abertas guardam a versão aplicada. Limiares financeiros são da sua empresa; campos que não pertencem à regra escolhida são ignorados.',
    fields: [['rule', 'Regra (versão atual)', Object.keys(RULES).map((k) => [`${k}|${latest(k)}`, `${OPPORTUNITY_TYPES[k]} · v${latest(k)}`])], ['enabled', 'Situação', [['true', 'Ativa'], ['false', 'Desativada']]],
      ...Object.entries(PARAMETER_LABELS).map(([k, label]) => [k, label, 'number', { step: 1, min: 0 }]), ['reason', 'Justificativa', 'textarea', { required: true }]] };
}

/** As regras rodam uma vez por dia e tocam todo sinal ativo: o mais antigo diz a última volta completa. Com mais de um dia sem ela, a lista pode estar incompleta. */
function lateCheck(rows, today) {
  const last = rows.filter((o) => ACTIVE_SIGNAL.includes(o.status) && o.last_seen_at).map((o) => String(o.last_seen_at).slice(0, 10)).sort()[0];
  return last && today && Date.parse(today) - Date.parse(last) > DAY
    ? [{ title: `Regras verificadas pela última vez em ${day(last)}`, meta: 'O que foi registrado depois disso ainda não aparece aqui, e o que já foi resolvido pode continuar na lista.', tag: { text: 'Verificação atrasada', tone: 'warning' } }] : [];
}

export function presentOpportunityPage({ rows, summary, next, rules, today, names }) {
  const by = Object.fromEntries(summary.map((s) => [s.status, s]));
  const active = ACTIVE_SIGNAL;
  const sum = (key, list) => list.reduce((t, s) => t + Number(by[s]?.[key] || 0), 0);
  return {
    cards: [
      { title: 'Resumo', metrics: [
        { label: 'Ativos', value: String(sum('opportunities', active)), note: `${n(by.acknowledged?.opportunities || 0)} cientes · ${n(by.under_review?.opportunities || 0)} em revisão` },
        { label: 'Prazo vencido', value: String(sum('overdue', active)), ...(sum('overdue', active) ? { tone: 'danger' } : {}) },
        { label: 'Prazo em 30 dias', value: String(sum('due_30', active)), ...(sum('due_30', active) ? { tone: 'warning' } : {}) },
        { label: 'Com ação registrada', value: String(n(by.acted?.opportunities || 0)), note: `${n(by.dismissed?.opportunities || 0)} descartados · ${n(by.expired?.opportunities || 0)} expirados` }],
      items: lateCheck(rows, today), lines: [],
      note: 'Fato + regra da sua empresa + fonte + data. Ação possível é sugestão de trabalho para uma pessoa avaliar, nunca decisão do Arandu.' },
      { title: 'Regras da sua empresa', after: true, lines: [], ...ruleGroups(rules), actions: [ruleForm(rules)] }
    ],
    columns: ['Sinal', 'Por que disparou', 'Prazo', 'Ação possível', 'Estado'],
    // Na lista, o botão da linha já diz o que fazer; a sugestão da regra continua no detalhe e para quem lê a API.
    quiet: [3],
    rows: rows.map((o) => ({ id: o.id, note: signalSubject(o, names), owner_id: names?.owners?.[recordOf(o)] ?? null, action: signalAction(o, names), tones: { 4: STATUS_TONES[o.status] || 'neutral', ...(o.deadline && o.deadline < today && active.includes(o.status) ? { 2: 'late' } : {}) }, cells: [OPPORTUNITY_TYPES[o.opportunity_type], whyNow(o, names, today), o.deadline ? `${day(o.deadline)}${o.deadline < today && active.includes(o.status) ? ' (vencido)' : ''}` : '—',
      OPPORTUNITY_ACTIONS[o.possible_action], `${OPPORTUNITY_STATUS[o.status]}${o.expiry_reason ? ` · ${EXPIRY_REASONS[o.expiry_reason]}` : ''}`],
      // Aditivo (Radar): vínculos canônicos da linha, sem dado derivado novo.
      // null significa "não vinculado na fonte", nunca zero ou "em dia".
      context: { status: o.status, opportunity_type: o.opportunity_type, deadline: o.deadline || null, overdue: Boolean(o.deadline && o.deadline < today && active.includes(o.status)),
        provider_id: o.provider_id || null, legal_entity_id: o.legal_entity_id || null, source_object_type: o.source_object_type || null,
        source_href: sourceHref(o), linked_rfq_id: o.linked_rfq_id || null } })),
    next,
    empty: { title: 'Nenhuma oportunidade no filtro', text: 'Sem regra ativa nada dispara. Configure as regras da sua empresa: elas são verificadas uma vez por dia e só usam fatos registrados.' },
    options: { opportunity_type: Object.entries(OPPORTUNITY_TYPES), status: Object.entries(OPPORTUNITY_STATUS), source: Object.entries(SOURCES) },
    forms: []
  };
}

export function presentOpportunityDetail({ opportunity: o, events = [], reviewers = [], entity = null, names, today = null }) {
  const over = renewalOver(o, names), asOf = ACTIVE_SIGNAL.includes(o.status) ? today : null, fact = (facts) => whyText(o.opportunity_type, facts, o.rule_snapshot?.parameters, asOf);
  const subject = signalSubject(o, names);
  const p = o.rule_snapshot?.parameters || {};
  const actions = (OPPORTUNITY_TRANSITIONS[o.status] || []).map((to) => ({
    label: { acknowledged: 'Marcar como ciente', under_review: 'Iniciar revisão', acted: 'Registrar ação tomada', dismissed: 'Descartar' }[to], title: OPPORTUNITY_STATUS[to], post: 'opportunities/transition',
    fixed: { opportunity_id: o.id, expected_status: o.status, to_status: to },
    intro: to === 'acted' ? 'Registre o que uma pessoa fez. O Arandu não executa ações nem decide.' : null,
    fields: [...(to === 'under_review' ? [['reviewer_id', 'Revisor (administração ou gestão financeira com acesso à entidade)', [['', 'Eu mesmo'], ...reviewers.map((m) => [m.user_id, m.display_name || 'Membro'])]]] : []),
      ...(to === 'dismissed' ? [['dismissal_reason', 'Motivo do descarte', Object.entries(DISMISSAL_REASONS), { required: true }]] : []),
      ...(to === 'acted' ? [['resolution', 'O que foi feito', 'textarea', { required: true }]] : []), ['note', 'Nota (opcional)', 'textarea']]
  }));
  if (['contract', 'contract_milestone'].includes(o.source_object_type) && ['open', 'acknowledged', 'under_review'].includes(o.status) && !o.linked_rfq_id && !over) {
    actions.push({ label: 'Criar rascunho de solicitação', title: 'Criar rascunho de solicitação a partir do contrato', post: 'opportunities/rfq', fixed: { opportunity_id: o.id },
      intro: 'Cria só um rascunho com a demanda do contrato de origem. Nenhum convite é enviado; revisão, edição e envio continuam humanos.',
      fields: [['confirmed', 'Confirmo criar o rascunho', 'checkbox', { required: true }]] });
  }
  return {
    title: OPPORTUNITY_TYPES[o.opportunity_type],
    lines: [whyNow(o, names, today), ...(over ? [] : [`Ação possível: ${OPPORTUNITY_ACTIONS[o.possible_action]} (sugestão de trabalho, sem execução automática).`])],
    fields: [{ title: 'Por que este sinal existe', items: [
      ...(subject ? [['Sobre', subject]] : []),
      ['Situação', `${OPPORTUNITY_STATUS[o.status]}${o.expiry_reason ? `: ${EXPIRY_REASONS[o.expiry_reason]}` : ''}${o.reopen_count ? `, reaberta ${o.reopen_count} ${Number(o.reopen_count) === 1 ? 'vez' : 'vezes'}` : ''}`], ['Prazo', o.deadline ? day(o.deadline) : 'Sem prazo'],
      // O fato de quando disparou só se repete se mudou desde então.
      ...(fact(o.facts_snapshot) === fact(o.current_facts) ? [] : [['Quando disparou', whyText(o.opportunity_type, o.facts_snapshot, p)]]),
      ['Regra da empresa', `${Object.entries(p).map(([k, v]) => `${PARAMETER_LABELS[k]}: ${v}`).join('; ') || 'Sem parâmetros'}. Versão ${o.rule_version}.`],
      ['Origem', `${SOURCES[o.source_object_type]}${/^[A-Z]{1,3}$/.test(o.discriminator ?? '') ? ` em ${o.discriminator}` : ''}. Aberta em ${day(o.opened_at)}, vista em ${day(o.last_seen_at)}.`], ['Empresa', entity || 'Grupo inteiro'],
      ...(o.resolution ? [['Ação registrada', o.resolution]] : []), ...(o.dismissal_reason ? [['Descarte', DISMISSAL_REASONS[o.dismissal_reason]]] : []),
      ...(o.cooldown_until ? [['Silêncio', `Até ${day(o.cooldown_until)}, salvo mudança material dos fatos.`]] : [])] }],
    links: [sourceHref(o) && { href: sourceHref(o), text: sourceLabel(o) }, o.linked_rfq_id && { href: `/finance/rfq.html?id=${encodeURIComponent(o.linked_rfq_id)}`, text: 'Abrir o rascunho de solicitação' },
      o.legal_entity_id && SIGNAL_JOURNEY[o.opportunity_type] && { href: startInvestigationHref({ journey: SIGNAL_JOURNEY[o.opportunity_type], entity: o.legal_entity_id }), text: 'Investigar este tema' }].filter(Boolean),
    sections: [{ title: 'Histórico', empty: 'Sem eventos.', items: events.map((e) => `${day(e.created_at)} ${String(e.created_at).slice(11, 16)} UTC · ${EVENT_TYPES[e.event_type] ?? 'Atualização'}${e.from_status ? ` · ${OPPORTUNITY_STATUS[e.from_status] || e.from_status} → ${OPPORTUNITY_STATUS[e.to_status] || e.to_status}` : ''}${e.actor_id ? '' : ' · motor'}${e.note ? ` · ${e.note}` : ''}`) }],
    graph: o.source_object_type === 'provider' ? { type: 'provider', id: o.provider_id, kind: 'opportunity', title: 'Contexto da instituição' } : null,
    actions
  };
}
