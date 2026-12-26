// Cenário guardado e os registros de hoje (ARA-51/ARA-44). Diz o que mudou nos registros da entidade desde os que o cálculo
// usou, com a mesma comparação do Digital Twin. Não recalcula o cenário nem afirma que o resultado muda. Puro.
import { covenantLines, operationLines } from './twin-changes-copy.mjs';

/** Momento dos registros usados: a gravação, ou o fim da data de corte quando ela é anterior. null sem data de gravação. */
export function savedMoment({ saved_at: saved, as_of: asOf }, endOf) {
  if (!saved || !Number.isFinite(Date.parse(saved))) return null;
  const at = new Date(saved).toISOString();
  const cutoff = asOf ? endOf(asOf) : at;
  return cutoff < at ? cutoff : at;
}

/** Uma linha por operação ou covenant que mudou, com o texto que o Digital Twin já usa. */
export function savedChange({ id, at, form = null }, comparison) {
  return {
    id, since: at, reopens: Boolean(form), unread: comparison.unread,
    operations: comparison.operations.map((row) => ({ facility_id: row.facility_id, name: row.operation, lines: operationLines(row) })),
    covenants: comparison.covenants.map((row) => ({ period_id: row.period_id ?? null, name: row.title, lines: covenantLines(row) }))
  };
}
