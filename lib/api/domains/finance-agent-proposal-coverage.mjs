// Consulta do Economic Agent e da investigação: cada proposta de crédito contra um covenant de cobertura de juros (ARA-51, ARA-31).
// A conta é a da tela de comparação (coverage-proposals-v1). EBITDA, despesa, período, CDI e juros da operação quitada são os que a
// pessoa escreveu. Não grava, não estima resultado contábil e não ordena propostas.
import { closedSchema } from '../../finance/economic-agent.mjs';
import { todayUtc } from '../../finance/economic-twin.mjs';
import { ratioText, validEbitdaDrop } from '../../finance/covenant-proposals.mjs';
import { COVERAGE_PERIODS, COVERAGE_PROPOSALS_METHODOLOGY, coverageLimit, coverageWithProposals, validCdi } from '../../finance/coverage-proposals.mjs';
import { OPERATORS } from '../../finance/covenants.mjs';
import { brl } from '../../finance/economic-impact-copy.mjs';
import { changeDay } from '../../finance/twin-changes-copy.mjs';
import { SHOWN, amount, clausesNamed, covenantClauses, name, proposalIds, registeredTitles, same, size } from './finance-agent-proposal-debt.mjs';
import { readCounterparties } from './finance-counterparties.mjs';
import { cashProposals, expiredOffersText, requestText } from './finance-proposal-cash.mjs';

const TOOL = 'compare_proposal_interest_coverage';
const REQUIRED = ['covenant_title', 'ebitda_brl', 'interest_expense_brl', 'period_months'];
const KEYS = [...REQUIRED, 'proposal_ids', 'cdi_pct', 'ebitda_drop_pct', 'settles_operation', 'payoff_interest_brl'];
// O período também vale escrito por extenso.
const PERIOD_WORDS = { 3: ['trimestre', 'trimestral', 'três meses'], 6: ['semestre', 'semestral', 'seis meses'], 12: ['anual', 'doze meses', 'um ano', 'no ano', 'do ano'] };
/** O período vale por extenso, como "12 meses" ou no próprio campo da investigação; um 6 de "dólar a 6,00" não é período. */
export const periodSaid = (texts, months) => texts.some((said) => new RegExp(`(?<![\\d.,])${months}\\s*(?:meses|mês|mes)(?!\\p{L})|_months"\\s*:\\s*${months}(?!\\d)`, 'iu').test(said) || PERIOD_WORDS[months].some((word) => said.toLowerCase().includes(word)));
const pct = (value) => `${value.toLocaleString('pt-BR', { maximumFractionDigits: 4 })}%`;

const schema = closedSchema({
  covenant_title: { type: 'string', minLength: 3, maxLength: 200 },
  ebitda_brl: { type: 'number', minimum: 0, maximum: 1e13 }, interest_expense_brl: { type: 'number', minimum: 0, maximum: 1e13, description: 'Despesa financeira ou de juros do mesmo período do EBITDA, como a cláusula define.' },
  period_months: { type: 'integer', enum: [3, 6, 12], description: 'Meses a que o EBITDA e a despesa se referem.' },
  proposal_ids: { type: 'array', minItems: 1, maxItems: SHOWN, items: { type: 'string' }, description: 'Identificadores de list_credit_proposals. Sem eles, entram todas, na ordem do registro.' },
  cdi_pct: { type: 'number', minimum: 0, maximum: 100, description: 'CDI anual em %, constante, para as propostas em CDI. Somente se a pessoa escreveu.' },
  ebitda_drop_pct: { type: 'number', minimum: 0, maximum: 100, description: 'Queda do EBITDA em %, somente se a pessoa escreveu.' },
  settles_operation: { type: 'string', minLength: 3, maxLength: 200, description: 'Nome da operação atual que a contratação quita, somente se a pessoa disse isso.' },
  payoff_interest_brl: { type: 'number', minimum: 0, maximum: 1e13, description: 'Juros dessa operação no período, somente se a pessoa escreveu. Sem eles, continuam na despesa.' }
}, REQUIRED, (v) => {
  const has = (key) => Object.hasOwn(v, key);
  return Object.keys(v).every((key) => KEYS.includes(key)) && REQUIRED.every(has) && name(v.covenant_title) && amount(v.ebitda_brl) && v.ebitda_brl > 0 && amount(v.interest_expense_brl) && Object.hasOwn(COVERAGE_PERIODS, v.period_months)
    && (!has('proposal_ids') || proposalIds(v.proposal_ids)) && (!has('cdi_pct') || validCdi(v.cdi_pct)) && (!has('ebitda_drop_pct') || validEbitdaDrop(v.ebitda_drop_pct))
    && (!has('settles_operation') || name(v.settles_operation)) && (!has('payoff_interest_brl') || has('settles_operation') && amount(v.payoff_interest_brl) && v.payoff_interest_brl <= v.interest_expense_brl);
});

