// Contrato → operação da carteira: abre o cadastro com o que o contrato e a proposta aceita já dizem. A pessoa confere e grava.
import { toastError } from '../../ui.js';

export async function registerFromContract(ctx, contractId) {
  try {
    const [{ draft, accepted }, { loadEntities }, { facilityForm }] = await Promise.all([ctx.api(`contract-operations?contract_id=${encodeURIComponent(contractId)}`), import('../entities.js'), import('../portfolio-forms.js')]);
    facilityForm(ctx, await loadEntities(ctx), null, draft, { accepted });
  } catch (error) { toastError(error); }
}
