import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as copy from '../../../lib/finance/economic-investigation-copy.mjs';
import { INVESTIGATION_TOOLS, OBJECTIVE_KINDS } from '../../../lib/api/domains/finance-economic-investigations.mjs';

test('todo objetivo e toda ferramenta do catálogo das investigações têm texto em português', () => {
  for (const kind of OBJECTIVE_KINDS) assert.ok(copy.OBJECTIVE_LABEL[kind], `${kind}: sem rótulo`);
  for (const tool of [...INVESTIGATION_TOOLS.reads, ...INVESTIGATION_TOOLS.scenarios, ...INVESTIGATION_TOOLS.prepare]) {
    assert.notEqual(copy.toolLabel(tool), 'Etapa de análise', `${tool}: sem rótulo legível`);
  }
  assert.equal(copy.toolLabel('inexistente'), 'Etapa de análise');
});

test('o plano recebe o objetivo como meta, sem inventar parâmetro', () => {
  assert.deepEqual(copy.planArgs('costs'), { goal: 'costs' });
});

test('ações oferecidas seguem o estado: consolidar só com resultado; encerradas não têm ação', () => {
  assert.deepEqual(copy.actionsFor('open', { hasResult: false }), ['pause', 'cancel']);
  assert.deepEqual(copy.actionsFor('open', { hasResult: true }), ['consolidate', 'pause', 'cancel']);
  assert.deepEqual(copy.actionsFor('paused', { hasResult: true }), ['consolidate', 'resume', 'cancel']);
  assert.deepEqual(copy.actionsFor('consolidated', { hasResult: true }), []);
  assert.deepEqual(copy.actionsFor('cancelled'), []);
});

test('só se executa com um clique etapa pronta, pendente e sem hipótese a escrever', () => {
  const step = { tool: 'get_facilities', done: false, needs_input: false };
  assert.equal(copy.canRunNext(step, 'open'), true);
  assert.equal(copy.canRunNext({ ...step, done: true }, 'open'), false);
  assert.equal(copy.canRunNext({ ...step, needs_input: true }, 'open'), false);
  assert.equal(copy.canRunNext(step, 'paused'), false);
  assert.equal(copy.canRunNext(step, 'consolidated'), false);
});

test('defasagem é sinal, não conclusão: nomeia o que mudou e diz que só a verificação confere', () => {
  assert.equal(copy.freshnessText({ seq: 1, premises_changed: false, records_after_step: [], possibly_stale: false }), null);
  const text = copy.freshnessText({ seq: 2, premises_changed: true, records_after_step: ['balance_recorded', 'payment_recorded'], possibly_stale: true });
  assert.match(text, /premissas declaradas mudaram/);
  assert.match(text, /saldo lançado, pagamento lançado/);
  assert.match(text, /sinal de possível defasagem/);
  assert.doesNotMatch(text, /desatualizad[ao] e inválid|resultado mudou\./i);
  assert.doesNotMatch(text, /balance_recorded|payment_recorded|_/);
});

test('fonte de registro não conferida aparece como lacuna, não como "sem novidade"', () => {
  assert.equal(copy.uncheckedText({ unchecked: [] }), null);
  const text = copy.uncheckedText({ unchecked: ['fee_recorded', 'market_capture_collected'] });
  assert.match(text, /tarifa lançada, nova coleta de mercado/);
  assert.match(text, /não prova que nada mudou/);
});

test('consolidação resume só as etapas gravadas, sem recomendação', () => {
  assert.equal(copy.consolidationText({ steps: 5, ok: 3, no_coverage: 1, error: 1, stale_premises: 2 }), '3 de 5 etapas com resultado; 1 sem cobertura; 1 não concluída; 2 sob premissas anteriores.');
  assert.equal(copy.consolidationText(null), null);
});

test('hash aparece abreviado e erro de versão pede recarga', () => {
  assert.equal(copy.shortHash('a'.repeat(64)), `${'a'.repeat(12)}…`);
  assert.equal(copy.shortHash(null), '—');
  assert.equal(copy.needsReload({ code: 'investigation_version_conflict' }), true);
  assert.equal(copy.needsReload({ code: 'invalid_investigation_args' }), false);
});

