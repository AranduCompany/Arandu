// Resumo do evento material do CDI a partir da evidência gravada pelo monitor (di-monitor-v1). Não recalcula nada:
// só ordena e nomeia o que foi registrado. Evidência ausente ou malformada devolve null, nunca zero.
const CENTS = /^-?\d{1,18}$/;
const RATE = /^\d{1,3}\.\d{1,8}$/;
const fromCents = (value) => { const n = BigInt(value); const abs = n < 0n ? -n : n; return `${n < 0n ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`; };
const size = (row) => { const n = BigInt(row.delta_cents); return n < 0n ? -n : n; };

export function materialEventSummary(metadata) {
  const before = metadata?.before?.annual_pct, after = metadata?.after?.annual_pct;
  const rate = RATE.test(String(before)) && RATE.test(String(after)) ? { before: String(before), after: String(after), on: metadata.after.date ?? null } : null;
  const recorded = Array.isArray(metadata?.exposures) ? metadata.exposures : [];
  const rows = recorded.filter((e) => CENTS.test(String(e?.delta_cents)));
  const exposures = rows.sort((a, b) => (size(b) > size(a) ? 1 : size(b) < size(a) ? -1 : String(a.name).localeCompare(String(b.name)))).map((e) => ({
    facility_id: e.facility_id ?? null, name: e.name || 'Operação sem nome', delta: fromCents(e.delta_cents), horizon_months: Number.isInteger(e.horizon_months) ? e.horizon_months : null, material: e.material === true }));
  if (!rate && !exposures.length) return null;
  return { rate, exposures, material_total: exposures.filter((e) => e.material).length, not_calculated: (Array.isArray(metadata?.gaps) ? metadata.gaps.length : 0) + recorded.length - rows.length };
}
