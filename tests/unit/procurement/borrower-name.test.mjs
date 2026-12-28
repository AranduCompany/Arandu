import test from 'node:test';
import assert from 'node:assert/strict';
import { borrowerLine, hiddenBorrower, hiddenBorrowerText } from '../../../lib/finance/borrower-name.mjs';
import { groupOnlyDemand, passportPrefill } from '../../../lib/finance/passport.mjs';

// Quem a instituição lê como solicitante, e de quem é o perfil que preenche a demanda (ARA-51). Dados sintéticos.
const ORG = { legal_name: 'Grupo Sintético S.A.', trade_name: 'Grupo Sintético' };
const ENTITY = '00000000-0000-4000-8000-0000000000e1', OTHER = '00000000-0000-4000-8000-0000000000e2';
const entity = { id: ENTITY, legal_name: 'Distribuição Sintética Ltda.', short_name: 'Distribuição' };

test('a empresa do grupo só é dita como oculta quando o texto não a cita', () => {
  const hidden = hiddenBorrower({ organization: ORG, entity, title: 'Refinanciamento', description: 'Vence em maio.' });
  assert.deepEqual(hidden, { seen: 'Grupo Sintético', name: 'Distribuição Sintética Ltda.' });
  assert.equal(hiddenBorrowerText(hidden), 'As instituições leem Grupo Sintético como solicitante. Distribuição Sintética Ltda., a empresa desta solicitação, não é citada para elas.');
  // A frase oferecida resolve o próprio aviso.
  assert.equal(borrowerLine(hidden), 'Empresa que contrata: Distribuição Sintética Ltda.');
  assert.equal(borrowerLine({ name: 'Filial (Sul)' }), 'Empresa que contrata: Filial (Sul).');
  assert.equal(hiddenBorrower({ organization: ORG, entity, title: 'Refinanciamento', description: borrowerLine(hidden) }), null);
  assert.equal(hiddenBorrower({ organization: ORG, entity, title: 'Giro da distribuicao' }), null, 'acento e caixa não contam');
  assert.equal(hiddenBorrower({ organization: ORG, entity: { legal_name: 'Grupo Sintetico S.A.' } }), null, 'a própria organização já aparece');
  assert.equal(hiddenBorrower({ organization: ORG, entity: null }), null);
  assert.equal(hiddenBorrower({ organization: { legal_name: 'Só Razão S.A.' }, entity }).seen, 'Só Razão S.A.');
});

test('perfil: faturamento e garantias do grupo não viram os da empresa, e a falta é listada', () => {
  const row = (field_key, field_value, legal_entity_id = null) => ({ field_key, field_value, legal_entity_id, source: 'declarado_pela_empresa', updated_at: '2026-12-01T12:00:00Z' });
  const rows = [row('receita_anual', '182000000'), row('garantias_disponiveis', 'Recebíveis'), row('tempo_operacao_anos', '12', ENTITY), row('receita_anual', '9000000', OTHER)];
  const organization = { ...ORG, sector: 'Alimentos' };
  assert.deepEqual(passportPrefill('credit', { organization, rows, legalEntityId: ENTITY }).map((item) => [item.demand_key, item.inherited]), [['sector', true], ['operating_years', false]]);
  assert.deepEqual(groupOnlyDemand('credit', { rows, legalEntityId: ENTITY }), ['annual_revenue', 'collateral']);
  assert.deepEqual(groupOnlyDemand('credit', { rows, legalEntityId: null }), [], 'no nível do grupo nada falta');
  assert.deepEqual(groupOnlyDemand('credit', { rows: [...rows, row('receita_anual', '20000000', ENTITY), row('garantias_disponiveis', 'Frota', ENTITY)], legalEntityId: ENTITY }), []);
  assert.deepEqual(groupOnlyDemand('credit', { rows: [row('receita_anual', '')], legalEntityId: ENTITY }), [], 'campo vazio no grupo também é falta do grupo');
});
