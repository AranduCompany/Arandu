// Rótulos e formatos da Carteira usados pela lista, pelo painel da operação e pelos formulários.
import { percent } from '../core.js';

export const SOURCES = { declared: 'Declarado pela empresa', contract: 'Contrato', import: 'Importação', integration: 'Integração', statement: 'Extrato' };
export function amount(value, currency, maximumFractionDigits = 0) {
  if (value === null || value === undefined || value === '') return '—';
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency, maximumFractionDigits }).format(Number(value));
}
export const indexerLabel = (key) => (!key ? 'Não informado' : key === 'pre' ? 'Prefixado' : key.toUpperCase());
const tight = (text) => text.replaceAll(' ', '\u00a0');
/** Taxa como foi registrada: "CDI + 2,1% a.a.", "Prefixado, 12,68% a.a." ou só o indexador. Não quebra no meio. */
export function rateText({ indexer, spread_pct_year: spread, rate_pct_year: rate }) {
  const has = (value) => value !== null && value !== undefined && value !== '';
  if (!indexer) return has(rate) ? tight(`${percent(rate)} a.a.`) : null;
  if (indexer === 'pre') return has(rate) ? `Prefixado, ${tight(`${percent(rate)} a.a.`)}` : 'Prefixado';
  return has(spread) ? tight(`${indexerLabel(indexer)} + ${percent(spread)} a.a.`) : indexerLabel(indexer);
}
