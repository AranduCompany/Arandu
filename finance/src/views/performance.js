import {ledgerPage} from './ledger.js';
export const performance=ctx=>ledgerPage(ctx,{resource:'performance',title:'Performance da instituição',subtitle:'Metas da empresa, fontes, cobertura e revisão independente.',filters:[['provider_id','Instituição','providers'],['legal_entity_id','Entidade','entities']]});
