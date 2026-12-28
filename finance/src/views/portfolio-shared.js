// Rótulos e formatos da Carteira usados pela lista, pelo painel da operação e pelos formulários.
import { formatDate, percent } from '../core.js';
import { indexerLabel } from '../../../lib/finance/economic-twin-copy.mjs';

export { indexerLabel };

export const SOURCES = { declared: 'Declarado pela empresa', contract: 'Contrato', import: 'Importação', integration: 'Integração', statement: 'Extrato' };
export function amount(value, currency, maximumFractionDigits = 0) {
  if (value === null || value === undefined || value === '') return '—';
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency, maximumFractionDigits }).format(Number(value));
}
/** Último saldo de uma operação, para conferir o número novo que está sendo copiado. Antes do primeiro, a referência é o principal contratado. */
export function lastBalanceText({ facility, last }, when = '') {
  const money = (value) => amount(value, facility.currency, 2);
  if (!last) return `Nenhum saldo registrado ainda.${Number(facility.principal_amount) > 0 ? ` Principal contratado: ${money(facility.principal_amount)}${facility.starts_on ? `, com início em ${formatDate(facility.starts_on)}` : ''}.` : ''}`;
  const owed = last.outstanding_amount ?? null, used = last.used_limit_amount ?? null;
  return `Último: ${[owed === null ? null : used === null ? money(owed) : `${money(owed)} de saldo`, used === null ? null : `${money(used)} de limite usado`].filter(Boolean).join(' e ')} em ${[formatDate(last.as_of), when].filter(Boolean).join(', ')}.`;
}
const tight = (text) => text.replaceAll(' ', '\u00a0');
/** Taxa como foi registrada: "CDI + 2,1% a.a.", "Prefixado, 12,68% a.a." ou só o indexador. Não quebra no meio. */
export function rateText({ indexer, spread_pct_year: spread, rate_pct_year: rate }) {
  const has = (value) => value !== null && value !== undefined && value !== '';
  if (!indexer) return has(rate) ? tight(`${percent(rate)} a.a.`) : null;
  if (indexer === 'pre') return has(rate) ? `Prefixado, ${tight(`${percent(rate)} a.a.`)}` : 'Prefixado';
  return has(spread) ? tight(`${indexerLabel(indexer)} + ${percent(spread)} a.a.`) : indexerLabel(indexer);
}
