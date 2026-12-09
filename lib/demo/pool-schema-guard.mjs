import { EXPECTED_SCHEMA_VERSION } from '../finance/pilot-doctor.mjs';

// Pré-condições mínimas para iniciar manutenção; não substituem inventário de
// schema, validação de release nem coordenação com migrations concorrentes.
export async function assertPoolSchema(read) {
  let markers;
  try { markers = await read('fin_settings?select=value&key=eq.schema_version'); }
  catch { throw new Error('pool_schema_unverifiable: leitura do marcador falhou'); }
  const observed = Array.isArray(markers) && markers.length === 1 ? markers[0]?.value : null;
  if (observed !== EXPECTED_SCHEMA_VERSION) {
    throw new Error(`pool_schema_mismatch: esperado ${EXPECTED_SCHEMA_VERSION}; observado ${typeof observed === 'string' ? observed : 'ausente ou ambíguo'}`);
  }
  try { await read('fin_negotiation_proposal_links?select=organization_id&limit=0'); }
  catch { throw new Error('pool_schema_unverifiable: fin_negotiation_proposal_links indisponível na API'); }
  return { schema_version: observed };
}
