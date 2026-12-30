// Operações que ficaram fora da conta de um cenário (ARA-51): qual, por quê e onde se resolve. Um cenário calculado só com parte
// da dívida mostra um efeito menor que o real; quem lê precisa saber de quais operações. Função pura: o motor já decidiu quem
// entra. O texto vai como lacuna da etapa; `steps` são chaves de `dataStep` e servem só à tela.
import { exposureReasonText } from './economic-impact-copy.mjs';
import { conflictText, exposureSteps, missingText } from './economic-twin-copy.mjs';
import { brDay } from './format.mjs';
import { FX_OPERATION_GAPS } from './fx-translation.mjs';
import { scheduleGapText, staleBalance } from './maturity-only.mjs';
import { startsLater } from './operation-start.mjs';

const clause = (text) => text.replace(/^./, (first) => first.toLowerCase()).replace(/\.$/, '');

/** Contratada que ainda não começou: nada a completar, mas quem lê o cenário precisa saber que ela virá. */
const laterText = (on, day = brDay) => `Começa em ${day(on)} e ainda não tem saldo: nem o crédito nem as parcelas entram na conta.`;

/** O que falta numa operação em CDI, com o nome do dado. Pode ser só o saldo: dizer "termos do contrato" mandaria ao lugar errado. `day`: formato da data na tela. */
export function exposureOutsideText(row, day = brDay) {
  if (row.begins_on) return laterText(row.begins_on, day);
  if (row.conflicts?.length) return `Os registros se contradizem: ${row.conflicts.map(conflictText).join('; ')}. Nada é calculado até a conferência.`;
  if (row.reason === 'contract_terms_incomplete' && row.missing_terms?.length) return `O que falta: ${row.missing_terms.map(missingText).join('; ')}.`;
  const text = exposureReasonText(row.reason);
  if (row.balance_as_of) return `${text} O saldo é de ${day(row.balance_as_of)}.`;
  return row.reason === 'schedule_premises_missing' && row.schedule_gaps ? `${text} O registro não permite montar as parcelas: ${row.schedule_gaps.map(missingText).join('; ')}.` : text;
}

const line = (channel, row, operation, text, steps, gap) => ({ channel, facility_id: row.facility_id ?? null, contract_id: row.contract_id ?? null, operation, text, steps, gap: gap ?? `${channel} — ${operation}: ${clause(text)}` });

/** Passos de quem está fora da conta. Em conflito, o de contrato se confere no contrato; dois saldos no mesmo instante, com um saldo novo. */
export function outsideSteps(row) {
  if (!row.conflicts?.length) return exposureSteps(row);
  return row.contract_id && row.conflicts.some((code) => !code.startsWith('balance_')) ? ['conflict'] : row.conflicts.includes('balance_conflict_same_instant') ? ['balance'] : [];
}

// Excluídas pelo motor que ainda são dívida ligada ao CDI. As demais seguem outro índice ou não estavam ativas na data.
const LEFT_OUT = ['evidence_conflict', 'currency_outside_scope', 'unknown_classification', 'starts_after_cutoff'];
export const cdiMissing = (exposures) => [...(exposures?.incomplete ?? []), ...(exposures?.excluded ?? []).filter((row) => LEFT_OUT.includes(row.reason))];
/** `exposures`: leitura do motor de CDI. A de outro índice não entra: ela não depende do CDI. */
export const cdiOutside = (exposures, nameOf, day) => cdiMissing(exposures).map((row) => line('CDI', row, nameOf(row), exposureOutsideText(row, day), outsideSteps(row)));

/** `results`: projectIpcaImpact; `gapOf` devolve a lacuna já escrita pelo motor para a mesma operação. */
export const ipcaOutside = (results, exposures, gapOf) => {
  const known = new Map((exposures ?? []).map((row) => [row.facility_id, row]));
  return (results ?? []).filter((row) => row.status !== 'calculated').map((row) => {
    const source = known.get(row.facility_id), missing = [...(row.conflicts ?? []).map(conflictText), ...(row.missing_terms ?? []).map(missingText)];
    const text = missing.length ? `O que falta: ${missing.join('; ')}.` : row.reason === 'observation_missing' ? 'Falta IPCA publicado de um dos meses da conta.' : 'O cálculo foi recusado com os termos registrados. Confira o contrato.';
    return line('IPCA', source ?? row, row.name || 'Operação sem nome', text, row.reason === 'observation_missing' ? [] : row.status === 'refused' ? ['terms'] : exposureSteps(row), gapOf(row));
  });
};

