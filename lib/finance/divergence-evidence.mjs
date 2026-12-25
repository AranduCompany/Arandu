// Evidência nova para uma revisão de divergências já concluída (ARA-43). Diz QUANDO os registros das mesmas competências mudaram
// depois da leitura que originou a missão, e quantos pagamentos ficam fora da comparação por terem sido feitos depois do corte.
//
// Só datas e contagens: não lê valores, não compara e não conclui nada. A comparação é de economic-divergence-followup.mjs, que relê
// as mesmas competências, pagas até o mesmo corte, com o que está registrado na data da observação.
const DAY = 86400000;
const instant = (value) => (typeof value === 'string' && value.includes('T') ? Date.parse(value) : NaN);

/** Primeiro dia da janela de competências: `months` meses contando o do corte. */
export function competenceStart(asOf, months) {
  const cut = new Date(`${asOf}T00:00:00Z`);
  return new Date(Date.UTC(cut.getUTCFullYear(), cut.getUTCMonth() - months + 1, 1)).toISOString().slice(0, 10);
}

/** Instante até o qual a leitura de origem conhecia os registros: a execução da etapa ou o fim do dia do corte, o que veio antes. */
export function evidenceKnownUntil({ asOf, executedAt = null }) {
  const cutoff = Date.parse(`${asOf}T00:00:00Z`) + DAY, executed = instant(executedAt);
  return new Date(Number.isFinite(executed) ? Math.min(cutoff, executed) : cutoff).toISOString();
}

/**
 * @param {{ asOf:string, months:number, knownUntil:string,
 *   payments:{id:string, entry_kind:string, reverses_payment_id?:string|null, competence:string, paid_on:string, recorded_at:string, verified_at?:string|null}[], repayments:{due_on:string, recorded_at:string}[] }} input
 *   linhas já restritas à entidade da missão.
 * @returns {{ changed_at:string|null }} instante do registro mais recente que a releitura passa a enxergar. Pagamento feito depois do
 *   corte não conta: a releitura não o compara, e avisar dele aqui prometeria uma mudança que ela não mostra.
 */
export function divergenceEvidence({ asOf, months, knownUntil, payments, repayments }) {
  const from = competenceStart(asOf, months), base = Date.parse(knownUntil);
  const inWindow = (day) => typeof day === 'string' && day >= from && day <= asOf;
  let latest = -Infinity;
  const saw = (value) => { const at = instant(value); if (at > base && at > latest) latest = at; };
  // O estorno é datado no dia em que foi feito: vale a data do pagamento que ele desfaz. Pagamento feito depois do corte só pode ter sido
  // registrado depois da leitura de origem, então está nesta mesma lista.
  const late = new Set(payments.filter((row) => row.entry_kind === 'payment' && row.paid_on > asOf).map((row) => row.id));
  for (const row of payments) {
    if (!inWindow(row.competence) || late.has(row.entry_kind === 'reversal' ? row.reverses_payment_id : row.id)) continue;
    saw(row.recorded_at); saw(row.verified_at);
  }
  for (const row of repayments) if (inWindow(row.due_on)) saw(row.recorded_at);
  return { changed_at: Number.isFinite(latest) ? new Date(latest).toISOString() : null };
}

/** Pagamentos das mesmas competências feitos depois do corte e ainda válidos: nem rejeitados na verificação, nem estornados. */
export function paidAfterCutoffCount({ asOf, months, payments }) {
  const from = competenceStart(asOf, months);
  const reversed = new Set(payments.filter((row) => row.entry_kind === 'reversal').map((row) => row.reverses_payment_id));
  return payments.filter((row) => row.entry_kind === 'payment' && row.verification_status !== 'rejected' && !reversed.has(row.id)
    && row.competence >= from && row.competence <= asOf && row.paid_on > asOf).length;
}
