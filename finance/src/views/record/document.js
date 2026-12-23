// Documento guardado no Arandu: a que se refere, versões e a impressão digital do arquivo. O download pede uma URL na hora.
import { el, formatDateTime } from '../../core.js';
import { button, mutedText, tag } from '../../ui.js';
import { shortHash } from '../../../../lib/finance/economic-investigation-copy.mjs';
import { memberName } from '../shared/people.js';
import { contractLabel, definitionList, recordLink, recordRows } from '../context-panel.js';
import { downloadDocument, FILE_TYPES, fileSize } from '../documents.js';

const VISIBILITY = { internal: ['Só a sua empresa', 'neutral'], shared: ['Compartilhado', 'info'] };

export async function readRecord(ctx, { id }) {
  const { document: d, rows = [] } = await ctx.api(`private-documents/versions?${new URLSearchParams({ organization_id: ctx.organization.id, document_id: id })}`);
  const current = rows.find((v) => v.version === d.current_version && v.completed_at) ?? rows.find((v) => v.completed_at) ?? null;
  const contract = d.entity_type === 'contract' ? (ctx.data?.contracts ?? []).find((c) => c.id === d.entity_id) : null;
  const rfq = d.entity_type === 'rfq' ? d.entity_id : d.entity_type === 'proposal' ? (ctx.data?.rfqs ?? []).find((r) => (r.proposals ?? []).some((p) => p.id === d.entity_id))?.id : null;
  const about = d.entity_type === 'contract' ? recordLink(ctx, 'contrato', d.entity_id, contractLabel(contract))
    : rfq ? el('a', { href: ctx.href(`/finance/rfq.html?id=${encodeURIComponent(rfq)}#${d.entity_type === 'proposal' ? 'propostas' : 'documentos'}`), text: (ctx.data?.rfqs ?? []).find((r) => r.id === rfq)?.title ?? 'Solicitação' }) : 'Registro da empresa';
  const line = (v) => [`Versão ${v.version}`, v.completed_at ? formatDateTime(v.completed_at) : 'Envio em andamento', [FILE_TYPES[v.mime_type] ?? 'Arquivo', fileSize(v.size_bytes), memberName(ctx.members, v.uploaded_by), v.sha256 ? `SHA-256 ${shortHash(v.sha256)}` : null].filter(Boolean).join(' · ')];
  return {
    title: d.title, subtitle: 'Documento', page: null, status: el('div', { class: 'context-status' }, [tag(...(VISIBILITY[d.visibility] ?? VISIBILITY.internal))]),
    sections: [
      { title: 'Registro', body: [definitionList([['Refere-se a', about], current ? ['Arquivo', `${FILE_TYPES[current.mime_type] ?? 'Arquivo'}, ${fileSize(current.size_bytes)}`] : ['Arquivo', 'Envio em andamento'], current ? ['Enviado em', formatDateTime(current.completed_at)] : null])] },
      { title: 'Versões', body: rows.length ? recordRows(rows.map(line)) : mutedText('Nenhuma versão concluída.') }
    ],
    actions: [current ? button('Baixar', { variant: 'primary', iconName: 'download', onClick: () => downloadDocument(ctx, d.id, current.version) }) : null]
  };
}
