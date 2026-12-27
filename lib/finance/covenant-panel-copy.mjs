// Textos de um covenant do painel do Twin (covenant-panel.mjs), iguais na aba Covenants e nas consultas sem modelo.
// Pequeno de propósito: quem só escreve a linha não carrega a avaliação dos períodos.
import { moneyText } from './display-text.mjs';

const ATTENTION = { outside_limit: ['Medição fora do limite', 'danger'], awaiting_data: ['Medição em atraso', 'warning'], not_measured: ['Sem medição', 'neutral'], due_soon: ['Prazo próximo', 'warning'], ok: ['Medição dentro do limite', 'neutral'] };

/** Situação factual e tom da etiqueta. Nunca é conclusão de conformidade. */
export function covenantSituation(item) {
  const [text, tone] = ATTENTION[item.attention] ?? ['Situação não reconhecida', 'neutral'];
  return [item.last_measurement?.waived_until ? `${text}, com exceção vigente` : text, tone];
}

/** Limite, medição ou folga na unidade do covenant. Sem valor, nulo: quem chama diz o que falta. */
export function covenantValue(item, value) {
  if (value === null || value === undefined) return null;
  if (item.currency) return moneyText(value, item.currency);
  return `${Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 4 })}${{ ratio: 'x', percent: '%', x: 'x' }[item.unit] ?? (item.unit ? ` ${item.unit}` : '')}`;
}
