// Proposta de missão em seções de painel: por que importa, o que foi considerado, o que falta e o que a aprovação autoriza.
// Usada pela Central (item da fila) e pelo painel de registro.
import { pluralText } from '../../../lib/finance/display-text.mjs';
import { el, formatDate, moneyIn } from '../core.js';
import { mutedText, tag } from '../ui.js';
import { alternativeLabel } from '../../../lib/finance/mission-state.mjs';
import { missionTrail } from '../../../lib/finance/resolution-trail.mjs';
import { trailNode } from './resolution-trail.js';

const soft = (text) => mutedText(text, 'span');
const bullets = (rows) => (rows.length ? el('ul', { class: 'impact-list', role: 'list' }, rows.map((text) => el('li', { text: pluralText(text) }))) : null);

/** Onde a missão está nos oito passos. `actions` recebe a trilha e devolve os botões que a página tem para ela. */
export function missionTrailNode(ctx, { mission, task = null, outcome = null, reevaluation = null }, { actions = () => [] } = {}) {
  const trail = missionTrail({ mission, task, outcome, reevaluation, viewer: ctx.viewer, format: { money: (value) => moneyIn(value, 'BRL'), date: formatDate } });
  return trailNode(trail, { actions: actions(trail) });
}

export function missionSections(plan, { deciding = false } = {}) {
  const m = plan.materiality;
  const limit = m?.threshold_amount ? `Limite de materialidade da empresa: ${moneyIn(m.threshold_amount, m.currency ?? 'BRL')}${m.threshold_source ? ` (${m.threshold_source})` : ''}.` : null;
  return [
    { title: 'Por que importa', body: [plan.problem?.statement ? el('p', { text: plan.problem.statement }) : null, limit ? soft(limit) : null] },
    { title: 'Alternativas registradas', body: [plan.alternatives?.length ? el('ul', { class: 'context-options', role: 'list' }, plan.alternatives.map((a) => el('li', {}, [
      el('div', {}, [el('strong', { text: alternativeLabel(a.key) }), ' ', plan.proposal?.alternative === a.key ? tag('Proposta', 'accent') : null].filter(Boolean)), el('p', { text: a.description }),
      a.risks?.length ? soft(`Risco: ${a.risks.join('; ')}.`) : null].filter(Boolean)))) : null] },
    { title: 'O que falta', body: [bullets(plan.missing_information?.length ? plan.missing_information : plan.limitations ?? [])] },
    deciding && plan.action?.task_title ? { title: 'O que a aprovação autoriza', body: [el('p', { text: `Só criar a tarefa interna “${plan.action.task_title}”. Nenhum pagamento, contratação ou envio a terceiros.` })] } : null
  ].filter(Boolean);
}
