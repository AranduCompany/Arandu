// GET /api/finance/economic-twin/expectations?organization_id&legal_entity_id&event=fx|ipca|selic|cdi[&as_of]
//   O que o mercado esperava do resultado publicado, o que espera daqui para a frente (Focus) e quanto isso mudaria nas parcelas da
//   entidade se a mediana se confirmasse (ARA-50). Lê a pesquisa sob pedido e não grava. Falha da fonte vira "não lido", nunca zero.
import { HttpError, json } from '../../api-core.mjs';
import { againstExpected, expectedAhead, expectedBefore, FOCUS_METHODOLOGY, FOCUS_SOURCE, publishedThrough, surveyIsCurrent } from '../../finance/bcb-focus.mjs';
import { replayIpca } from '../../finance/bcb-sgs-ipca.mjs';
import { economicEvent, EVENT_KINDS, exposedOperations } from '../../finance/economic-events.mjs';
import { expectationImpact } from '../../finance/expectation-impact.mjs';
import { query } from './finance-core.mjs';
import { loadEventInputs } from './finance-economic-events.mjs';
import { scopeAccess, scopeFrom } from './finance-economic-twin.mjs';

const attempt = (read) => read().catch(() => undefined);

export async function readMarketExpectations(token, { org, entity, asOf, kind, fetchSgs = fetch, now = () => new Date() }) {
  // O Focus não pesquisa o CDI. A Selic esperada aparece como referência, sem conversão e sem efeito calculado.
  const surveyed = kind === 'cdi' ? 'selic' : kind;
  const [inputs, survey] = await Promise.all([loadEventInputs(token, { org, entity, asOf, kinds: [kind], now }), attempt(() => expectedAhead(surveyed, { asOf, fetcher: fetchSgs }))]);
  const captures = inputs.captures.get(kind);
  const event = captures === null ? { kind, state: 'unreadable', before: null, after: null } : economicEvent({ kind, captures, cutoff: inputs.cutoff });
  const exposure = exposedOperations(kind, inputs.snapshot.exposures, inputs.terms);
  const expected = await attempt(() => expectedBefore(event, { asOf, fetcher: fetchSgs }));
  let impact;
  try {
    impact = expectationImpact({ event, exposure, snapshot: inputs.snapshot, asOf, cutoff: inputs.cutoff, survey, fxCashflows: inputs.fxCashflows,
      ipcaObservations: kind === 'ipca' && captures?.length ? replayIpca({ captures, cutoff: inputs.cutoff }).observations : [] });
  } catch { impact = { status: 'not_calculated', reason: 'engine_refused', stock: null, flow: null, operations: [] }; }
  const names = new Map(exposure.direct.map((row) => [row.facility_id, row.name]));
  return {
    kind, surveyed_kind: surveyed, as_of: asOf, published_through: publishedThrough(asOf),
    survey_state: survey === undefined ? 'unread' : survey === null ? 'missing' : surveyIsCurrent(survey.surveyed_on, asOf) ? 'current' : 'stale', survey: survey ?? null,
    observed: event.after ? { ...event.after, state: event.state, trailing: event.trailing?.after ?? null } : null,
    result: expected === undefined ? undefined : againstExpected(event, expected),
    if_confirmed: { ...impact, operations: impact.operations.map((row) => ({ ...row, name: names.get(row.facility_id) ?? null })) },
    source: FOCUS_SOURCE
  };
}

export async function handleMarketExpectations(req, res, { resource, sub, token, headers, fetchSgs = fetch }) {
  if (resource !== 'economic-twin' || sub !== 'expectations') return false;
  if (req.method !== 'GET') throw new HttpError(405, 'Método não permitido.', 'method_not_allowed');
  const params = query(req), kind = (params.get('event') ?? '').split(':')[0];
  if (!Object.hasOwn(EVENT_KINDS, kind)) throw new HttpError(400, 'Escolha um acontecimento econômico válido.', 'invalid_event');
  const { org, entity } = await scopeAccess(token, params);
  const read = await readMarketExpectations(token, { org, entity, asOf: scopeFrom(params), kind, fetchSgs });
  json(res, 200, { ok: true, api_version: FOCUS_METHODOLOGY, ...read,
    boundary: 'Projeções de instituições de mercado compiladas pelo Banco Central. São hipótese, não fato nem previsão do Arandu.' }, headers);
  return true;
}
