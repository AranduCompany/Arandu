// Parte econômica da cadeia de um acontecimento (ARA-44): do fato publicado ao risco, sob o acesso de quem consulta. O que a própria
// empresa decidiu ou guardou depois (investigação, cenário, missão) fica em finance-impact-transmission.mjs: a leitura gravada como
// evidência não pode mudar por causa dela mesma. Uma leitura que falha vira "não lido" no elo dela.
import { impactTransmission } from '../../finance/impact-transmission.mjs';
import { readEconomicEvents } from './finance-economic-events.mjs';
import { readCovenants, readStructure } from './finance-economic-structure.mjs';

export const optional = (read) => read().catch(() => undefined);

/** @param {{org:string,entity:string,asOf:string,names:Map<string,string>}} scope */
export async function readChainRecords(token, scope, kind, now = () => new Date()) {
  const [{ events: [event], investigations_read, cutoff }, structure, covenants] = await Promise.all([
    readEconomicEvents(token, { org: scope.org, entity: scope.entity, asOf: scope.asOf, kinds: [kind], dues: true, now }), optional(() => readStructure(token, scope)), optional(() => readCovenants(token, scope))]);
  return { cutoff, investigations_read, event, structure, covenants: covenants?.status === 'available' ? covenants.items : undefined };
}

export async function readEconomicChain(token, scope, kind, now) {
  const { cutoff, event, structure, covenants } = await readChainRecords(token, scope, kind, now);
  return { cutoff, transmission: impactTransmission({ event: { ...event, investigation: undefined }, entity: scope.entity, structure, covenants }) };
}
