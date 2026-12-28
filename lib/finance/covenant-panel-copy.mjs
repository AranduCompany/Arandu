// Textos de um covenant do painel do Twin (covenant-panel.mjs), iguais na aba Covenants e nas consultas sem modelo.
// Pequeno de propósito: quem só escreve a linha não carrega a avaliação dos períodos.
import { moneyText } from './display-text.mjs';

const ATTENTION = { outside_limit: ['Medição fora do limite', 'danger'], awaiting_data: ['Medição em atraso', 'warning'], not_measured: ['Sem medição', 'neutral'], due_soon: ['Prazo próximo', 'warning'], ok: ['Medição dentro do limite', 'neutral'] };

// Medição e revisão do mesmo período: a conclusão registrada por uma pessoa vale mais do que a comparação com o limite.
const CONCLUSION = { outside_limit: { non_compliant: 'Não conforme após revisão' }, ok: { compliant: 'Conforme após revisão' } };
/** O que a revisão concluiu sobre a última medição, ou nulo. Aqui ninguém conclui: só se repete o registro. */
export const covenantConclusion = (item) => CONCLUSION[item.attention]?.[item.last_measurement?.concluded] ?? null;

/** Situação e tom da etiqueta: a conclusão da revisão, quando existe, ou a leitura factual da medição. */
export function covenantSituation(item) {
  const [text, tone] = ATTENTION[item.attention] ?? ['Situação não reconhecida', 'neutral'];
  return [covenantConclusion(item) ?? (item.last_measurement?.waived_until ? `${text}, com exceção vigente` : text), tone];
}

/** Períodos que venceram sem medição, com a data do primeiro, ou nulo. O próximo prazo é de outro período e não diz isso. */
export const covenantOverdue = (item, day) => (item.overdue_periods > 0
  ? `${item.overdue_periods} ${item.overdue_periods === 1 ? 'período vencido' : 'períodos vencidos'} sem medição registrada${item.overdue_since ? `, ${item.overdue_periods > 1 ? 'o primeiro ' : ''}desde ${day(item.overdue_since)}` : ''}` : null);

/** Limite, medição ou folga na unidade do covenant. Sem valor, nulo: quem chama diz o que falta. */
export function covenantValue(item, value) {
  if (value === null || value === undefined) return null;
  if (item.currency) return moneyText(value, item.currency);
  return `${Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 4 })}${{ ratio: 'x', percent: '%', x: 'x' }[item.unit] ?? (item.unit ? ` ${item.unit}` : '')}`;
}
