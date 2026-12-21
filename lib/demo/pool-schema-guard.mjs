import { EXPECTED_SCHEMA_VERSION, TOLERATED_PREDECESSOR_SCHEMA, schemaCompatibility } from '../finance/pilot-doctor.mjs';

// Pré-condições mínimas para iniciar manutenção; não substituem inventário de
// schema, validação de release nem coordenação com migrations concorrentes.
export async function assertPoolSchema(read) {
  let markers;
  try { markers = await read('fin_settings?select=value&key=eq.schema_version'); }
  catch { throw new Error('pool_schema_unverifiable: leitura do marcador falhou'); }
  const observed = Array.isArray(markers) && markers.length === 1 ? markers[0]?.value : null;
  // O marcador anterior tolerado mantém o pool vivo entre o merge da migration e sua aplicação na Demo.
  // Pool existe só na Demo: aqui a tolerância é explícita.
  if (schemaCompatibility(observed, { allowPredecessor: true }) === 'incompatible') {
    throw new Error(`pool_schema_mismatch: esperado ${EXPECTED_SCHEMA_VERSION}${TOLERATED_PREDECESSOR_SCHEMA ? ` (ou ${TOLERATED_PREDECESSOR_SCHEMA})` : ''}; observado ${typeof observed === 'string' ? observed : 'ausente ou ambíguo'}`);
  }
  try { await read('fin_negotiation_proposal_links?select=organization_id&limit=0'); }
  catch { throw new Error('pool_schema_unverifiable: fin_negotiation_proposal_links indisponível na API'); }
  return { schema_version: observed };
}
