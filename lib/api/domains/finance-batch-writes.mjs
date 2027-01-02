// Várias gravações do mesmo lote numa requisição (POST /api/finance/batch-writes). Os lotes da carteira (contratos, cronogramas, saldos e
// pagamentos) mandavam uma requisição por gravação, e a conta tem 60 por janela: uma carteira de 189 contratos parava no trigésimo.
// Aqui cada gravação passa pela MESMA rota de sempre, com a sessão desta requisição: nada é autorizado, validado ou gravado de outro jeito.
// Não há transação entre elas: uma recusa não desfaz nem impede as outras, e cada uma volta com a própria resposta, na ordem do pedido.
import { Readable } from 'node:stream';
import { HttpError, json, readBody } from '../../api-core.mjs';
import { reportError } from '../../observability.mjs';

export const BATCH_WRITES = 25;
const PATHS = Object.freeze(['contract-import', 'facilities', 'facility-balances', 'facility-schedule', 'facility-payments', 'facility-payments/verify']);
const ACCOUNT_LIMITS = ['finance-account', 'finance-write'];
const record = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const AT_ONCE = 5;

/** @param route a própria rota financeira: (req, res, recurso, contexto) */
export async function handleFinanceBatchWrites(req, res, { session, headers, route, enforceRateLimit }) {
  const body = await readBody(req), writes = body.writes;
  if (Object.keys(body).some((key) => key !== 'writes') || !Array.isArray(writes) || !writes.length || writes.length > BATCH_WRITES
    || !writes.every((item) => record(item) && Object.keys(item).every((key) => ['path', 'body'].includes(key)) && PATHS.includes(item.path) && record(item.body))) {
    throw new HttpError(400, `Envie de 1 a ${BATCH_WRITES} gravações aceitas em lote.`, 'invalid_batch_writes');
  }
  let unavailable = false;
  const write = async ({ path, body: content }) => {
    let answer = null;
    const inner = Object.assign(Readable.from([JSON.stringify(content)]), { method: 'POST', url: `/api/finance/${path}`, headers: { ...req.headers, 'content-length': undefined } });
    const sink = { statusCode: 200, setHeader() {}, end(value) { answer = JSON.parse(value); } };
    try {
      await route(inner, sink, path, {
        requireUser: async () => ({ ...session, headers: {} }),
        // Os limites da conta já contaram esta requisição; o que a rota tiver de próprio continua valendo.
        enforceRateLimit: async (request, bucket, ...rest) => (ACCOUNT_LIMITS.includes(bucket) ? undefined : enforceRateLimit(request, bucket, ...rest))
      });
      return { status: sink.statusCode, body: answer };
    } catch (error) {
      if (error instanceof HttpError) return { status: error.status, body: { ok: false, error: error.message, ...(error.code ? { code: error.code } : {}) } };
      // A mensagem do banco não sai daqui, como na rota sozinha. Sem resposta clara, a tela confere antes de repetir.
      const status = [400, 401, 403, 404, 409].includes(Number(error?.status)) ? Number(error.status) : 503;
      unavailable ||= status === 503;
      return { status, body: { ok: false, error: status === 503 ? 'Serviço temporariamente indisponível.' : 'Operação inválida ou sem permissão.' } };
    }
  };
  const results = [];
  for (let at = 0; at < writes.length; at += AT_ONCE) results.push(...await Promise.all(writes.slice(at, at + AT_ONCE).map(write)));
  if (unavailable) await reportError({ service: 'arandu-finance-api', requestId: req.aranduRequestId, route: 'finance/batch-writes', status: 503, code: 'upstream_unavailable', method: req.method, error: new Error('Financial procurement upstream unavailable') });
  return json(res, 200, { ok: true, results }, headers);
}