/** Operações em IPCA contratadas que ainda não começaram. O motor não as lê: a linha vem do snapshot. */
export const ipcaLater = (exposures) => (exposures ?? []).filter((row) => row.begins_on && row.indexer === 'ipca').map((row) => line('IPCA', row, row.name || 'Operação sem nome', laterText(row.begins_on), []));

/**
 * Dólar: a operação pode entrar pela metade, com o saldo convertido e sem o principal do período. `operations`: translateFx;
 * `facilities`: cadastro, para dizer quando o vencimento final cai dentro do período que a conta deixou de fora.
 */
export function fxOutside({ operations, unsupported = [], as_of: cutoff, horizon_end: end }, facilities) {
  const book = new Map((facilities ?? []).map((row) => [row.id, row]));
  const partial = (operations ?? []).filter((row) => row.schedule_status === 'schedule_unavailable' || row.balance_status === 'balance_missing').map((row) => {
    const later = row.balance_status === 'balance_missing' && cutoff ? startsLater(book.get(row.facility_id)?.starts_on, cutoff) : null;
    if (later) return line('Câmbio', row, row.operation, laterText(later), []);
    if (row.balance_status === 'balance_missing') return line('Câmbio', row, row.operation, 'Sem saldo registrado: nem o saldo nem o principal a vencer entram na conta.', ['balance']);
    const why = scheduleGapText(row.schedule_reasons), matures = book.get(row.facility_id)?.maturity_on ?? null;
    // Vencimento já passado é outra pendência: falta dizer se a dívida foi quitada ou prorrogada.
    const past = Boolean(matures && cutoff && matures < cutoff);
    const within = past ? ` O vencimento final foi em ${brDay(matures)}: confirme se a operação foi quitada ou prorrogada.` : matures && end && matures <= end ? ` O vencimento final, em ${brDay(matures)}, cai dentro do período.` : '';
    const step = past ? 'dates' : !why ? 'schedule_missing' : staleBalance(row.schedule_reasons) || row.schedule_reasons.every((code) => code.startsWith('balance_')) ? 'balance' : 'schedule';
    // `partial`: a operação entrou pela metade; as demais linhas ficaram inteiras de fora.
    return { partial: true, ...line('Câmbio', row, row.operation, `O saldo entra na conta, mas o principal a vencer não: ${why ?? 'falta o cronograma de principal'}.${within}`, [step]) };
  });
  return [...partial, ...unsupported.map((row) => line('Câmbio', row, row.operation, `Moeda ${row.currency}: o Arandu não tem fonte oficial para convertê-la.`, []))];
}

const DETAILED = 5;
/** Uma linha por operação fora da conta. Numa carteira grande as primeiras trazem o motivo e as outras são nomeadas: nenhuma some da lista. */
export const eachOutside = (rows, say) => (rows.length <= DETAILED + 1 ? rows.map(say) : [...rows.slice(0, DETAILED).map(say), `Mais ${rows.length - DETAILED} operações fora da conta: ${rows.slice(DETAILED).map((row) => row.operation).join(', ')}`]);

/** Lacunas do câmbio com o nome de cada operação no lugar de "alguma operação". */
export const fxGaps = (gaps, outside) => [...gaps.filter((gap) => !Object.values(FX_OPERATION_GAPS).includes(gap)), ...outside.map((row) => row.gap)];
/** O aviso do quadro sem a frase genérica, onde a lista das operações está à vista. O texto gravado na etapa não muda. */
export const withoutGenericGaps = (text) => Object.values(FX_OPERATION_GAPS).reduce((said, gap) => said.replace(`${gap}; `, '').replace(`; ${gap}. `, '. ').replace(`${gap}. `, ''), text);
