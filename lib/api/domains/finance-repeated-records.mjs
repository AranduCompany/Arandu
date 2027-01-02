import { json } from '../../api-core.mjs';
import { rest } from './finance-core.mjs';
import { alreadyRegistered } from '../../finance/repeated-records.mjs';

const LIMIT = 500;
/**
 * Antes de criar: se já existe um registro que parece ser o mesmo, responde 409 `already_registered` com ele e não grava nada.
 * Quem chama repete o envio com `repeated: true` quando a pessoa diz que é outro. A leitura é feita com a conta da pessoa, então só
 * aparece o que ela já pode ver. Dois envios no mesmo instante ainda passam: impedir isso exigiria uma chave no banco.
 * @returns {Promise<boolean>} true quando respondeu aqui.
 */
export async function answerRepeated(res, headers, { token, path, wanted, same, noun, map = (row) => row }) {
  const rows = ((await rest(token, `${path}&order=created_at.desc&limit=${LIMIT}`)) ?? []).map(map);
  const existing = alreadyRegistered(wanted, rows, same);
  if (!existing) return false;
  json(res, 409, { ok: false, code: 'already_registered', existing, error: `Já existe uma ${noun} registrada com os mesmos dados. Nada foi gravado.` }, headers);
  return true;
}
