import {ledgerPage} from './ledger.js';
import {openRecord} from './record-panel.js';
export const covenants=ctx=>ledgerPage(ctx,{resource:'covenants',title:'Covenants e obrigações',subtitle:'Períodos, dados, proveniência, revisão independente e exceções temporárias.',filters:[['contract_id','Contrato','contracts'],['provider_id','Instituição','providers'],['legal_entity_id','Entidade','entities']],originNoun:'covenants e obrigações',openDetail:id=>openRecord(ctx,`covenant:${id}`)});