test('a tela não importa módulo de servidor nem calcula valor', () => {
  const view = readFileSync(new URL('../../../finance/src/views/economic-investigations.js', import.meta.url), 'utf8');
  assert.doesNotMatch(view, /from '\.\.\/\.\.\/\.\.\/lib\/api\//);
  assert.doesNotMatch(view, /BigInt|Decimal|parseFloat|toFixed\(/);
});

test('as cinco jornadas mapeiam para objetivos aceitos pelo servidor e pelo plano', async () => {
  const { JOURNEYS, journeyFor, journeyTitle } = await import('../../../lib/finance/economic-investigation-copy.mjs');
  const { OBJECTIVE_KINDS } = await import('../../../lib/api/domains/finance-economic-investigations.mjs');
  assert.equal(JOURNEYS.length, 5);
  for (const j of JOURNEYS) assert.ok(OBJECTIVE_KINDS.includes(j.kind), j.kind);
  assert.equal(journeyFor('  Prepare uma análise de refinanciamento. ').kind, 'refinancing');
  assert.equal(journeyFor('Qual é a nossa exposição ao CDI?'), null);
  assert.equal(journeyTitle(JOURNEYS[0], '2026-12-14'), 'Diagnóstico financeiro · corte em 14/12/2026');
});

test('identidade da jornada inclui escopo e premissas; ordem das chaves não importa', async () => {
  const { JOURNEYS, journeyIdentity } = await import('../../../lib/finance/economic-investigation-copy.mjs');
  const j = JOURNEYS[1];
  const s = { organization_id: 'o', legal_entity_id: 'e', as_of: '2026-12-14' };
  const a = journeyIdentity(j, s, { premises: { x: { termMonths: 12, system: 'price' } } });
  assert.equal(a, journeyIdentity(j, s, { premises: { x: { system: 'price', termMonths: 12 } } }));
  assert.notEqual(a, journeyIdentity(j, s, { premises: { x: { termMonths: 24, system: 'price' } } }));
  assert.notEqual(a, journeyIdentity(j, { ...s, as_of: '2026-12-13' }, { premises: { x: { termMonths: 12, system: 'price' } } }));
  assert.notEqual(a, journeyIdentity(j, { ...s, legal_entity_id: 'f' }, { premises: { x: { termMonths: 12, system: 'price' } } }));
  assert.notEqual(journeyIdentity(j, s, {}), journeyIdentity(JOURNEYS[2], s, {}));
});

test('lacuna gravada como código vira frase; código desconhecido não aparece cru; texto passa intacto', async () => {
  const { gapText } = await import('../../../lib/finance/economic-investigation-copy.mjs');
  const { readFileSync } = await import('node:fs');
  // Todos os limites que a leitura de impacto e a posição do Digital Twin gravam têm texto próprio.
  const read = readFileSync(new URL('../../../lib/finance/economic-impact-read.mjs', import.meta.url), 'utf8');
  const codes = [...read.slice(read.indexOf('const limitations = new Set(['), read.indexOf('...(snapshot.limitations')).matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
  assert.ok(codes.length >= 7, codes.join());
  const { DI_TWIN_LIMITATIONS } = await import('../../../lib/finance/economic-twin.mjs');
  for (const code of [...codes, ...DI_TWIN_LIMITATIONS, 'baseline_reference_precedes_as_of', 'remaining_schedule_excludes_pre_cutoff_accrual']) {
    assert.doesNotMatch(gapText(code), /_/, code);
    assert.notEqual(gapText(code), gapText('codigo_novo_sem_texto'), `${code}: sem texto próprio`);
  }
  assert.doesNotMatch(gapText('codigo_novo_sem_texto'), /_/);
  assert.equal(gapText('Linha CDI: O registro do contrato não tem todos os termos necessários.'), 'Linha CDI: O registro do contrato não tem todos os termos necessários.');
});
