// Covenant (ou outra obrigação) no painel: o medido contra o limite da cláusula, o prazo do período, quem revisou e as ações que
// o servidor permite. Medição sem revisão não vira conformidade, e período sem dado diz que falta dado.
import { el, formatDate, formatDateTime } from '../../core.js';
import { button, formDrawer, menu, mutedText, tag } from '../../ui.js';
import { OBLIGATION_KINDS, OPERATORS } from '../../../../lib/finance/covenants.mjs';
import { memberName } from '../shared/people.js';
import { contractLabel, definitionList, lazySection, recordLink, recordRows } from '../context-panel.js';
import { recordPage } from '../../../../lib/finance/record-links.mjs';
import { covenantValue, currentPeriods, obligationState } from './covenant-shared.js';

const FREQUENCY = { once: 'Uma vez', monthly: 'Mensal', quarterly: 'Trimestral', annually: 'Anual' };
const WAIVER = { requested: 'Solicitado', approved: 'Aprovado', rejected: 'Rejeitado', expired: 'Expirado', revoked: 'Revogado' };
const OTHER_PERIODS = 4;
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
  const manage = ['admin', 'finance_manager'].includes(ctx.viewer?.role);
  const [data, forms] = await Promise.all([
    ctx.api(`covenants/detail?${query(ctx, { format: 'records', id: period })}`),
    // Os formulários vêm prontos do servidor, com o estado exato do período; sem eles o painel segue como leitura.
    manage ? ctx.api(`covenants/detail?${query(ctx, { id: period })}`).then((d) => d.actions ?? []).catch(() => []) : []
  ]);
  const p = data.record;
  const f = p.facts ?? {};
  const [label, tone] = obligationState(f.status);
  const contract = contracts.find((row) => row.id === p.contract_id);
  const measured = covenantValue(f.measured_value, f);
  const limit = covenantValue(f.threshold, f);
  const who = (member) => memberName(ctx.members, member);
  const gaps = [
    f.has_data ? null : f.metric ? 'Sem medição registrada neste período. Falta de dado não é conformidade.' : 'Sem evidência de entrega registrada neste período.',
    f.has_data && !f.review_id ? 'A medição espera a revisão de quem não a registrou.' : null, p.owner_id ? null : 'Sem responsável definido.'
  ].filter(Boolean);
  const open = (form) => formDrawer(form.title, form.intro, form.fields, async (values) => {
    await ctx.send(form.post, { organization_id: ctx.organization.id, ...form.fixed, ...Object.fromEntries(Object.entries(values).filter(([, v]) => v !== null)) });
    await panel.saved();
  }, undefined, { onUncertain: panel.saved });
  const [first, second, ...rest] = forms;
  return {
    title: p.title, subtitle: `${OBLIGATION_KINDS[p.kind] ?? 'Obrigação'} · ${formatDate(p.period_start)} a ${formatDate(p.period_end)}`, page: recordPage('covenant', p.id),
    status: el('div', { class: 'context-status' }, [tag(label, tone), f.waiver_id ? mutedText(`Exceção vigente até ${formatDate(f.waiver_until)}; o resultado medido não muda.`, 'span') : null].filter(Boolean)),
    sections: [
      f.metric ? { title: 'Medido e limite', testid: 'record-measure', body: [
        el('div', { class: 'record-measure' }, [
          el('div', {}, [mutedText('Medido', 'span'), el('strong', { text: measured ?? 'Sem medição' })]),
          el('div', {}, [mutedText('Limite da cláusula', 'span'), el('strong', { text: limit ? `${OPERATORS[f.operator] ?? ''} ${limit}`.trim() : 'Não informado' })])]),
        f.factual_result === null || f.factual_result === undefined ? null : el('p', { text: `O valor medido ${f.factual_result ? 'atende' : 'não atende'} o limite.${f.review_id ? '' : ' A conclusão depende da revisão.'}` })
      ] } : null,
      { title: 'O que falta', body: gaps.length ? el('ul', { class: 'impact-list', role: 'list' }, gaps.map((text) => el('li', { text }))) : null },
      { title: 'Registro', body: definitionList([
        ['Prazo', formatDate(p.due_on)], f.grace_until && f.grace_until !== p.due_on ? ['Tolerância', `até ${formatDate(f.grace_until)}`] : null, ['Frequência', FREQUENCY[p.frequency] ?? 'Não informada'],
        ['Responsável', p.owner_id ? who(p.owner_id) : 'Sem responsável'], ['Contrato', recordLink(ctx, 'contrato', p.contract_id, contractLabel(contract))],
        p.provider_id ? ['Instituição', recordLink(ctx, 'instituicao', p.provider_id, (ctx.data?.providers ?? []).find((row) => row.id === p.provider_id)?.name ?? 'Instituição')] : null,
        ['Cláusula', p.source_clause], ['Referência', p.source_reference]]) },
      { title: 'Medições', body: data.measurements?.length ? recordRows(data.measurements.map((m) => [covenantValue(m.measured_value, f) ?? 'Sem valor', formatDate(m.measured_on), [m.source_reference, m.provenance, `registrada por ${who(m.recorded_by)}`].filter(Boolean).join(' · ')])) : null },
      { title: 'Evidências de entrega', body: data.evidence?.length ? recordRows(data.evidence.map((e) => [e.source_reference, formatDate(e.recorded_at), [e.provenance, `registrada por ${who(e.recorded_by)}`].filter(Boolean).join(' · ')])) : null },
      { title: 'Revisões', body: data.reviews?.length ? recordRows(data.reviews.map((r) => [obligationState(r.status)[0], formatDateTime(r.reviewed_at), `${who(r.reviewed_by)}: ${r.reason}`])) : null },
      { title: 'Exceções', body: data.waivers?.length ? recordRows(data.waivers.map((w) => [WAIVER[w.status] ?? 'Situação não informada', `até ${formatDate(w.valid_until)}`, w.reason])) : null },
      lazySection('Outros períodos', { testid: 'record-periods', read: () => ctx.api(`covenants?${query(ctx, { format: 'records', obligation_id: p.obligation_id })}`),
        render: ({ rows }) => { const others = rows.filter((row) => row.id !== p.id).sort((a, b) => b.due_on.localeCompare(a.due_on)).slice(0, OTHER_PERIODS);
          return others.length ? recordRows(others.map((row) => [recordLink(ctx, 'covenant', row.id, `${formatDate(row.period_start)} a ${formatDate(row.period_end)}`), tag(...obligationState(row.facts?.status)), `Prazo ${formatDate(row.due_on)}`])) : null; } })
    ],
    actions: [rest.length ? menu('Mais ações do covenant', rest.map((form) => ({ label: form.label, onClick: () => open(form) })), { visibleLabel: 'Mais' }) : null,
      second ? button(second.label, { onClick: () => open(second) }) : null, first ? button(first.label, { variant: 'primary', onClick: () => open(first) }) : null]
  };
}
