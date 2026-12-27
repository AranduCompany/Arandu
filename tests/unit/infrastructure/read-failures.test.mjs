// Falha de leitura no navegador (ARA-58): "não existe neste ambiente" só quando o servidor diz isso; o resto é falha de agora.
import assert from 'node:assert/strict';
import test from 'node:test';
import { notHere } from '../../../finance/src/core.js';
import { entityName, inContext, loadEntities } from '../../../finance/src/views/entities.js';
import { crmErrorMessage, crmReadMessage } from '../../../finance/src/views/crm/model.js';
import { operationalError, outcomeUnknown } from '../../../finance/src/views/shared/operational.js';

const OUTAGE = { status: 503, message: 'Serviço temporariamente indisponível.' };
const NOT_INSTALLED = { status: 503, code: 'schema_incompatible' };

test('recurso ausente é o que o servidor identifica; 503 sem código é falha de agora', () => {
  assert.equal(notHere(NOT_INSTALLED), true);
  assert.equal(notHere({ status: 404, code: 'route_not_found' }), true);
  for (const error of [OUTAGE, { status: 0, code: 'timeout' }, { status: 500 }, { status: 404 }, undefined]) assert.equal(notHere(error), false);
});

test('mensagens: leitura que falhou não diz que o registro não existe nem que algo foi gravado', () => {
  assert.match(operationalError(NOT_INSTALLED), /não está disponível neste ambiente/);
  assert.doesNotMatch(operationalError(OUTAGE), /neste ambiente/);
  assert.match(crmReadMessage(OUTAGE), /não significa que não haja registros/);
  assert.doesNotMatch(crmReadMessage({ status: 0 }), /gravad/);
  assert.match(crmReadMessage(NOT_INSTALLED), /neste ambiente/);
  assert.match(crmErrorMessage(NOT_INSTALLED), /Nada foi gravado/);
  assert.doesNotMatch(crmErrorMessage(OUTAGE), /neste ambiente/);
});

test('envio com 503 sem código não é dado como recusado: o servidor não disse se gravou', () => {
  assert.equal(outcomeUnknown(OUTAGE), true);
  assert.equal(outcomeUnknown({ status: 503, code: 'storage_unavailable' }), false);
  assert.equal(outcomeUnknown({ status: 422 }), false);
});

test('empresas: lista não lida é diferente de lista vazia, e não vira filtro escondido', async () => {
  const load = async (error) => { const ctx = { audience: 'company', organization: { id: 'org' }, orgId: 'org', api: () => Promise.reject(Object.assign(new Error('x'), error)) }; return { ctx, entities: await loadEntities(ctx) }; };
  const outage = await load(OUTAGE);
  assert.equal(outage.entities.failed, true);
  assert.equal(outage.ctx.entitiesError.status, 503);
  assert.equal(entityName(outage.entities, 'uma-empresa'), 'Empresa não lida agora', 'falha não vira falta de acesso');
  assert.equal(inContext(outage.entities, 'uma-empresa', 'outra'), true, 'sem seletor na tela, nenhum registro some');
  for (const error of [NOT_INSTALLED, { status: 403 }, { status: 404 }]) {
    const { ctx, entities } = await load(error);
    assert.equal(entities.failed, false);
    assert.equal(ctx.entitiesError, undefined);
  }
});
