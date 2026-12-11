// Protected environment variable: a separately scoped allowlist for each operation.
export function parsePilot(raw) {
  let value;
  try { value = JSON.parse(raw || '{}'); } catch { throw Error('Piloto inválido'); }
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !['update','retry','merge'].includes(key))) throw Error('Piloto inválido');
  const result = {};
  for (const key of ['update','retry','merge']) {
    const list = value[key] ?? [];
    if (!Array.isArray(list) || list.length > 20 || list.some(n => !Number.isSafeInteger(n) || n < 1) || new Set(list).size !== list.length) throw Error('Piloto inválido');
    result[key] = new Set(list);
  }
  return result;
}
