import { contractTermsFromOperation } from './decided-contract-terms.mjs';
import { DI_CONVENTIONS } from './contract-terms.mjs';
import { nationalBankHolidaysBetween } from './brazil-bank-holidays.mjs';

// Contratos de várias operações em CDI de uma vez (ARA-34). A carteira que veio de planilha não traz os termos que o cálculo do CDI
// exige, e registrar um a um segura a posição inteira. Aqui só se monta o que será gravado: o que a operação já informa vem dela, o
// resto é declarado pela pessoa. Percentual, spread, convenção, feriados e aviso prévio que faltam são recusados, nunca presumidos.
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const CALENDAR_LIMIT = 2000;
const blank = (value) => value === undefined || value === null || String(value).trim() === '';
/** Taxa do contrato: até quatro casas, a mesma precisão que a leitura do CDI aceita. */
const rate = (value, max) => { const n = Number(value); return Number.isFinite(n) && n >= 0 && n <= max && Math.abs(n * 1e4 - Math.round(n * 1e4)) < 1e-6 ? n : null; };

export const CALENDARS = Object.freeze({ national: 'Feriados bancários nacionais da vigência', none: 'Nenhum feriado' });

/**
 * Operações ativas em CDI sem contrato. `existing` conta contratos da mesma instituição e empresa que nenhuma operação usa: um deles pode
 * ser o desta, e vincular é melhor que registrar outro.
 */
export function operationsWithoutContract(facilities, contracts = []) {
  const used = new Set(facilities.map((row) => row.contract_id).filter(Boolean));
  return facilities.filter((row) => row.status === 'active' && row.indexer === 'cdi' && !row.contract_id && row.provider_id)
    .map((row) => ({ facility: row, existing: contracts.filter((c) => c.provider_id === row.provider_id && (c.legal_entity_id ?? null) === (row.legal_entity_id ?? null) && c.product === 'credit' && !used.has(c.id)).length }))
    .sort((a, b) => a.existing - b.existing || String(a.facility.name).localeCompare(String(b.facility.name), 'pt-BR'));
}

/**
 * Um contrato a partir da operação, do que a pessoa informou nela e do que declarou para todos.
 * @param {object} facility
 * @param {{ di_percentage?:any, spread_pct_year?:any, starts_on?:any, ends_on?:any, notice?:any }} input
 * @param {{ convention?:string, calendar?:string, notice?:any }} shared
 * @returns {{ errors: Record<string,string>, notes: string[], material: object|null }} erro por campo; `material` só quando não há nenhum.
 */
export function contractFromOperation(facility, input, shared) {
  const errors = {}, notes = [];
  const percentage = blank(input.di_percentage) ? null : rate(input.di_percentage, 1000), spread = blank(input.spread_pct_year) ? null : rate(input.spread_pct_year, 100);
  if (blank(input.di_percentage)) errors.di_percentage = 'Informe o percentual: 100 em "CDI + spread", 110 em "110% do CDI".';
  else if (!percentage) errors.di_percentage = 'Use um percentual maior que zero e até 1000, com até quatro casas.';
  if (blank(input.spread_pct_year)) errors.spread_pct_year = 'Informe o spread, ou 0 quando o contrato só tem o percentual do CDI.';
  else if (spread === null) errors.spread_pct_year = 'Use um spread de 0 a 100, com até quatro casas.';
  const starts = String(input.starts_on ?? ''), ends = String(input.ends_on ?? '');
  if (!DAY.test(starts)) errors.starts_on = 'Informe o início.';
  if (!DAY.test(ends)) errors.ends_on = 'Informe o fim.';
  else if (!errors.starts_on && ends < starts) errors.ends_on = 'O fim não pode anteceder o início.';
  const written = blank(input.notice) ? shared.notice : input.notice, notice = blank(written) ? NaN : Number(written);
  if (!Number.isInteger(notice) || notice < 0 || notice > 3650) errors.notice = blank(written) ? 'Informe o aviso prévio aqui ou o de todos.' : 'Use dias inteiros, de 0 a 3650.';
  if (!DI_CONVENTIONS.includes(shared.convention)) errors.convention = 'Escolha a convenção que está nos contratos.';
  if (!Object.hasOwn(CALENDARS, shared.calendar ?? '')) errors.calendar = 'Escolha os feriados que os contratos usam.';
  let calendar = null;
  if (!errors.calendar && !errors.starts_on && !errors.ends_on) {
    const days = shared.calendar === 'national' ? nationalBankHolidaysBetween(starts, ends) : [];
    calendar = days.join(',') || 'nenhum';
    if (calendar.length > CALENDAR_LIMIT) errors.ends_on = 'Vigência longa demais para listar os feriados aqui. Registre este contrato pela operação.';
  }
  if (spread !== null && !blank(facility.spread_pct_year) && Number(facility.spread_pct_year) !== spread) notes.push('Spread diferente do que está na operação: enquanto os dois não baterem, a posição não calcula esta operação.');
  if (Object.keys(errors).length) return { errors, notes, material: null };
  const terms = Object.fromEntries(contractTermsFromOperation('credit', facility).map(({ key, value }) => [key, value]));
  return { errors, notes, material: {
    product: 'credit', provider_id: facility.provider_id, legal_entity_id: facility.legal_entity_id ?? null, title: String(facility.name).trim(),
    starts_on: starts, ends_on: ends, renewal_notice_days: notice, auto_renew: false, parent_contract_id: null,
    terms: { ...terms, indexer: 'cdi', spread_pct_year: spread, di_percentage: percentage, di_convention: shared.convention, di_calendar: calendar }
  } };
}
