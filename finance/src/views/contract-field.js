// Escolha de um contrato (ARA-34). O registro herda a empresa do contrato: dois contratos de nome parecido em empresas diferentes são
// escolhas diferentes. As opções vêm separadas por empresa e, no formulário, a linha abaixo diz onde o registro fica.
import { optionNodes } from '../ui.js';
import { entityTree } from '../../../lib/finance/entities.mjs';
import { entityName } from './entities.js';

/** Opções [valor, texto] separadas por empresa. O que não é contrato lido, ou é de empresa que a pessoa não lê, fica solto no começo. */
function byCompany(options, { contracts, entities }) {
  const home = new Map((contracts || []).map((row) => [row.id, row.legal_entity_id || null]));
  const groups = [...entityTree(entities.rows).map((row) => row.id), null].map((id) => [entityName(entities, id), options.filter(([value]) => home.get(value) === id)]).filter(([, inside]) => inside.length);
  const placed = new Set(groups.flatMap(([, inside]) => inside.map(([value]) => value)));
  return { options: [...options.filter(([value]) => !placed.has(value)), ...groups], home: (id) => (placed.has(id) ? home.get(id) : undefined) };
}

/**
 * Campos do formulário com o Contrato separado por empresa. `wanted` é o contrato de onde a pessoa veio: só vale se estiver entre as opções.
 * Sem empresas cadastradas não há o que separar: a lista fica como o servidor mandou.
 */
export function withContractField(fields, { contracts, entities, wanted = '' }) {
  return fields.map((spec) => {
    const [key, label, kind, attrs = {}] = Array.isArray(spec) ? spec : [];
    if (key !== 'contract_id' || !Array.isArray(kind)) return spec;
    const chosen = wanted && kind.some(([value]) => value === wanted) ? { value: wanted } : {};
    if (!entities.rows.length) return [key, label, kind, { ...attrs, ...chosen }];
    const { options, home } = byCompany(kind, { contracts, entities });
    const note = (value) => {
      const id = home(value);
      return id === undefined ? null : id ? `O registro fica em ${entityName(entities, id)}, a empresa do contrato.` : 'O registro fica no nível do grupo, como o contrato.';
    };
    return [key, label, options, { ...attrs, ...chosen, note }];
  });
}

/** O mesmo num seletor já montado, sem mexer no que está escolhido. */
export function groupContracts(select, { contracts, entities }) {
  if (!entities?.rows.length) return select;
  const chosen = select.value;
  select.replaceChildren(...optionNodes(byCompany([...select.options].map((option) => [option.value, option.text]), { contracts, entities }).options, chosen));
  return select;
}
