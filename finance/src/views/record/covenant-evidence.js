// O que está sendo revisado ou decidido, no alto do formulário: quem conclui lê o número, o limite, a fonte e quem registrou antes de
// escolher. Só o que está gravado; nada aqui sugere a conclusão.
import { el, formatDate } from '../../core.js';
import { definitionList, recordLink } from '../context-panel.js';
import { recordPage } from '../../../../lib/finance/record-links.mjs';

/** O documento guardado que sustenta o registro abre ao lado, sem fechar o formulário. */
export const evidenceDocument = (ctx, row, contractId) => (row?.document_id ? recordLink(ctx, 'documento', row.document_id, 'Abrir o documento', { href: recordPage('contrato', contractId) }) : null);

const box = (rows) => el('section', { class: 'callout callout-neutral span-2', 'aria-label': 'O que está registrado' }, definitionList(rows));

/** @param {{ period: object, measured: string|null, rule: string|null, who: (id: string) => string, measurements?: object[], evidence?: object[], waiver?: object|null }} input */
export function reviewEvidence(ctx, { period, measured, rule, who, measurements = [], evidence = [], waiver = null }) {
  const f = period.facts, row = f.metric ? measurements.find((m) => m.id === f.measurement_id) : evidence.find((e) => e.id === f.evidence_id);
  const document = evidenceDocument(ctx, row, period.contract_id);
  const number = [['Cláusula', `${period.title} · ${period.source_clause}`], ['Período', `${formatDate(period.period_start)} a ${formatDate(period.period_end)}`], ...(f.metric ? [['Medido', measured ?? 'Sem medição'], ['Limite da cláusula', rule ?? 'Não informado']] : [])];
  if (waiver) return box([...number, ['Pedida por', who(waiver.requested_by)], ['Válida até', formatDate(waiver.valid_until)], ['Justificativa', waiver.reason], ['Controles', waiver.controls || 'Não informados']]);
  return box([...number, row?.measured_on ? ['Apurado em', formatDate(row.measured_on)] : null, ['Fonte', row?.source_reference ?? 'Não informada'], row?.provenance ? ['Como foi apurado', row.provenance] : null,
    row?.recorded_by ? ['Registrado por', `${who(row.recorded_by)}${row.recorded_at ? `, em ${formatDate(row.recorded_at)}` : ''}`] : null, document ? ['Documento', document] : null]);
}
