import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { economicAgentTools, declaredContext } from '../../../lib/api/domains/finance-economic-agent.mjs';
import { TOOL_LABEL } from '../../../lib/finance/economic-report.mjs';

test('toda ferramenta do agente tem rótulo legível no relatório e mensagem de progresso na Central', () => {
  const tools = economicAgentTools({ token: 'x', organizationId: 'o', entityId: 'e', entityLabel: 'l', asOf: '2026-01-01', declared: declaredContext(), userTexts: [] });
  const view = readFileSync(new URL('../../../finance/src/views/economic-center.js', import.meta.url), 'utf8');
  const steps = view.split('const STEP_LABELS')[1].split('const STATUS_LABELS')[0];
  for (const name of Object.keys(tools)) {
    assert.ok(TOOL_LABEL[name], `${name}: sem rótulo no relatório`);
    assert.match(steps, new RegExp(`\\b${name}:`), `${name}: sem mensagem de progresso na Central econômica`);
  }
});
