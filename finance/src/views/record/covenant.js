// Covenant (ou outra obrigação) no painel: o medido contra o limite da cláusula, o prazo do período, quem revisou e as ações que
// o servidor permite. Medição sem revisão não vira conformidade, e período sem dado diz que falta dado.
import { cutoffToday, el, formatDate, formatDateTime, icon } from '../../core.js';
import { button, formDrawer, menu, mutedText, tag } from '../../ui.js';
import { OBLIGATION_KINDS, OPERATORS } from '../../../../lib/finance/covenants.mjs';
import { OWN_STEP, STEP_FORM, canTakeStep, measurementPreview, periodActions } from '../../../../lib/finance/covenant-actions.mjs';
import { hasRoom, indexMargin } from '../../../../lib/finance/covenant-room.mjs';
import { memberName } from '../shared/people.js';
import { contractLabel, definitionList, lazySection, recordLink, recordRows } from '../context-panel.js';
import { recordPage } from '../../../../lib/finance/record-links.mjs';
import { covenantValue, currentPeriods, obligationState } from './covenant-shared.js';
import { reviewHandoff, roomStudy } from './covenant-treat.js';
import { evidenceDocument, reviewEvidence } from './covenant-evidence.js';
import { sinceMeasurement } from './covenant-since.js';

const FREQUENCY = { once: 'Uma vez', monthly: 'Mensal', quarterly: 'Trimestral', annually: 'Anual' };
const WAIVER = { requested: 'Pedida', approved: 'Aprovada', rejected: 'Rejeitada', expired: 'Vencida', revoked: 'Revogada' };
const OTHER_PERIODS = 4;
/** "0,2x fora do limite." O resultado é o do banco; a distância só o acompanha. */
function measuredText(f) {
  const read = measurementPreview(f.measured_value, f);
  const distance = read && read.within === f.factual_result && Number(read.distance) ? covenantValue(read.distance, f) : null;
  return f.factual_result ? `O valor medido atende o limite${distance ? `, com folga de ${distance}` : ''}.` : `O valor medido não atende o limite${distance ? `: ${distance} fora` : ''}.`;
}
const share = (n, side) => `${n < 0.1 ? 'menos de 0,1' : `cerca de ${n.toLocaleString('pt-BR')}`}% ${side}`;
/** "EBITDA cerca de 3,5% maior ou dívida líquida cerca de 3,3% menor." Sai do índice medido; ninguém precisa digitar os valores. */
function marginText(f, title) {
  const m = indexMargin(f, title);
  if (!m || m.within !== f.factual_result) return null;
  const sides = `EBITDA ${share(m.ebitda_pct, m.within ? 'menor' : 'maior')} ou ${m.other} ${share(m.other_pct, m.within ? 'maior' : 'menor')}`;
  return m.within ? `Mudando só um lado, o índice chega ao limite com ${sides}.` : `Para voltar ao limite mudando só um lado: ${sides}.`;
}
const query = (ctx, extra) => new URLSearchParams({ organization_id: ctx.organization.id, ...extra });

