// Trilha da resolução na tela (ARA-51): o que falta agora, com a ação ao lado, e os oito passos com o que cada um registrou.
// O conteúdo vem de lib/finance/resolution-trail.mjs; aqui só se desenha. O estado de cada passo está em texto, não só na cor.
import { el, formatDateTime, icon, textSpan } from '../core.js';
import { mutedText } from '../ui.js';
import { TRAIL_STATE } from '../../../lib/finance/resolution-trail.mjs';

const MARK = { done: 'check', partial: 'check', stopped: 'alert' };

export function trailNode({ steps, headline, done }, { actions = [], level = 'h3' } = {}) {
  const buttons = actions.filter(Boolean);
  return el('section', { class: 'trail', 'aria-label': 'Andamento da resolução', 'data-testid': 'resolution-trail', 'data-step': headline.step }, [
    el('div', { class: 'trail-now', 'data-tone': headline.tone, role: 'status' }, [
      el('div', {}, [el(level, { text: headline.title }), el('p', { text: headline.text }), headline.until ? mutedText(`A aprovação vale até ${formatDateTime(headline.until)}.`) : null].filter(Boolean)),
      buttons.length ? el('div', { class: 'trail-actions' }, buttons) : null
    ].filter(Boolean)),
    el('ol', { class: 'trail-steps', role: 'list', 'aria-label': `Passos da resolução: ${done} de ${steps.length} feitos` }, steps.map((step) => el('li', { 'data-step': step.key, 'data-state': step.state, ...(step.key === headline.step ? { 'aria-current': 'step' } : {}) }, [
      el('span', { class: 'trail-mark', 'aria-hidden': 'true' }, MARK[step.state] ? icon(MARK[step.state], { size: 14 }) : null),
      el('div', {}, [el('div', { class: 'trail-label' }, [textSpan(step.label), el('span', { class: 'trail-state', text: TRAIL_STATE[step.state] })]), step.text ? el('p', { text: step.text }) : null].filter(Boolean))
    ])))
  ]);
}
