import test from 'node:test';
import assert from 'node:assert/strict';
import { APPEND_ONLY_TABLES, appendOnlyPurgeSql, resetBlockedMessage } from '../../../lib/demo/reset-blockers.mjs';

const ORG = '00000000-0000-4000-8000-000000000001';

test('sem registro só de acréscimo o reset segue; com ele, para antes de apagar e diz o que encontrou', () => {
  assert.equal(resetBlockedMessage({ externalProposals: 0, awardGroups: 0 }), null);
  assert.equal(resetBlockedMessage({ externalProposals: 1, awardGroups: 0 }), 'Reset não iniciado: há 1 registro de proposta externa nesta demonstração, e o banco ainda não permite que o reset os remova. Nada foi apagado.');
  assert.match(resetBlockedMessage({ externalProposals: 4, awardGroups: 2 }), /4 registros de propostas externas e 2 contratos por grupos/);
});

test('contagem que falhou não vira zero', () => {
  assert.match(resetBlockedMessage({ externalProposals: NaN, awardGroups: 0 }), /não foi possível conferir/);
  assert.match(resetBlockedMessage({ externalProposals: 0, awardGroups: undefined }), /não foi possível conferir/);
});

test('limpeza local só alcança as organizações informadas, exige o marcador de demo e apaga filhas antes das mães', () => {
  const sql = appendOnlyPurgeSql([ORG]);
  const deletes = sql.split('\n').filter((line) => line.startsWith('delete'));
  assert.equal(deletes.length, APPEND_ONLY_TABLES.length + 1);
  assert(deletes.every((line) => line.includes(`organization_id in ('${ORG}')`)));
  assert(sql.indexOf('banco sem marcador') < sql.indexOf('delete'));
  assert(sql.indexOf('fin_external_proposal_versions') < sql.indexOf('fin_external_proposals '));
  assert(sql.indexOf('fin_award_lines') < sql.indexOf('fin_award_groups'));
  assert.throws(() => appendOnlyPurgeSql([]), /escopo/);
  assert.throws(() => appendOnlyPurgeSql([`${ORG}'; drop table x; --`]), /escopo/);
});
