// Documento portátil de hipóteses. Não é persistência organizacional ou snapshot aprovado.
import { simulateStructuredCredit } from './structured-credit.mjs';
const clone = value => JSON.parse(JSON.stringify(value));
const validateInput = input => {
  const calculation = simulateStructuredCredit(input);
  if (!calculation.ok) throw Error(calculation.reason);
  return calculation;
};
export function readStructuredScenario(raw) {
  if (!raw || raw.schema !== 'arandu-structured-scenario-v1' || !Array.isArray(raw.versions) || raw.versions.length < 1 || raw.versions.length > 20) throw Error('Documento de cenário inválido; limite de 20 versões.');
  if (typeof raw.name !== 'string' || !raw.name.trim() || raw.name.length > 80) throw Error('Informe nome do cenário com até 80 caracteres.');
  const document = { schema: raw.schema, name: raw.name, versions: [] };
  for (const [index, version] of raw.versions.entries()) {
    if (!version || version.number !== index + 1 || version.methodology !== 'structured-credit-v1' || typeof version.assumptions !== 'string' || version.assumptions.length > 2000) throw Error('Versão ou metodologia de cenário inválida.');
    validateInput(version.input);
    document.versions.push({ number: version.number, methodology: version.methodology, assumptions: version.assumptions, input: clone(version.input) });
  }
  return document;
}
export function createStructuredScenario({ name, input, assumptions = '' }) {
  return readStructuredScenario({ schema: 'arandu-structured-scenario-v1', name, versions: [{ number: 1, methodology: 'structured-credit-v1', assumptions, input }] });
}
export function reviseStructuredScenario(document, { input, assumptions = '' }) {
  const next = readStructuredScenario(document);
  next.versions.push({ number: next.versions.length + 1, methodology: 'structured-credit-v1', assumptions, input: clone(input) });
  return readStructuredScenario(next);
}
export function duplicateStructuredScenario(document, name) {
  const original = readStructuredScenario(document), latest = original.versions.at(-1);
  return createStructuredScenario({ name, input: latest.input, assumptions: latest.assumptions });
}
export function replayStructuredScenario(document, versionNumber) {
  const valid = readStructuredScenario(document);
  const version = valid.versions.find(version => version.number === versionNumber);
  if (!version) throw Error('Versão não encontrada.');
  return validateInput(version.input);
}

/** Compare two recorded versions using the same engine and denomination. */
export function compareStructuredScenarioVersions(document, baseNumber, alternativeNumber) {
  const valid = readStructuredScenario(document);
  const base = valid.versions.find(version => version.number === baseNumber);
  const alternative = valid.versions.find(version => version.number === alternativeNumber);
  if (!base || !alternative || base === alternative) throw Error('Escolha duas versões distintas.');
  const left = validateInput(base.input);
  const right = validateInput(alternative.input);
  const metrics = ['net_proceeds', 'total_interest', 'additional_costs', 'payments', 'total_financial_cost'];
  const cents = value => BigInt(value.toFixed(2).replace('.', ''));
  return {
    base, alternative, currency: 'BRL',
    metrics: metrics.map(key => ({
      key, base: left.totals[key], alternative: right.totals[key],
      difference: (cents(right.totals[key]) - cents(left.totals[key])).toString()
    }))
  };
}