/** Covenants ativos da entidade, ou do nível do grupo, que pedem uma cobertura mínima de juros. */
export const coverageClauses = async (token, scope) => (await covenantClauses(token, scope)).filter((row) => coverageLimit(row.facts, row.title));
const nextMonthStart = (day) => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 1)).toISOString().slice(0, 10);

/** @param {{token:string, organizationId:string, entityId:string, entityLabel:string, asOf:string, written:() => number[], quoted:(text:string) => boolean, said:(months:number) => boolean}} scope */
export function proposalCoverageTools({ token, organizationId, entityId, entityLabel, asOf, written, quoted, said }) {
  const callout = (tone, text) => ({ type: 'callout', tone, text, tool: TOOL });
  const refuse = (error, data, gap, coverage = 'none') => ({ error, data, coverage, coverage_gaps: [gap], sources: [] });
  return { [TOOL]: {
    description: 'Cobertura de juros (EBITDA sobre despesa financeira) com cada proposta de crédito recebida: soma à despesa informada os juros dos primeiros meses da proposta, na mesma quantidade de meses do período, e mostra o índice contra o mínimo do covenant e a folga, também sob queda do EBITDA. EBITDA, despesa, período, CDI e juros da operação quitada precisam ter sido ESCRITOS PELA PESSOA. Use para "a proposta cabe na cobertura de juros?". Limite de dívida sobre EBITDA é compare_proposal_debt_effect. Não ordena, não recomenda e não conclui conformidade.',
    schema,
    async execute(input) {
      if (asOf < todayUtc()) return { data: { status: 'historical_cutoff_not_provable' }, blocks: [callout('warning', 'As propostas são lidas como estão hoje. Para um corte passado não é possível provar quais havia.')], coverage: 'unavailable', coverage_gaps: ['propostas em corte histórico não comprováveis'], sources: [] };
      const numbers = written(), stated = (x) => numbers.some((n) => Math.abs(Math.abs(n) - x) <= Math.max(1e-9, x * 1e-9));
      if ([input.ebitda_brl, input.interest_expense_brl, input.cdi_pct, input.ebitda_drop_pct, input.payoff_interest_brl].some((x) => x !== undefined && !stated(x))
        || !said(input.period_months) || (input.settles_operation && !quoted(input.settles_operation))) {
        return refuse('assumption_not_declared', { message: 'EBITDA, despesa financeira, período, CDI, queda do EBITDA, operação a quitar e os juros dela precisam ter sido escritos pela pessoa. Pergunte em vez de assumir.' }, 'EBITDA, despesa financeira, período, CDI e juros da operação quitada precisam ser informados pela pessoa.', 'needs_user_input');
      }
      const [{ proposals: all, truncated }, clauses, board] = await Promise.all([cashProposals(token, { org: organizationId, entity: entityId, from: asOf }), coverageClauses(token, { organizationId, entityId }),
        input.settles_operation ? readCounterparties(token, { org: organizationId, entity: entityId, asOf, names: new Map([[entityId, entityLabel]]) }) : null]);
      const clause = clausesNamed(clauses, input.covenant_title);
      if (clause.length !== 1) return refuse('covenant_not_found', { registered_coverage_limits: clauses.map((row) => row.label) }, clause.length ? 'Título de covenant ambíguo.' : `Não há covenant de cobertura de juros ativo com esse título.${registeredTitles(clauses)}`);
      const chosen = input.proposal_ids ? input.proposal_ids.map((id) => all.find((p) => p.id === id.toLowerCase())) : all.slice(0, SHOWN);
      if (chosen.includes(undefined)) return refuse('proposal_unavailable', { message: 'Uma das propostas não está entre as recebidas nas solicitações abertas desta entidade. Use list_credit_proposals.' }, 'proposta pedida não encontrada');
      const settled = board ? board.operations.filter((o) => same(o.operation, input.settles_operation)) : [];
      if (board && settled.length !== 1) return refuse('operation_not_found', { registered_operations: board.operations.map((o) => o.operation).slice(0, 30) }, settled.length ? 'Há mais de uma operação com esse nome.' : 'Não há operação registrada com esse nome.');
      if (!chosen.length) return { data: { proposals: [], note: 'Nenhuma proposta de crédito recebida em solicitação aberta desta entidade.' }, blocks: [callout('info', 'Nenhuma proposta de crédito recebida em solicitação aberta desta entidade.')], coverage: 'none_registered', coverage_gaps: ['nenhuma proposta recebida'], sources: [] };

      const { id, label: title, facts } = clause[0];
      const study = coverageWithProposals({ facts, title: clause[0].title, ebitda: input.ebitda_brl.toFixed(2), expense: input.interest_expense_brl.toFixed(2), months: input.period_months, startOn: nextMonthStart(asOf), cdiPct: input.cdi_pct ?? null,
        payoffInterest: input.payoff_interest_brl === undefined ? null : input.payoff_interest_brl.toFixed(2), ebitdaDropPct: input.ebitda_drop_pct ?? null, proposals: chosen.map((p) => ({ id: p.id, provider_name: p.provider, terms: p.terms ?? {}, currency: p.currency })) });
      if (!study.ok) return refuse('engine_rejected', { reason: study.reason }, 'A conta não aceita estes valores.');
      const cases = (list) => list.map((c, i) => ({ ebitda: study.bases[i].key === 'stress' ? `EBITDA ${pct(study.bases[i].drop_pct)} menor` : 'EBITDA informado', ratio: c.ratio === null ? null : ratioText(c.ratio, study.threshold), situation: c.within ? 'Dentro do limite' : 'Abaixo do mínimo', expense_room_brl: c.room }));
      const say = (c) => (c.ratio === null ? 'Sem despesa' : `${c.ratio}, ${c.situation === 'Dentro do limite' ? `folga de ${size(c.expense_room_brl)} de despesa` : `${size(c.expense_room_brl)} de despesa além do que o mínimo permite`}`);
      const minimum = `${OPERATORS[study.operator]} ${Number(study.threshold).toLocaleString('pt-BR', { maximumFractionDigits: 4 })}x`;
      const today = cases(study.today), rows = study.rows.map((row, i) => ({ proposal_id: row.proposal_id, institution: row.name, request: requestText(chosen[i]), interest_in_period_brl: row.amount, expense_after_brl: row.expense_after ?? null, cases: row.cases ? cases(row.cases) : [], not_calculated: row.amount === null ? row.text : null }));
      const line = (label, request, interest, list, reason = null) => ({ line: label, request, interest, ...Object.fromEntries(study.bases.map((_, i) => [`c${i}`, reason ?? say(list[i])])) });
      const payoff = settled[0]?.operation ?? null, payoffText = !payoff ? null : study.declared.payoff_interest === null ? `Os juros de ${payoff} continuam na conta, porque não foram informados.` : `Considera quitar ${payoff}, com ${brl(study.declared.payoff_interest)} de juros a menos.`;
      const premises = [`Sob o EBITDA de ${brl(study.declared.ebitda)} e a despesa de ${brl(study.declared.expense)} em ${COVERAGE_PERIODS[study.months]}, informados pela pessoa.`, `Soma os juros de cada proposta a partir de ${changeDay(study.start_on)}, uma por vez.`, payoffText,
        study.declared.cdi_pct === null ? null : `CDI de ${pct(study.declared.cdi_pct)} ao ano, constante.`, 'Tarifas, tributos e rendimento do caixa ficam fora. Não confirma conformidade nem prevê EBITDA.'].filter(Boolean).join(' ');
      const missing = rows.filter((row) => row.not_calculated), omitted = input.proposal_ids ? 0 : all.length - chosen.length, expired = expiredOffersText(chosen, asOf);
      return { data: { as_of: asOf, ...(expired ? { expired } : {}), covenant: title, minimum, declared: { ebitda_brl: study.declared.ebitda, interest_expense_brl: study.declared.expense, period: COVERAGE_PERIODS[study.months], cdi_pct: study.declared.cdi_pct, payoff_interest_brl: study.declared.payoff_interest }, settles: payoff, today, proposals: rows, omitted,
        never_a_conclusion: 'a conformidade depende da medição e da revisão do período' },
      blocks: [{ type: 'table', title: `${title}, mínimo ${minimum}`, basis: 'simulated', tool: TOOL, columns: [{ key: 'line', label: 'Despesa' }, { key: 'request', label: 'Solicitação' }, { key: 'interest', label: 'Juros no período', align: 'end' }, ...study.bases.map((_, i) => ({ key: `c${i}`, label: today[i].ebitda, align: 'end' }))],
        rows: [line('Hoje', '—', '—', today), ...rows.map((row) => line(`Com ${row.institution}`, row.request, row.interest_in_period_brl === null ? '—' : brl(row.interest_in_period_brl), row.cases, row.not_calculated))] }, ...(expired ? [callout('warning', expired)] : []), callout('warning', premises)],
      methodology: COVERAGE_PROPOSALS_METHODOLOGY, coverage: missing.length === rows.length ? 'none_calculable' : missing.length || omitted ? 'partial' : 'calculated',
      coverage_gaps: [...missing.map((row) => `${row.institution}: ${row.not_calculated}`), ...(omitted ? [`${omitted === 1 ? '1 proposta não mostrada' : `${omitted} propostas não mostradas`}`] : []), ...(truncated ? ['há mais solicitações do que as lidas'] : [])].slice(0, 20),
      sources: [{ source_id: `coverage-proposals:${id}`, label: `${title} com as propostas`, basis: 'simulated', href: `/finance/twin.html?entidade=${entityId}#covenants`, methodology: COVERAGE_PROPOSALS_METHODOLOGY }] };
    }
  } };
}
