// Registrar uma cláusula (ARA-34): o formulário do servidor mostrando só os campos que o tipo escolhido pede. As regras são de
// covenant-registration.mjs; aqui nada é presumido, e o que o banco recusaria é dito no campo certo antes de enviar.
import { el, formatDate, todayIso } from '../core.js';
import { drawer, emptyState, formDrawer } from '../ui.js';
import { withContractField } from './contract-field.js';
import { registerOnce } from './shared/register-once.js';
import { clauseUse, FREQUENCIES, GROUPED_UNITS, KIND_NOTES, LIMIT_WORDS, MEASURES, obligationInput, obligationProblem, OTHER_MEASURE, periodEnd, shownFields } from '../../../lib/finance/covenant-registration.mjs';

const SHORT = new Set(['unit', 'currency', 'operator', 'threshold', 'threshold_amount', 'frequency', 'first_period_start', 'first_period_end', 'first_due_on', 'grace_days', 'due_soon_days', 'owner_id']);
const line = (testid) => el('p', { class: 'muted small span-2', role: 'status', 'data-testid': testid, hidden: true });
const say = (node, text) => { node.textContent = text ?? ''; node.hidden = !text; };

/** Campos que só um tipo ou uma medida pedem. Escondido, o campo fica desligado: não é exigido nem enviado. */
const CONDITIONAL = new Set(['metric', 'unit', 'currency', 'operator', 'threshold']);

const SAME_CLAUSE = { question: 'Esta cláusula já está registrada?', intro: 'O contrato já tem uma cláusula com a mesma medida e o mesmo limite, ou com o mesmo título. Se for a mesma, registrar de novo pediria duas vezes a medição de cada período.',
  other: 'É outra cláusula: registrar', rows: (row) => [['Cláusula', row.title], row.metric ? ['Medida', row.metric] : null,
    row.threshold === undefined || row.threshold === null ? null : ['Limite', `${LIMIT_WORDS[row.operator].replace(/ \(.*$/, '')} ${Number(row.threshold).toLocaleString('pt-BR', { maximumFractionDigits: 6 })}`], ['Frequência', FREQUENCIES[row.frequency]]] };

/**
 * @param {object} form formulário de `covenants/open`, com os contratos e as pessoas da organização
 * @param {{contractStep:Node}} options o passo de quem ainda não tem contrato vigente, de onde a cláusula sairia
 */
export function openClauseForm(ctx, form, { entities, wanted = '', contractStep, onSaved, onUncertain }) {
  const choices = (form.fields.find(([key]) => key === 'contract_id')?.[2] ?? []).filter(([id]) => id);
  if (!choices.length) return drawer({ title: form.title, body: emptyState({ iconName: 'briefcase', title: 'Primeiro, o contrato', text: 'A cláusula é registrada a partir do contrato que a traz, e ainda não há contrato vigente registrado aqui.', action: contractStep }) });
  const use = line('clause-use'), until = line('clause-period');
  // Um só contrato vigente não é escolha.
  const given = withContractField(form.fields, { contracts: ctx.data.contracts, entities, wanted: wanted || (choices.length === 1 ? choices[0][0] : '') });
  const fields = given.flatMap(([key, label, kind, attrs = {}]) => {
    const spec = [key, label, key === 'owner_id' ? kind.filter(([id]) => id !== ctx.viewer?.id) : kind, { ...attrs, name: key, wide: !SHORT.has(key), required: Boolean(attrs.required) || CONDITIONAL.has(key), ...(key === 'kind' ? { note: (value) => KIND_NOTES[value] } : {}) }];
    if (key === 'kind') return [spec, ['measure', 'O que a cláusula mede', [['', 'Selecione'], ...Object.entries(MEASURES)], { name: 'measure', wide: true, required: true }]];
    if (key === 'threshold') return [spec, ['threshold_amount', 'Limite', 'money', { name: 'threshold_amount', min: null, required: true }], use];
    if (key === 'first_due_on') return [until, spec];
    return [spec];
  });

  const dialog = formDrawer(form.title, form.intro, fields, async ({ threshold_amount: amount, ...values }) => {
    const input = obligationInput(grouped() ? { ...values, threshold: amount } : values);
    const problem = obligationProblem(input, todayIso());
    if (problem) { point(problem); throw Object.assign(new Error('Falta corrigir um campo acima.'), { status: 400 }); }
    const done = await registerOnce(ctx, form.post, { organization_id: ctx.organization.id, ...form.fixed, ...Object.fromEntries(Object.entries(input).filter(([, value]) => value !== null)) }, SAME_CLAUSE);
    if (!done) return { keep: true };
    await onSaved();
    return done.existing ? { done: 'Nada foi gravado de novo: a cláusula já estava registrada.' } : null;
  }, 'Cláusula registrada. O primeiro período já está na lista.', { onUncertain, grid: 'clause-form' });

  const control = (key) => dialog.querySelector(`form [name="${key}"]`);
  const value = (key) => control(key)?.value ?? '';
  const shown = () => shownFields({ kind: value('kind'), measure: value('measure'), unit: value('unit'), frequency: value('frequency') });
  /** O limite em dinheiro ou quantidade é outro campo na tela: lê o ponto como milhar. */
  const grouped = () => shown().unit && GROUPED_UNITS.includes(value('unit'));
  /** Leva ao campo com problema. */
  function point({ key, text }) {
    const target = control(key === 'threshold' && grouped() ? 'threshold_amount' : key);
    target?.closest('.field').setError(text);
    target?.focus();
  }
  let suggested = '';
  function refresh() {
    const on = shown(), large = grouped();
    for (const [key, visible] of Object.entries({ ...on, threshold: on.threshold && !large, threshold_amount: large })) {
      const node = control(key);
      if (!node) continue;
      node.closest('.field').hidden = !visible;
      node.disabled = !visible;
    }
    // O título sugerido é a própria medida. Assim que a pessoa escreve o dela, não muda mais.
    const measure = !on.measure ? '' : value('measure') === OTHER_MEASURE ? value('metric') : MEASURES[value('measure')] ?? '';
    const title = control('title');
    if (title && title.value === suggested && measure !== suggested) { title.value = measure; suggested = measure; }
    const limit = value(large ? 'threshold_amount' : 'threshold');
    say(use, on.threshold ? clauseUse(obligationInput({ kind: value('kind'), measure: value('measure'), metric: value('metric').trim(), unit: value('unit'), operator: value('operator'), title: value('title'),
      threshold: limit !== '' && Number.isFinite(Number(limit)) ? Number(limit) : null })) : null);
    const end = periodEnd(value('first_period_start'), value('frequency'));
    say(until, end ? `O primeiro período vai até ${formatDate(end)}, e os próximos seguem sem intervalo, ${FREQUENCIES[value('frequency')].toLocaleLowerCase('pt-BR')}.`
      : value('frequency') === 'once' && value('kind') !== 'financial_covenant' ? 'Se o contrato só traz uma data, repita-a no início, no fim e no prazo.' : null);
  }
  dialog.addEventListener('input', (event) => { event.target.closest?.('.field')?.setError?.(''); refresh(); });
  dialog.addEventListener('change', refresh);
  refresh();
  return dialog;
}
