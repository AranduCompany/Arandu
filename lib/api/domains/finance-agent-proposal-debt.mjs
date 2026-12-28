// Consulta do Economic Agent e da investigação: o que cada proposta de crédito faz com a dívida por instituição e com um limite de
// dívida em covenant (ARA-51, ARA-31). Lê o mesmo quadro de contrapartes e as mesmas propostas das telas e usa os mesmos motores
// (counterparty-effect e covenant-proposals-v1). Não grava, não estima EBITDA nem dívida contábil e não ordena propostas.
import { closedSchema } from '../../finance/economic-agent.mjs';
import { todayUtc } from '../../finance/economic-twin.mjs';
import { counterpartyEffect } from '../../finance/counterparty-effect.mjs';
import { COVENANT_PROPOSALS_METHODOLOGY, covenantWithProposals, debtLimit, ratioText, validEbitdaDrop } from '../../finance/covenant-proposals.mjs';
import { clauseLabel } from '../../finance/covenant-scenario-factors.mjs';
import { brl } from '../../finance/economic-impact-copy.mjs';
import { entityOrGroup, rest } from './finance-core.mjs';
import { readCounterparties } from './finance-counterparties.mjs';
import { readRelatives } from './finance-economic-structure.mjs';
import { cashProposals, expiredOffersText, requestText } from './finance-proposal-cash.mjs';

