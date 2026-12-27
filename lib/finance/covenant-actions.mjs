// O que a pessoa pode fazer num período de covenant agora, na ordem do que falta (ARA-51). Função pura.
//
//  - os papéis e a independência espelham o banco (fin_obligation_require, fin_review_obligation, fin_covenant_waiver), que
//    confere tudo de novo na gravação; aqui só se evita oferecer um botão que ele vai recusar, e se diz por quê;
//  - quem mediu não conclui a revisão, e quem pediu a exceção não a decide: a tela aponta para outra pessoa.
import { BOARD_STEPS, periodStep } from './covenant-board.mjs';
import { covenantComparison } from './covenants.mjs';
import { covenantHeadroom } from './covenant-panel.mjs';

const MANAGERS = ['admin', 'finance_manager'];
const EDITORS = [...MANAGERS, 'analyst'];
const [DATA, REVIEW, WAIVER, DECIDE] = ['covenants/data', 'covenants/review', 'covenants/waiver', 'covenants/decide-waiver'];
export const STEP_FORM = Object.freeze({ decide: DECIDE, treat: WAIVER, measure: DATA, deliver: DATA, review: REVIEW });
const CONCLUSIONS = ['compliant', 'non_compliant'];
const withoutConclusion = (form) => ({ ...form, fields: form.fields.map(([key, label, kind, attrs]) => [key, label, key === 'status' && Array.isArray(kind) ? kind.filter(([value]) => !CONCLUSIONS.includes(value)) : kind, attrs]) });

/** Papel basta para o passo? Usado na lista, que não sabe quem mediu. */
export const canTakeStep = (role, step) => (step === 'measure' || step === 'deliver' ? EDITORS : MANAGERS).includes(role);

/** O passo é seu pelo papel, mas não pela independência: o banco exige outra pessoa. */
export const OWN_STEP = Object.freeze({ review: 'Você registrou os dados. A revisão precisa ser de outra pessoa.', decide: 'Você pediu a exceção. A decisão precisa ser de outra pessoa.' });
/** O próximo passo de uma cláusula do acompanhamento para quem está olhando. `own`: por que não é dessa pessoa. */
export function boardStep(item, viewer) {
  const own = canTakeStep(viewer?.role, item.step) && item.by && item.by === viewer?.id ? OWN_STEP[item.step] ?? null : null;
  const able = !own && canTakeStep(viewer?.role, item.step);
  return { able, own, label: able ? BOARD_STEPS[item.step].label : 'Ver período', text: own ?? BOARD_STEPS[item.step].text };
}

/**
 * @param {{forms?:object[], role?:string, viewerId?:string, record:object, measurements?:object[], evidence?:object[], waivers?:object[], today:string}} input
 * @returns {{step:string|null, main:object[], more:object[], notes:string[], recordedBy:string|null, reviewByOther:boolean}}
 */
export function periodActions({ forms = [], role, viewerId, record, measurements = [], evidence = [], waivers = [], today }) {
  const f = record.facts ?? {};
  const requested = waivers.filter((w) => w.status === 'requested');
  const step = periodStep(record, requested.length > 0, today);
  const current = f.metric ? measurements.find((m) => m.id === f.measurement_id) : evidence.find((e) => e.id === f.evidence_id);
  const recordedBy = current?.recorded_by ?? null;
  const mine = Boolean(recordedBy) && recordedBy === viewerId;
  const early = Boolean(f.metric) && String(record.period_end) > today;
  const notes = [];
  const main = [], more = [];
  if (early && EDITORS.includes(role)) notes.push({ key: 'early', on: record.period_end });
  for (const form of forms) {
    if (form.post === DATA) { if (EDITORS.includes(role) && !early) main.push(form); continue; }
    if (form.post === WAIVER) { if (EDITORS.includes(role)) (step === 'treat' ? main : more).push(form); continue; }
    if (!MANAGERS.includes(role)) continue;
    if (form.post === REVIEW) { if (f.has_data && !mine) main.push(form); else more.push(withoutConclusion(form)); continue; }
    if (form.post === DECIDE) {
      const asked = requested.find((w) => w.id === form.fixed?.waiver_id);
      if (asked?.requested_by === viewerId) notes.push({ key: 'own_waiver' }); else main.push(form);
      continue;
    }
    more.push(form);
  }
  const rank = (form) => (form.post === STEP_FORM[step] ? 0 : 1);
  main.sort((a, b) => rank(a) - rank(b));
  // Só o passo do momento, e no máximo mais uma ação, ficam à vista.
  return { step, main: main.slice(0, 2), more: [...main.slice(2), ...more], notes, recordedBy, reviewByOther: step === 'review' && (mine || !MANAGERS.includes(role)) };
}

/** Leitura do valor digitado contra a cláusula, antes de gravar. Sem número ou sem limite, nada é dito. */
export function measurementPreview(value, facts = {}) {
  const within = covenantComparison(value, facts.operator, facts.threshold);
  if (within === null) return null;
  const headroom = covenantHeadroom(String(value), facts.operator, facts.threshold);
  return { within, distance: headroom === null ? null : headroom.replace('-', '') };
}
