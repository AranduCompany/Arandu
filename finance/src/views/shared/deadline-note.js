// O prazo de resposta que a pessoa está escolhendo contra o vencimento da dívida a substituir (ARA-51). Módulo pequeno de propósito:
// o assistente de criação o usa sem carregar a carteira.
import { el, formatDate, relativeDays, todayIso } from '../../core.js';
import { responseTiming, responseTimingText } from '../../../../lib/finance/refinancing-timeline.mjs';

/** Sob o campo do prazo: muda com a data escolhida, antes de salvar. Não impede a escolha. */
export function deadlineNote(input, { name, maturityOn }) {
  const note = el('p', { class: 'field-hint refinancing-note', role: 'status', dataset: { state: '' } });
  const update = () => {
    const timing = responseTiming({ deadline: input.value || null, maturityOn, asOf: todayIso() });
    note.hidden = !timing;
    if (!timing) return;
    note.dataset.state = timing.state;
    note.textContent = `${name} vence em ${formatDate(maturityOn)}, ${relativeDays(maturityOn)}. ${timing.state === 'missing' ? 'Comparar, aprovar e contratar também precisam caber até lá.' : responseTimingText(timing, input.value, formatDate)}`;
  };
  for (const type of ['input', 'change', 'field:sync']) input.addEventListener(type, update);
  update();
  return note;
}
