// Textos de documento × contrato × cadastro (ARA-34), usados pela tela e pelo agente. Nenhum texto diz qual valor está certo.
import { brDay } from './format.mjs';
import { moneyText } from './display-text.mjs';
import { ratePercent } from './economic-impact-copy.mjs';
import { indexerLabel } from './economic-twin-copy.mjs';

const AMORTIZATION = { price: 'PRICE', sac: 'SAC', bullet: 'Bullet', customizada: 'Customizada' };
const LIST = new Intl.ListFormat('pt-BR', { type: 'conjunction' });
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export const SOURCE_NAME = Object.freeze({ registry: 'Cadastro', contract: 'Contrato', document: 'Documento' });
export const AGREEMENT_STATE = Object.freeze({ conflict: ['Não concordam', 'warning'], to_confirm: ['Conferir a leitura', 'info'] });
export const AGREEMENT_BOUNDARY = 'O Arandu mostra a diferença, não qual valor está certo. Quem confere no documento assinado decide.';
export const BLOCKED = 'Enquanto contrato e cadastro não concordam, os cenários de juros não calculam esta operação.';
export const TO_CONFIRM = 'O valor foi lido do documento e ninguém confirmou ainda. Se a leitura estiver certa, ele difere do que está em uso.';

export function agreementValue(item, value) {
  if (item.type === 'rate') return ratePercent(value);
  if (item.type === 'money') return moneyText(value, item.currency) ?? value;
  if (item.type === 'date') return brDay(value);
  if (item.type === 'int') return count(Number(value), 'dia', 'dias');
  if (item.type === 'currency') return value;
  if (item.type === 'id') return item.sources.find((s) => s.value === value)?.name ?? 'Instituição não consultada';
  return item.field === 'indexer' ? indexerLabel(value) : AMORTIZATION[value] ?? 'Outra';
}
/** De onde veio cada valor: versão dos termos ou página do documento. */
export function sourceNote(source) {
  if (source.source === 'contract') return source.version ? `Versão ${source.version} dos termos` : 'Registro do contrato';
  if (source.source !== 'document') return null;
  return [source.page ? `Página ${source.page}` : null, source.confirmed ? 'confirmado' : 'sem confirmação'].filter(Boolean).join(', ');
}
/** "cadastro: 3,40% a.a.; contrato e documento: 3,20% a.a." */
export function agreementLine(item) {
  const groups = new Map();
  for (const s of item.sources) groups.set(s.value, [...(groups.get(s.value) ?? []), `${SOURCE_NAME[s.source].toLowerCase()}${s.confirmed ? '' : ' (sem confirmação)'}`]);
  return [...groups].map(([value, names]) => `${LIST.format([...new Set(names)])}: ${agreementValue(item, value)}`).join('; ');
}
export function differenceText(item) {
  const d = item.difference;
  if (!d) return null;
  if (d.points) {
    const points = `${Number(d.points).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })} ponto percentual`;
    return d.annual_effect ? `Diferença de ${points}. Sobre o saldo de ${moneyText(d.outstanding, d.currency)}, são ${moneyText(d.annual_effect, d.currency)} de juros em 12 meses, em conta linear. Não é valor pago a mais.`
      : `Diferença de ${points}. Sem saldo registrado, não dá para dizer quanto isso representa.`;
  }
  if (d.amount) return `Diferença de ${moneyText(d.amount, item.currency)}.`;
  return d.days === undefined ? null : `Diferença de ${count(d.days, 'dia', 'dias')}.`;
}
export function notComparedText(row) {
  const where = row.label ? `${row.contract}, ${row.label.toLowerCase()}` : row.contract;
  const why = { shared: `${row.operations} operações usam este contrato, e ele não diz qual valor é de cada uma`, unit: 'o documento traz o valor em outra unidade, e o Arandu não converte',
    format: 'o valor lido do documento não pôde ser comparado', currency: 'o documento está em outra moeda, e o Arandu não converte', period: 'o contrato informa a taxa ao mês e o cadastro, ao ano; comparar exigiria supor a capitalização' }[row.reason];
  return `${where}: ${why ?? 'não comparado'}.`;
}
export function agreementHeadline(data) {
  if (!data.compared) return 'Nenhuma condição aparece em mais de um registro. Ainda não há o que comparar.';
  const base = `${count(data.compared, 'condição comparada', 'condições comparadas')}`;
  const parts = [data.conflicts ? `${count(data.conflicts, 'não concorda', 'não concordam')}` : null, data.to_confirm ? `${count(data.to_confirm, 'depende', 'dependem')} de conferir a leitura do documento` : null].filter(Boolean);
  return parts.length ? `${base}: ${LIST.format(parts)}.` : `${base}, todas iguais.`;
}
/** Título fixo: é por ele, com o contrato, que a tela reconhece que a conferência já tem tarefa aberta. Cabe no limite do banco. */
export const agreementTaskTitle = (item) => `Conferir ${item.label.toLowerCase()} no documento: ${item.contract}`.slice(0, 200);
