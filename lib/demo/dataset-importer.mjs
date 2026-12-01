// Importador controlado do dataset declarativo da demonstração (ARA-12).
//
// Função pura: decide se um dataset validado pode ser usado para preparar um destino
// descartável e produz um snapshot JSON canônico (mesma entrada, mesmos bytes, mesmo
// SHA-256). Não executa SQL e não escreve no banco: a escrita continua sendo feita pelo
// seed real, pela API (scripts/demo/seed.mjs). Assim não existe SQL arbitrário de cache.
//
// Recusa (fechado) quando: o destino não é um Supabase local confirmado como descartável;
// o dataset tem violações do validador; ou algum insumo (fonte/binário) diverge do manifesto.
import crypto from 'node:crypto';
import { validateDataset } from './dataset-validator.mjs';
import { demoTargetIdentity } from '../finance/demo-guard.mjs';

export const IMPORT_TARGET_FLAG = 'ARANDU_DEMO_IMPORT_TARGET';
export const IMPORT_TARGET_VALUE = 'disposable-local';

const read = (env, key) => String(env[key] ?? '').trim();

/** Serialização canônica: chaves ordenadas em todos os níveis, sem espaços. */
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map((item) => (item === undefined ? 'null' : canonicalJson(item))).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.keys(value).sort().filter((k) => value[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value);
}

export const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');

/**
 * Destino descartável explícito: Supabase local (localhost), ARANDU_ENV=demo,
 * confirmação de ambiente local (ARANDU_DEMO_CONFIRM=local) e a flag de importação.
 * Qualquer outro alvo, inclusive um projeto hospedado, é recusado.
 */
export function assertDisposableDestination(env = process.env) {
  const reasons = [];
  if (read(env, IMPORT_TARGET_FLAG) !== IMPORT_TARGET_VALUE) {
    reasons.push(`defina ${IMPORT_TARGET_FLAG}=${IMPORT_TARGET_VALUE} para declarar o destino como descartável.`);
  }
  if (read(env, 'ARANDU_ENV').toLowerCase() !== 'demo') reasons.push('ARANDU_ENV precisa ser demo.');
  const target = demoTargetIdentity(read(env, 'SUPABASE_URL'));
  if (!target || target.kind !== 'local') reasons.push('o destino precisa ser o Supabase local (localhost); projetos hospedados são recusados.');
  if (read(env, 'ARANDU_DEMO_CONFIRM') !== 'local') reasons.push('ARANDU_DEMO_CONFIRM=local é obrigatório para confirmar o ambiente local.');
  return reasons;
}

/**
 * Planeja a importação. `manifest` é o manifesto commitado; `current` é o recalculado
 * a partir dos insumos atuais (buildManifest). Divergência em qualquer um recusa.
 * Retorna { ok, reasons, digest, snapshot } — `snapshot` só existe quando ok.
 */
export function planImport({ data, env = process.env, manifest, current }) {
  const reasons = assertDisposableDestination(env);
  const violations = validateDataset(data);
  for (const violation of violations) reasons.push(`dataset_invalid:${violation}`);

  if (!manifest || !current) reasons.push('manifesto ausente.');
  else {
    if (manifest.version !== 1 || current.version !== 1) reasons.push('manifest_version_invalid');
    if (current.synthetic_only !== true) reasons.push('current_manifest_not_synthetic');
    for (const section of ['sources', 'binaries']) {
      const expected = current[section];
      const actual = manifest[section];
      if (!expected || typeof expected !== 'object' || Array.isArray(expected) || !Object.keys(expected).length ||
          !actual || typeof actual !== 'object' || Array.isArray(actual) ||
          Object.keys(expected).sort().join('\0') !== Object.keys(actual).sort().join('\0')) {
        reasons.push(`manifest_entries_invalid:${section}`);
      }
    }
    for (const key of Object.keys(current.sources || {})) {
      if (manifest.sources?.[key] !== current.sources[key]) reasons.push(`source_hash_divergent:${key}`);
    }
    for (const key of Object.keys(current.binaries || {})) {
      if (manifest.binaries?.[key] !== current.binaries[key]) reasons.push(`binary_hash_divergent:${key}`);
    }
    if (manifest.synthetic_only !== true) reasons.push('manifesto não declara dados exclusivamente sintéticos.');
  }

  if (reasons.length) return { ok: false, reasons, digest: null, snapshot: null };
  const snapshot = canonicalJson({ version: 1, synthetic_only: true, manifest: current, dataset: data });
  return { ok: true, reasons: [], digest: sha256(snapshot), snapshot };
}