export async function readRecord(ctx, { kind, id }, panel) {
  const contracts = ctx.data?.contracts ?? [];
  let period = id;
  if (kind === 'obrigacao') {
    // A busca encontra a cláusula; o painel mostra o período dela que pede atenção agora.
    const { rows } = await ctx.api(`covenants?${query(ctx, { format: 'records', obligation_id: id })}`);
    period = currentPeriods(rows ?? [])[0]?.id;
    if (!period) throw Object.assign(new Error('Cláusula sem período registrado.'), { code: 'record_not_found' });
  }
  const role = ctx.viewer?.role;
  const [data, forms] = await Promise.all([
    ctx.api(`covenants/detail?${query(ctx, { format: 'records', id: period })}`),
    // Os formulários vêm prontos do servidor, com o estado exato do período; sem eles o painel segue como leitura.
    canTakeStep(role, 'measure') ? ctx.api(`covenants/detail?${query(ctx, { id: period })}`).then((d) => d.actions ?? []).catch(() => null) : []
  ]);
  const p = data.record;
  const f = p.facts ?? {};
  const [label, tone] = obligationState(f.status);
  const contract = contracts.find((row) => row.id === p.contract_id);
  const measured = covenantValue(f.measured_value, f);
  const limit = covenantValue(f.threshold, f);
  const who = (member) => memberName(ctx.members, member);
  const acts = periodActions({ forms: forms ?? [], role, viewerId: ctx.viewer?.id, record: p, measurements: data.measurements, evidence: data.evidence, waivers: data.waivers, today: cutoffToday() });
  const early = acts.notes.find((note) => note.key === 'early');
  const gaps = [
    f.has_data ? null : !f.metric ? 'Sem evidência de entrega registrada neste período.'
      : early ? `O período ainda não terminou. A medição entra a partir de ${formatDate(early.on)}.` : 'Sem medição registrada neste período. Falta de dado não é conformidade.',
    acts.step === 'review' ? (acts.reviewByOther && acts.recordedBy === ctx.viewer?.id ? OWN_STEP.review : 'Os dados esperam a revisão de quem não os registrou.') : null,
    acts.step === 'treat' ? 'A revisão concluiu que o limite não foi cumprido e não há exceção vigente. Os caminhos são solicitar uma exceção, que outra pessoa decide; registrar nova medição, se o número estiver errado; ou mudar a dívida ou o resultado antes da próxima apuração.' : null,
    acts.notes.some((note) => note.key === 'own_waiver') ? OWN_STEP.decide : null,
    p.owner_id ? null : 'Sem responsável definido.'
  ].filter(Boolean);
  const rule = limit ? `${OPERATORS[f.operator] ?? ''} ${limit}`.trim() : null;
  const open = (form, preset = {}) => {
    const measuring = form.post === STEP_FORM.measure && f.metric;
    const preview = measuring ? el('p', { class: 'cov-preview', role: 'status', hidden: true }) : null;
    const say = (value) => {
      const read = measurementPreview(value, f);
      preview.hidden = !read;
      if (!read) return;
      const distance = Number(read.distance) ? covenantValue(read.distance, f) : null;
      preview.classList.toggle('is-outside', !read.within);
      preview.textContent = read.within ? (distance ? `Dentro do limite, com folga de ${distance}.` : 'Exatamente no limite.')
        : `${distance ? `${distance} fora do limite` : 'Fora do limite'}. O registro guarda o número; a conclusão é da revisão.`;
    };
    // Quem revisa ou decide chega aqui também direto da fila: o que está concluindo vem antes da escolha.
    const deciding = form.post === STEP_FORM.decide, seen = { period: { ...p, facts: f }, measured, rule, who, measurements: data.measurements, evidence: data.evidence };
    const evidence = deciding ? reviewEvidence(ctx, { ...seen, waiver: data.waivers?.find((w) => w.id === form.fixed?.waiver_id) }) : form.post === STEP_FORM.review && f.has_data ? reviewEvidence(ctx, seen) : null;
    const fields = !measuring ? [evidence, ...form.fields].filter(Boolean) : form.fields.flatMap(([key, label, kind, attrs = {}]) => {
      if (key === 'measured_value') return [[key, rule ? `${label} (limite ${rule})` : label, kind, { ...attrs, value: preset.measured_value ?? null, oninput: (event) => say(event.target.value) }], preview];
      // O banco aceita a apuração do fim do período até hoje.
      if (key === 'measured_on') return [[key, label, kind, { ...attrs, min: p.period_end, max: cutoffToday(), value: preset.measured_value ? cutoffToday() : null }]];
      return [[key, label, kind, preset[key] ? { ...attrs, value: preset[key] } : attrs]];
    });
    const intro = measuring ? `Período de ${formatDate(p.period_start)} a ${formatDate(p.period_end)}. ${p.source_clause}` : form.intro;
    const dialog = formDrawer(measuring ? nameOf(form) : form.title, intro, fields, async (values) => {
      await ctx.send(form.post, { organization_id: ctx.organization.id, ...form.fixed, ...Object.fromEntries(Object.entries(values).filter(([, v]) => v !== null)) });
      await panel.saved();
    }, undefined, { onUncertain: panel.saved });
    if (preview && preset.measured_value) say(preset.measured_value);
    return dialog;
  };
  const nameOf = (form) => (form.post === STEP_FORM.measure && f.has_data ? (f.metric ? 'Registrar nova medição' : 'Registrar nova evidência') : form.label);
  let periods = null;
  const readPeriods = () => (periods ??= ctx.api(`covenants?${query(ctx, { format: 'records', obligation_id: p.obligation_id })}`).catch((error) => { periods = null; throw error; }));
  const measure = [...acts.main, ...acts.more].find((form) => form.post === STEP_FORM.measure && f.metric);
  return {
    title: p.title, subtitle: `${OBLIGATION_KINDS[p.kind] ?? 'Obrigação'} · ${formatDate(p.period_start)} a ${formatDate(p.period_end)}`, page: recordPage('covenant', p.id),
    status: el('div', { class: 'context-status' }, [tag(label, tone), f.waiver_id ? mutedText(`Exceção vigente até ${formatDate(f.waiver_until)}; o resultado medido não muda.`, 'span') : null].filter(Boolean)),
    sections: [
      f.metric ? { title: 'Medido e limite', testid: 'record-measure', body: [
        el('div', { class: 'record-measure' }, [
          el('div', {}, [mutedText('Medido', 'span'), el('strong', { text: measured ?? 'Sem medição' })]),
          el('div', {}, [mutedText('Limite da cláusula', 'span'), el('strong', { text: limit ? `${OPERATORS[f.operator] ?? ''} ${limit}`.trim() : 'Não informado' })])]),
        f.factual_result === null || f.factual_result === undefined ? null : el('p', { text: `${measuredText(f)}${f.status === 'under_review' ? ' A conclusão depende da revisão.' : ''}` }),
        marginText(f, p.title) ? el('p', { text: marginText(f, p.title) }) : null
      ] } : null,
      { title: 'O que falta', testid: 'record-missing', body: gaps.length || acts.reviewByOther || !forms ? [forms ? null : el('div', { class: 'callout callout-warning compact', role: 'alert' }, [icon('alert', { size: 14 }),
        el('span', {}, [el('span', { text: 'As ações deste período não carregaram agora. ' }), el('button', { type: 'button', class: 'link-button', text: 'Tentar de novo', onclick: () => panel.reread() })])]), gaps.length ? el('ul', { class: 'impact-list', role: 'list' }, gaps.map((text) => el('li', { text }))) : null, acts.reviewByOther ? reviewHandoff(ctx, { period: p, recordedBy: acts.recordedBy }) : null].filter(Boolean) : null },
      sinceMeasurement(ctx, { period: p, facts: f, readPeriods }),
      hasRoom(f, p.title) ? { title: 'Quanto falta para o limite', testid: 'record-room', body: roomStudy(ctx, { period: p, facts: f, onUse: measure ? (preset) => open(measure, preset) : null }) } : null,
      { title: 'Registro', body: definitionList([
        ['Prazo', formatDate(p.due_on)], f.grace_until && f.grace_until !== p.due_on ? ['Tolerância', `até ${formatDate(f.grace_until)}`] : null, ['Frequência', FREQUENCY[p.frequency] ?? 'Não informada'],
        ['Responsável', p.owner_id ? who(p.owner_id) : 'Sem responsável'], ['Contrato', recordLink(ctx, 'contrato', p.contract_id, contractLabel(contract))],
        p.provider_id ? ['Instituição', recordLink(ctx, 'instituicao', p.provider_id, (ctx.data?.providers ?? []).find((row) => row.id === p.provider_id)?.name ?? 'Instituição')] : null,
        ['Cláusula', p.source_clause], ['Referência', p.source_reference]]) },
      { title: 'Medições', body: data.measurements?.length ? recordRows(data.measurements.map((m) => [covenantValue(m.measured_value, f) ?? 'Sem valor', formatDate(m.measured_on), [m.source_reference, m.provenance, `registrada por ${who(m.recorded_by)}`].filter(Boolean).join(' · '), evidenceDocument(ctx, m, p.contract_id)])) : null },
      { title: 'Evidências de entrega', body: data.evidence?.length ? recordRows(data.evidence.map((e) => [e.source_reference, formatDate(e.recorded_at), [e.provenance, `registrada por ${who(e.recorded_by)}`].filter(Boolean).join(' · '), evidenceDocument(ctx, e, p.contract_id)])) : null },
      { title: 'Revisões', body: data.reviews?.length ? recordRows(data.reviews.map((r) => [obligationState(r.status)[0], formatDateTime(r.reviewed_at), `${who(r.reviewed_by)}: ${r.reason}`])) : null },
      { title: 'Exceções', body: data.waivers?.length ? recordRows(data.waivers.map((w) => [WAIVER[w.status] ?? 'Situação não informada', `até ${formatDate(w.valid_until)}`, w.reason])) : null },
      lazySection('Outros períodos', { testid: 'record-periods', read: readPeriods,
        render: ({ rows }) => { const others = rows.filter((row) => row.id !== p.id).sort((a, b) => b.due_on.localeCompare(a.due_on)).slice(0, OTHER_PERIODS);
          return others.length ? recordRows(others.map((row) => [recordLink(ctx, 'covenant', row.id, `${formatDate(row.period_start)} a ${formatDate(row.period_end)}`), tag(...obligationState(row.facts?.status)), `Prazo ${formatDate(row.due_on)}`])) : null; } })
    ],
    // A ação do passo é a principal; clicar no verbo da lista abre o formulário dela direto.
    acts: Object.fromEntries(acts.main.map((form) => [form.post, () => open(form)])),
    actions: [acts.more.length ? menu('Mais ações do covenant', acts.more.map((form) => ({ label: nameOf(form), onClick: () => open(form) })), { visibleLabel: 'Mais' }) : null,
      ...acts.main.map((form, i) => button(nameOf(form), { variant: i === 0 && form.post === STEP_FORM[acts.step] ? 'primary' : 'secondary', onClick: () => { open(form); } })).reverse()].filter(Boolean)
  };
}