const TOOL = 'compare_proposal_debt_effect';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const SHOWN = 10;
const KEYS = ['proposal_ids', 'settles_operation', 'covenant_title', 'ebitda_brl', 'debt_brl', 'ebitda_drop_pct'];
const NOT_COUNTED = { other_currency: 'Proposta em outra moeda, fora desta conta', currency_missing: 'Proposta sem moeda informada, fora desta conta' };
const OPERATOR = { le: '≤', lt: '<' };
/** De 1 a SHOWN identificadores, sem repetir. */
export const proposalIds = (v) => Array.isArray(v) && v.length >= 1 && v.length <= SHOWN && v.every((id) => typeof id === 'string' && UUID.test(id)) && new Set(v.map((id) => id.toLowerCase())).size === v.length;
/** Quem errou o título vê os que existem, em vez de adivinhar. */
export const registeredTitles = (rows) => (rows.length ? ` ${rows.length === 1 ? 'Registrado' : 'Registrados'}: ${rows.map((row) => row.label).join('; ')}.` : '');
export const name = (v) => typeof v === 'string' && v.trim().length >= 3 && v.length <= 200;
export const amount = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1e13;
const share = (bps) => `${(bps / 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
export const same = (a, b) => String(a ?? '').trim().toLocaleLowerCase('pt-BR') === String(b ?? '').trim().toLocaleLowerCase('pt-BR');
export const size = (value) => brl(String(value).replace('-', ''));

const schema = closedSchema({
  proposal_ids: { type: 'array', minItems: 1, maxItems: SHOWN, items: { type: 'string' }, description: 'Identificadores de list_credit_proposals. Sem eles, entram todas, na ordem do registro.' },
  settles_operation: { type: 'string', minLength: 3, maxLength: 200, description: 'Nome da operação atual que a contratação quita, somente se a pessoa disse isso.' },
  covenant_title: { type: 'string', minLength: 3, maxLength: 200 },
  ebitda_brl: { type: 'number', minimum: 0, maximum: 1e13 }, debt_brl: { type: 'number', minimum: 0, maximum: 1e13 },
  ebitda_drop_pct: { type: 'number', minimum: 0, maximum: 100, description: 'Queda do EBITDA em %, somente se a pessoa escreveu.' }
}, [], (v) => {
  const has = (key) => Object.hasOwn(v, key), limit = ['covenant_title', 'ebitda_brl', 'debt_brl'];
  return Object.keys(v).every((key) => KEYS.includes(key))
    && (!has('proposal_ids') || proposalIds(v.proposal_ids))
    && (!has('settles_operation') || name(v.settles_operation))
    // Covenant é um bloco: cláusula, EBITDA e dívida entram juntos, ou nenhum entra.
    && (limit.every(has) ? name(v.covenant_title) && amount(v.ebitda_brl) && v.ebitda_brl > 0 && amount(v.debt_brl) : !limit.some(has) && !has('ebitda_drop_pct'))
    && (!has('ebitda_drop_pct') || validEbitdaDrop(v.ebitda_drop_pct));
});

/**
 * Cláusulas financeiras ativas da entidade, do nível do grupo e, se ela é uma unidade, da empresa dela, com o limite registrado: a
 * dívida que a unidade contrata entra no índice da empresa. Aqui os valores do índice são os que a pessoa informa, então nenhuma
 * dívida é somada por engano. `label` diz de que empresa é a cláusula quando não é da própria entidade.
 */
export async function covenantClauses(token, { organizationId, entityId }) {
  const { parent } = await readRelatives(token, { org: organizationId, entity: entityId });
  const rows = await rest(token, `fin_obligations?select=id,title,kind,status,legal_entity_id&organization_id=eq.${organizationId}${entityOrGroup(entityId, parent ? [parent] : [])}&kind=eq.financial_covenant&status=eq.active&order=id.asc&limit=30`) || [];
  const terms = rows.length ? await rest(token, `fin_covenants?select=obligation_id,metric,operator,threshold::text,unit,currency&organization_id=eq.${organizationId}&obligation_id=in.(${rows.map((o) => o.id).join(',')})&limit=30`) || [] : [];
  const company = (row) => (parent && String(row.legal_entity_id ?? '').toLowerCase() === parent.id ? parent.name : null);
  return rows.map((row) => ({ id: row.id, title: row.title, label: clauseLabel(row.title, company(row)), company: company(row), legal_entity_id: row.legal_entity_id ?? null, facts: terms.find((t) => t.obligation_id === row.id) ?? null })).filter((row) => row.facts);
}
/** A cláusula pedida pelo nome. O nome completo, com a empresa, decide quando a unidade e a empresa têm uma de mesmo título. */
export function clausesNamed(rows, wanted) {
  const exact = rows.filter((row) => same(row.label, wanted));
  return exact.length ? exact : rows.filter((row) => same(row.title, wanted));
}
/** As que limitam dívida sobre EBITDA. */
const debtLimits = async (token, scope) => (await covenantClauses(token, scope)).filter((row) => debtLimit(row.facts, row.title));

/**
 * @param {{token:string, organizationId:string, entityId:string, entityLabel:string, asOf:string, written:() => number[], quoted:(text:string) => boolean}} scope
 *   `written`: números que a pessoa escreveu; `quoted`: se um nome está no texto dela
 */
export function proposalDebtTools({ token, organizationId, entityId, entityLabel, asOf, written, quoted }) {
  const callout = (tone, text) => ({ type: 'callout', tone, text, tool: TOOL });
  const source = (source_id, label, basis, link, extra = {}) => ({ source_id, label, basis, href: link, ...extra });
  return { [TOOL]: {
    description: `O que cada proposta de crédito recebida faz com a dívida da entidade: quanto a empresa passaria a dever à instituição, a participação dela no total e a maior concentração que resta. Com settles_operation, desconta a operação quitada. Com covenant_title, ebitda_brl e debt_brl ESCRITOS PELA PESSOA, mostra também o índice de um limite de dívida sobre EBITDA com cada proposta, a folga e, com ebitda_drop_pct, o mesmo sob queda do EBITDA. Use para "se eu aceitar, quanto fica concentrado?" e "a proposta cabe no covenant?". Só principal, em reais. Não ordena, não recomenda e não conclui conformidade.`,
    schema,
    async execute(input) {
      if (asOf < todayUtc()) return { data: { status: 'historical_cutoff_not_provable' }, blocks: [callout('warning', 'As propostas são lidas como estão hoje. Para um corte passado não é possível provar quais havia.')], coverage: 'unavailable', coverage_gaps: ['propostas em corte histórico não comprováveis'], sources: [] };
      const numbers = written(), stated = (x) => numbers.some((n) => Math.abs(Math.abs(n) - x) <= Math.max(1e-9, x * 1e-9));
      if ([input.ebitda_brl, input.debt_brl, input.ebitda_drop_pct].some((x) => x !== undefined && !stated(x)) || (input.settles_operation && !quoted(input.settles_operation))) {
        return { error: 'assumption_not_declared', data: { message: 'EBITDA, dívida do índice, queda do EBITDA e a operação a quitar precisam ter sido escritos pela pessoa. Pergunte em vez de assumir.' }, coverage: 'needs_user_input', coverage_gaps: ['EBITDA, dívida do índice, queda do EBITDA e operação a quitar precisam ser informados pela pessoa.'], sources: [] };
      }
      const [{ proposals: all, truncated }, board, limits] = await Promise.all([
        cashProposals(token, { org: organizationId, entity: entityId, from: asOf }),
        readCounterparties(token, { org: organizationId, entity: entityId, asOf, names: new Map([[entityId, entityLabel]]) }),
        debtLimits(token, { organizationId, entityId })
      ]);
      const chosen = input.proposal_ids ? input.proposal_ids.map((id) => all.find((p) => p.id === id.toLowerCase())) : all.slice(0, SHOWN);
      if (chosen.includes(undefined)) return { error: 'proposal_unavailable', data: { message: 'Uma das propostas não está entre as recebidas nas solicitações abertas desta entidade. Use list_credit_proposals.' }, coverage: 'none', coverage_gaps: ['proposta pedida não encontrada'], sources: [] };
      if (!chosen.length) return { data: { proposals: [], note: 'Nenhuma proposta de crédito recebida em solicitação aberta desta entidade.' }, blocks: [callout('info', 'Nenhuma proposta de crédito recebida em solicitação aberta desta entidade.')], coverage: 'none_registered', coverage_gaps: ['nenhuma proposta recebida'], sources: [] };
      const open = board.operations.filter((o) => o.currency === 'BRL' && o.outstanding !== null);
      const settled = input.settles_operation ? open.filter((o) => same(o.operation, input.settles_operation)) : [];
      if (input.settles_operation && settled.length !== 1) return { error: 'operation_not_found', data: { registered_operations: open.map((o) => o.operation).slice(0, 30) }, coverage: 'none', coverage_gaps: [settled.length ? 'Há mais de uma operação com esse nome.' : 'Não há operação em reais, com saldo registrado, com esse nome.'], sources: [] };
      const clause = input.covenant_title ? clausesNamed(limits, input.covenant_title) : [];
      if (input.covenant_title && clause.length !== 1) return { error: 'covenant_not_found', data: { registered_debt_limits: limits.map((row) => row.label) }, coverage: 'none', coverage_gaps: [clause.length ? 'Título de covenant ambíguo.' : `Não há limite de dívida sobre EBITDA ativo com esse título.${registeredTitles(limits)}`], sources: [] };

      const payoff = settled[0] ?? null;
      const rows = chosen.map((p) => ({ id: p.id, provider_id: p.provider_id, provider_name: p.provider, amount: p.terms?.offered_amount, currency: p.currency }));
      const effect = counterpartyEffect({ board, currency: 'BRL', payoffId: payoff?.facility_id ?? null, proposals: rows });
      const request = (index) => requestText(chosen[index]);
      const why = (row) => NOT_COUNTED[row.reason] ?? 'Valor da proposta não informado';
      const debt = effect.rows.map((row, index) => ({ proposal_id: row.proposal_id, institution: row.name, request: request(index), proposal_amount_brl: row.amount, debt_before_brl: row.before, share_before: row.before_bps === null ? null : share(row.before_bps),
        debt_after_brl: row.after, share_after: row.after_bps === null ? null : share(row.after_bps), total_after_brl: row.total_after ?? null, largest_after: row.largest ? { institution: row.largest.name, share: share(row.largest.share_bps) } : null, not_calculated: row.after === null ? why(row) : null }));
      const now = (row) => (row.debt_before_brl !== null ? `${brl(row.debt_before_brl)} (${row.share_before})` : effect.rows.find((r) => r.proposal_id === row.proposal_id).without_balance ? 'Sem saldo registrado' : 'Nenhuma dívida registrada');
      const basis = payoff ? `Considera quitar ${payoff.operation} (${brl(payoff.outstanding)}).` : 'Considera cada proposta como dívida nova.';
      const blocks = [{ type: 'table', title: 'Dívida com a instituição, hoje e com a proposta', basis: 'simulated', tool: TOOL, columns: [{ key: 'institution', label: 'Instituição' }, { key: 'request', label: 'Solicitação' }, { key: 'before', label: 'Hoje', align: 'end' }, { key: 'after', label: 'Com a proposta', align: 'end' }, { key: 'largest', label: 'Maior participação depois' }],
        rows: debt.map((row) => ({ institution: row.institution, request: row.request, before: now(row), after: row.not_calculated ?? `${brl(row.debt_after_brl)} (${row.share_after})`, largest: row.largest_after ? `${row.largest_after.institution}, ${row.largest_after.share}` : '—' })) },
      callout('info', `Dívida de ${entityLabel}. ${basis} Só principal, em reais.${effect.without_balance ? ' Operações sem saldo registrado ficam fora da conta.' : ''} A ordem é a do registro.`)], expired = expiredOffersText(chosen, asOf);
      if (expired) blocks.push(callout('warning', expired));

      let limit = null;
      if (clause.length) {
        const { facts, label: title, id } = clause[0];
        const study = covenantWithProposals({ facts, title: clause[0].title, ebitda: input.ebitda_brl.toFixed(2), debt: input.debt_brl.toFixed(2), payoff: payoff?.outstanding ?? null, ebitdaDropPct: input.ebitda_drop_pct ?? null, proposals: rows });
        if (!study.ok) return { error: 'engine_rejected', data: { reason: study.reason }, coverage: 'none', sources: [] };
        const cases = (list) => list.map((c, i) => ({ ebitda: study.bases[i].key === 'stress' ? `EBITDA ${study.bases[i].drop_pct.toLocaleString('pt-BR')}% menor` : 'EBITDA informado', ratio: c.ratio === null ? null : ratioText(c.ratio, study.threshold), situation: c.within ? 'Dentro do limite' : 'Acima do limite', room_brl: c.room }));
        const say = (c) => (c.ratio === null ? 'Sem dívida' : `${c.ratio}, ${c.situation === 'Dentro do limite' ? `folga de ${size(c.room_brl)}` : `acima em ${size(c.room_brl)}`}`);
        const text = `${OPERATOR[study.operator]} ${Number(study.threshold).toLocaleString('pt-BR', { maximumFractionDigits: 4 })}x`;
        const today = cases(study.today), items = study.rows.map((row, index) => ({ proposal_id: row.proposal_id, institution: row.name, request: request(index), debt_after_brl: row.debt_after ?? null, cases: row.cases ? cases(row.cases) : [], not_calculated: row.amount === null ? why(row) : null }));
        const columns = [{ key: 'line', label: 'Dívida' }, { key: 'request', label: 'Solicitação' }, ...study.bases.map((_, i) => ({ key: `c${i}`, label: today[i].ebitda, align: 'end' }))];
        const line = (label, request, list, reason = null) => ({ line: label, request, ...Object.fromEntries(study.bases.map((_, i) => [`c${i}`, reason ?? say(list[i])])) });
        const assumption = study.debt.net ? 'Supõe que o dinheiro novo sai do caixa; mantido em caixa, ele não muda a dívida líquida.' : null;
        limit = { id, title, covenant: title, limit: text, declared_ebitda_brl: study.declared.ebitda, declared_debt_brl: study.declared.debt, today, proposals: items, assumption, never_a_conclusion: 'a conformidade depende da medição e da revisão do período', methodology: study.methodology };
        blocks.push({ type: 'table', title: `${title}, limite ${text}`, basis: 'simulated', tool: TOOL, columns, rows: [line('Hoje', '—', today), ...items.map((row) => line(`Com ${row.institution}`, row.request, row.cases, row.not_calculated))] },
          callout('warning', [`Sob o EBITDA de ${brl(study.declared.ebitda)} e a dívida de ${brl(study.declared.debt)} informados pela pessoa.`, assumption, 'Não confirma conformidade nem prevê EBITDA.'].filter(Boolean).join(' ')));
      }
      const { id: covenantId, title: covenantTitle, ...covenant } = limit ?? {};
      const omitted = input.proposal_ids ? 0 : all.length - chosen.length;
      return { data: { as_of: asOf, debt_of: entityLabel, total_before_brl: effect.total_before, settles: payoff ? { operation: payoff.operation, balance_brl: payoff.outstanding } : null, proposals: debt, covenant: limit ? covenant : null, ...(expired ? { expired } : {}), debt_limits_available: limits.map((row) => row.label), omitted,
        note: limit || !limits.length ? null : 'Para ver um limite de dívida com as propostas, a pessoa precisa informar o EBITDA e a dívida que a cláusula usa.' }, blocks,
        coverage: debt.every((row) => row.not_calculated) ? 'none_calculable' : debt.some((row) => row.not_calculated) || effect.without_balance || omitted ? 'partial' : 'calculated',
        coverage_gaps: [...debt.filter((row) => row.not_calculated).map((row) => `${row.institution}: ${row.not_calculated.toLowerCase()}`), ...(effect.without_balance ? [`${effect.without_balance === 1 ? '1 operação sem saldo fica' : `${effect.without_balance} operações sem saldo ficam`} fora da dívida de hoje`] : []),
          ...(omitted ? [`${omitted === 1 ? '1 proposta não mostrada' : `${omitted} propostas não mostradas`}`] : []), ...(truncated ? ['há mais solicitações do que as lidas'] : [])].slice(0, 20),
        ...(limit ? { methodology: COVENANT_PROPOSALS_METHODOLOGY } : {}),
        sources: [source(`proposal-debt:${entityId}`, 'Dívida por instituição com as propostas', 'simulated', '/finance/rfqs.html'),
          ...(limit ? [source(`covenant-proposals:${covenantId}`, `${covenantTitle} com as propostas`, 'simulated', `/finance/twin.html?entidade=${entityId}#covenants`, { methodology: COVENANT_PROPOSALS_METHODOLOGY })] : [])] };
    }
  } };
}
