import { safeErrorEvent } from './observability.mjs';
// O gateway da Supabase troca a chave opaca por um JWT curto, emitido na hora. Depois de ocioso, o PostgREST às vezes vê esse
// token como emitido no futuro e o recusa com 401 PGRST303; instantes depois o aceita. Só essa recusa é repetida: token
// expirado, credencial errada e qualquer outro 401 ou 403 voltam na primeira resposta, e a última recusa também volta.
// A recusa acontece na conferência do token, antes de o comando chegar ao banco; por isso repetir não aplica nada duas vezes.
export const CLOCK_SKEW_DELAYS_MS = Object.freeze([500, 1000, 2000]);
// As esperas somam 3,5 s, mas cada pedido tem o próprio prazo: sem teto, recusas lentas somariam bem mais. Passado ele, não há outra tentativa.
export const CLOCK_SKEW_BUDGET_MS = 6000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function issuedInTheFuture(response) {
  if (response?.status !== 401 || typeof response.clone !== 'function') return false;
  try {
    const body = JSON.parse((await response.clone().text()).slice(0, 2000));
    return body?.code === 'PGRST303' && /^JWT (?:issued at future|not yet valid)$/i.test(body.message ?? '');
  } catch { return false; }
}

/** `send` faz um pedido novo a cada chamada, com o próprio limite de tempo. */
export async function fetchPastClockSkew(send, { operation = 'supabase_rest' } = {}) {
  const started = performance.now();
  for (let attempt = 0; ; attempt += 1) {
    const response = await send();
    if (!(await issuedInTheFuture(response))) return response;
    const delay = CLOCK_SKEW_DELAYS_MS[attempt];
    const last = delay === undefined || performance.now() - started + delay > CLOCK_SKEW_BUDGET_MS;
    console.error(JSON.stringify(safeErrorEvent({ service: 'arandu-api', operation, status: 401, event: 'supabase.clock_skew', outcome: last ? 'gave_up' : 'retry' })));
    if (last) return response;
    await response.body?.cancel().catch(() => {});
    await sleep(delay);
  }
}
