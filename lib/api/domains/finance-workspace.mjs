// Abertura do espaço da empresa numa leitura só (GET /api/finance/workspace). Toda página lia, em série, organizações →
// visão geral e membros → avisos e entidades: cinco idas ao servidor antes do primeiro dado da tela, e cinco das 240
// requisições que a conta tem por janela. Aqui cada parte passa pela MESMA rota de sempre, com a sessão desta requisição:
// nada é autorizado, filtrado ou montado de outro jeito, e o corpo de cada parte é idêntico ao da rota própria.
import { Readable } from 'node:stream';
import { HttpError, json } from '../../api-core.mjs';
import { query } from './finance-core.mjs';

const PARTS = Object.freeze(['overview', 'members', 'notifications', 'entities']);

/** @param route a própria rota financeira: (req, res, recurso, contexto) */
export async function handleFinanceWorkspace(req, res, { session, headers, route }) {
  const params = query(req);
  const skip = params.get('without') || '';
  if (skip && skip !== 'overview') throw new HttpError(400, 'Recorte inválido.', 'invalid_workspace_part');
  const read = async (resource, search = '') => {
    let body = null;
    const inner = Object.assign(Readable.from([]), { method: 'GET', url: `/api/finance/${resource}${search}`, headers: req.headers });
    const sink = { statusCode: 200, setHeader() {}, end(value) { body = JSON.parse(value); } };
    // O limite por conta já contou esta requisição; as partes são fixas e em número fixo.
    await route(inner, sink, resource, { requireUser: async () => ({ ...session, headers: {} }), enforceRateLimit: async () => {} });
    return body;
  };
  const organizations = await read('organizations');
  const buyers = (organizations.rows || []).filter((row) => row.kind === 'BUYER');
  // Mesma escolha da tela: a última organização aberta, se ainda for da pessoa; senão, a primeira.
  const active = buyers.find((row) => row.id === params.get('organization_id')) || buyers[0] || null;
  const parts = {};
  if (active) {
    await Promise.all(PARTS.filter((name) => name !== skip).map(async (name) => {
      // Parte que falha fica de fora: a tela lê aquela rota e trata o erro como sempre tratou.
      try { parts[name] = await read(name, `?organization_id=${active.id}`); } catch (error) { if (error?.status === 401) throw error; }
    }));
  }
  return json(res, 200, { ok: true, organizations, organization_id: active?.id ?? null, parts }, headers);
}
