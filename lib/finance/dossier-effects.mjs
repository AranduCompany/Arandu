// Efeito das propostas no caixa, na dívida e no covenant, em frases para o dossiê da análise (ARA-51). Puro: não calcula nada novo,
// só escreve o que os planos guardados, counterparty-effect e covenant-proposals-v1 já trouxeram, na ordem recebida.
import { brl } from './economic-impact-copy.mjs';
import { displayPeriod } from './display-period.mjs';
import { ratioText } from './covenant-proposals.mjs';
import { COVERAGE_PERIODS } from './coverage-proposals.mjs';

const share = (bps) => (bps === null ? null : `${(bps / 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`);
const lower = (text) => text.charAt(0).toLocaleLowerCase('pt-BR') + text.slice(1);
const size = (value) => brl(String(value).replace('-', ''));

const outcomeText = (outcome, stressed, label, partial) => (outcome
  ? `menor saldo ${brl(outcome.lowest.balance)} em ${displayPeriod(outcome.lowest.month)}, saldo no fim ${brl(outcome.closing)}${partial ? ' (sem as tarifas)' : ''}${stressed ? `; com ${label}, menor saldo ${brl(stressed.lowest.balance)} e saldo no fim ${brl(stressed.closing)}` : ''}`
  : 'não calculado');

/** Um plano guardado: premissas no título, uma frase por alternativa e o que mudou depois. `versions`: versão atual de cada proposta. */
export function cashPlanText(plan, versions = new Map()) {
  const line = (label, outcome, stressed, partial = false) => `${label}: ${outcomeText(outcome, stressed, plan.stressed?.label, partial)}.`;
  const lines = plan.base || plan.proposals.some((item) => item.outcome) ? [line('Sem proposta', plan.base, plan.stressed), ...plan.proposals.map((item) => line(`Com ${item.label}`, item.outcome, item.stressed, item.fees_known === false)),
    ...(plan.loss ? [line(`Sem ${plan.loss.institution}, que cobra ${brl(plan.loss.called)} em ${displayPeriod(plan.loss.on)}`, plan.loss.outcome, plan.loss.stressed),
      ...plan.loss.proposals.map((item) => line(`Sem ${plan.loss.institution}, com ${item.label}`, item.outcome, item.stressed, item.fees_known === false))] : [])]
    : ['Guardado sem caixa e entradas declarados: não há saldo a mostrar.'];
  if (plan.settles?.interest_note) lines.push(plan.settles.interest_note);
  for (const item of plan.proposals) {
    const now = versions.get(item.proposal_id);
    if (now !== item.version) lines.push(now === undefined ? `${item.label} não está mais entre as propostas desta comparação.` : `${item.label} foi calculada com a versão ${item.version ?? 'não informada'}; a atual é a ${now ?? 'não informada'}.`);
    for (const check of item.checks ?? []) lines.push(`${item.label}: ${check.text}`);
  }
  const changed = (plan.changes?.operations?.length ?? 0) + (plan.changes?.covenants?.length ?? 0);
  if (changed) lines.push(`${changed === 1 ? '1 registro da carteira mudou' : `${changed} registros da carteira mudaram`} depois deste cálculo.`);
  if (plan.changes === null) lines.push('Não foi possível conferir se os registros mudaram depois deste cálculo.');
  if (plan.changes?.unread?.length) lines.push('Parte dos registros não pôde ser conferida contra este plano.');
  return { title: plan.title, premises: [plan.entity_name, `corte em ${displayPeriod(plan.as_of)}`, `${plan.horizon_months} ${plan.horizon_months === 1 ? 'mês' : 'meses'}`, plan.received_on ? `crédito em ${displayPeriod(plan.received_on)}` : null,
    plan.settles ? `quita ${plan.settles.operation}` : null, plan.minimum_cash ? `caixa mínimo de ${brl(plan.minimum_cash)}` : null].filter(Boolean).join(' · '), lines };
}

const WITHOUT = { other_currency: 'proposta em outra moeda, fora desta conta', currency_missing: 'proposta sem moeda informada, fora desta conta' };
/** Dívida com cada instituição antes e depois. `effect`: saída de counterpartyEffect, na moeda da conta (só BRL tem frase). */
export function debtEffectText(effect) {
  return effect.rows.map((row) => {
    if (row.after === null) return `${row.name}: ${WITHOUT[row.reason] ?? 'sem o valor da proposta não há conta'}.`;
    const before = row.before !== null ? `${brl(row.before)} (${share(row.before_bps)} da dívida)` : row.without_balance ? 'operação sem saldo registrado' : 'nenhuma dívida registrada';
    return `${row.name}: de ${before} para ${brl(row.after)} (${share(row.after_bps)}).`;
  });
}

/** A conta de covenant que a pessoa fez na comparação, com os valores que ela informou. */
export function covenantStudyText({ study, title, limit, settled = null }) {
  const { declared } = study, coverage = study.kind === 'coverage', name = lower((coverage ? study.expense : study.debt).name);
  const premises = [coverage ? `valores de ${COVERAGE_PERIODS[study.months]}` : null, `EBITDA de ${brl(declared.ebitda)}`, `${name} de ${brl(coverage ? declared.expense : declared.debt)}`, coverage && declared.cdi_pct !== null ? `CDI de ${declared.cdi_pct.toLocaleString('pt-BR', { maximumFractionDigits: 4 })}% ao ano` : null,
    settled ? `quitação de ${settled}${!coverage ? '' : declared.payoff_interest === null ? ', sem os juros dela informados' : `, com ${brl(declared.payoff_interest)} de juros a menos`}` : null].filter(Boolean);
  const say = (reading) => (reading.ratio === null ? `sem ${coverage ? 'despesa' : 'dívida'}` : `${ratioText(reading.ratio, study.threshold)}, ${reading.within ? `dentro do limite, com folga de ${size(reading.room)}${coverage ? ' de despesa' : ''}` : coverage ? `abaixo do mínimo, com ${size(reading.room)} de despesa além do que ele permite` : `acima do limite em ${size(reading.room)}`}`);
  const both = (cases) => cases.map((reading, index) => (study.bases[index].key === 'stress' ? `com EBITDA ${study.bases[index].drop_pct.toLocaleString('pt-BR')}% menor, ${say(reading)}` : say(reading))).join('; ');
  return { title: `${title}, limite ${limit}`, premises: `Valores informados nesta sessão: ${premises.join(', ')}.`,
    lines: [`Hoje: ${both(study.today)}.`, ...study.rows.map((row) => (row.amount === null ? row.text ? `${row.name}: ${lower(row.text)}` : `${row.name}: ${WITHOUT[row.reason] ?? 'sem o valor da proposta não há conta'}.`
      : `Com ${row.name}${coverage ? `, mais ${brl(row.amount)} de juros no período` : ''}: ${both(row.cases)}.`))],
    note: coverage ? 'Soma os juros dos primeiros meses de cada proposta. Tarifas, tributos e rendimento do dinheiro em caixa ficam fora.' : study.debt.net ? 'Supõe que o dinheiro novo sai do caixa; mantido em caixa, ele não muda a dívida líquida.' : null };
}
