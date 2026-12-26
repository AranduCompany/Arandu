// Garantias registradas e a dívida que elas cobrem (ARA-44). Função pura sobre o cadastro: liga por operação ou por contrato,
// nunca por nome, e compara datas. Não soma valor comprometido com saldo, não calcula cobertura nem diz se a garantia basta.
import { GUARANTEE_KINDS } from './portfolio.mjs';

/** Vai junto de toda leitura de garantia. */
export const GUARANTEE_BOUNDARY = 'O Arandu mostra o vínculo e as datas. Se a garantia é suficiente, dizem a avaliação e o contrato.';

const day = (value) => (/^\d{4}-\d{2}-\d{2}/.test(String(value ?? '')) ? String(value).slice(0, 10) : null);

/** De quem é a garantia numa leitura por empresa: da dívida que ela cobre. O registro guarda a empresa de quando foi feito, e a
 * operação pode ter mudado depois. Sem operação nem contrato legíveis, vale o próprio registro. */
export const guaranteeOwner = (row) => (row.facility ?? row.contract ?? row).legal_entity_id ?? null;
/** Onde o registro ficou, quando a dívida coberta é de outra empresa; nulo quando os dois são da mesma. */
export function guaranteeStray(row) {
  const kept = row.legal_entity_id ?? null, owner = guaranteeOwner(row);
  if (kept === owner) return null;
  return !kept ? 'Está no nível do grupo, e a dívida que ela cobre é de uma empresa.' : owner ? 'Está em uma empresa, e a dívida que ela cobre é de outra.' : 'Está em uma empresa, e a dívida que ela cobre é do nível do grupo.';
}

/**
 * @param {{ rows:object[], operations:object[], entity?:string|null, today:string }} input
 *   rows: garantias ativas no cadastro; operations: operações ativas do recorte (economic-twin/structure).
 *   Garantia que não alcança nenhuma operação do recorte só é contada: por falta de vínculo, ou por cobrir algo fora dele.
 */
export function guaranteePanel({ rows, operations, entity = null, today }) {
  const byId = new Map(operations.map((o) => [o.facility_id, o])), byContract = new Map();
  for (const o of byId.values()) if (o.contract_id) byContract.set(o.contract_id, [...(byContract.get(o.contract_id) ?? []), o]);
  const items = [];
  let unlinked = 0;
  for (const row of rows) {
    // A operação indicada vale mais que o contrato: ela é o vínculo que a pessoa escolheu.
    const covered = row.facility_id ? [byId.get(row.facility_id)].filter(Boolean) : byContract.get(row.contract_id) ?? [];
    if (!covered.length) {
      if (!row.facility_id && !row.contract_id && (!entity || row.legal_entity_id === entity)) unlinked += 1;
      continue;
    }
    const ends = day(row.ends_on);
    const later = ends ? covered.filter((o) => o.maturity_on && day(o.maturity_on) > ends) : [];
    items.push({
      id: row.id, title: row.description, kind: row.kind, kind_label: GUARANTEE_KINDS[row.kind] ?? GUARANTEE_KINDS.other, currency: row.currency, amount: row.committed_amount ?? null, ends_on: ends, source: row.source ?? null,
      basis: row.facility_id ? 'operation' : 'contract', facility_ids: covered.map((o) => o.facility_id),
      attention: ends && ends < today ? 'expired' : later.length ? 'ends_before_debt' : ends ? 'dated' : 'no_end',
      ends_before: later.map((o) => o.facility_id)
    });
  }
  const order = { expired: 0, ends_before_debt: 1, no_end: 2, dated: 3 };
  items.sort((a, b) => order[a.attention] - order[b.attention] || String(a.ends_on ?? '9999').localeCompare(String(b.ends_on ?? '9999')) || a.title.localeCompare(b.title, 'pt-BR'));
  return { items, unlinked };
}

/** A garantia vista de uma operação só: terminar antes de outra operação não é assunto desta. */
export const guaranteeFor = (item, facilityId) => (item.attention === 'ends_before_debt' && !item.ends_before.includes(facilityId) ? { ...item, attention: 'dated' } : item);

/** Dias de antecedência em que uma garantia que termina antes da dívida pede alguém: a mesma janela do aviso prévio de contrato. */
export const GUARANTEE_SOON_DAYS = 90;
/** O que pede ação agora: vencida e ainda ativa, ou terminando dentro da janela com dívida que continua. O resto fica no mapa e no Calendário. */
export function guaranteeDue(item, today) {
  if (item.attention === 'expired') return 'expired';
  if (item.attention !== 'ends_before_debt') return null;
  return (Date.parse(`${item.ends_on}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000 <= GUARANTEE_SOON_DAYS ? 'ending' : null;
}

/** Situação curta de uma garantia: texto e tom. `date` formata a data. */
export function guaranteeSituation(item, date) {
  if (item.attention === 'expired') return [`Venceu em ${date(item.ends_on)}`, 'warning'];
  if (item.attention === 'ends_before_debt') return [`Até ${date(item.ends_on)}, antes da dívida`, 'warning'];
  return item.ends_on ? [`Até ${date(item.ends_on)}`, 'neutral'] : ['Sem data de término', 'neutral'];
}

/** O que a situação quer dizer, em uma frase. Nada aqui avalia a garantia. `maturities`: [nome, vencimento] das
 * operações que vencem depois; `own`: vencimento da operação, quando a leitura é de uma só. */
export function guaranteeNote(item, { date, maturities = [], own = null }) {
  if (item.attention === 'expired') return `Venceu em ${date(item.ends_on)} e continua ativa no cadastro. Confira se foi renovada ou liberada.`;
  if (item.attention === 'ends_before_debt') return `Termina em ${date(item.ends_on)}, antes ${own ? `do vencimento desta operação, em ${date(own)}` : `de ${maturities.map(([name, on]) => `${name} (${date(on)})`).join(' e ')}`}. O contrato diz se ela precisa ser renovada.`;
  return item.ends_on ? null : 'Sem data de término registrada: não dá para saber se ela acompanha a dívida até o fim.';
}
