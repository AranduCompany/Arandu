// Criar um registro sem duplicar (ARA-43): operação, garantia e cláusula não têm chave de repetição, e o servidor responde com o
// registro parecido que já existe. Quem decide se é o mesmo é a pessoa; até ela dizer que é outro, nada é gravado.
import { el, formatDateTime } from '../../core.js';
import { confirmDialog } from '../../ui.js';
import { outcomeUnknown } from './operational.js';

/** Sem confirmação, a pessoa pode enviar de novo sem medo: o que já tiver sido gravado volta como registro existente. O motivo que o servidor deu continua à vista. */
const resend = (error) => Object.assign(new Error(`${error.status ? error.message : 'O servidor não confirmou se o registro foi gravado.'} O que você preencheu continua aqui. Envie de novo: se já estiver gravado, a tela mostra antes de repetir.`),
  { status: error.status, code: error.code, repeatable: true });

/**
 * @param {{ question: string, intro: string, rows: (existing: object) => Array<[string, string]|null>, other: string }} copy `other`: o botão que registra mesmo assim
 * @returns {Promise<{ id: string, existing: boolean }|null>} nulo quando a pessoa fecha a pergunta sem responder: o formulário continua como estava.
 */
export async function registerOnce(ctx, path, body, { question, intro, rows, other }) {
  // Fora da rede nada saiu daqui: a mensagem do próprio envio já diz isso.
  const send = (input) => ctx.send(path, input).catch((error) => { throw outcomeUnknown(error) && !(error.status === 0 && !error.code) ? resend(error) : error; });
  try { return { id: (await send(body)).id, existing: false }; } catch (error) {
    const found = error.code === 'already_registered' ? error.existing : null;
    if (!found) throw error;
    const another = await confirmDialog({ title: question, description: intro, confirmLabel: other, cancelLabel: 'É a mesma: não repetir', dismissed: null,
      body: el('dl', { class: 'deflist deflist-2' }, [...rows(found), found.created_at ? ['Registrada em', formatDateTime(found.created_at)] : null].filter(Boolean)
        .map(([label, text]) => el('div', { class: 'deflist-row' }, [el('dt', { text: label }), el('dd', { text })]))) });
    if (another === null) return null;
    return another ? { id: (await send({ ...body, repeated: true })).id, existing: false } : { id: found.id, existing: true };
  }
}
