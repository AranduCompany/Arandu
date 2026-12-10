import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  preserve,
  isProtectedPreservationDestination,
  PROTECTED_PRESERVATION_REPOSITORY_ID,
} from '../../../scripts/demo/remote-release.mjs';

// Destino de preservação da Demo: nunca o repositório do produto (nome antigo, nome atual, qualquer caixa,
// ou o ID imutável 1262323860, que resiste a renomeação e redirecionamento) e sempre repositório privado.

const RECIPIENT = `age1${'q'.repeat(58)}`;
const evidence = {
  snapshot_file: '/nonexistent/snapshot.dump',
  snapshot_sha256: 'a'.repeat(64),
  generated_at: '2026-12-10T00:00:00.000Z',
  source_schema: 'v1',
  snapshot_state: { schema_sha256: 'b'.repeat(64), counts_sha256: 'c'.repeat(64) },
};

function fakeGitHub(repoBody) {
  const calls = [];
  const json = (body) => ({ json: async () => body });
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET' });
    if (url.startsWith('https://api.github.com/repos/') && !url.includes('/releases')) return json(repoBody);
    if (url.includes('/releases/') && url.includes('/assets/')) return { arrayBuffer: async () => Buffer.from('cipher') };
    if (url.includes('uploads.github.com')) return json({ id: 9 });
    if (url.endsWith('/releases')) return json({ id: 7 });
    throw new Error(`chamada inesperada: ${url}`);
  };
  return { calls, fetchImpl, uploads: () => calls.filter((c) => c.method === 'POST').length };
}

function fakeExec(workDir) {
  return (_step, _cmd, args) => fs.writeFileSync(args[args.indexOf('--output') + 1], 'cipher');
}

async function attempt(repository, repoBody) {
  const gh = fakeGitHub(repoBody);
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'preserve-destination-'));
  try {
    const result = await preserve({ exec: fakeExec(workDir), evidence, recipient: RECIPIENT, repository, token: 'test-token', fetchImpl: gh.fetchImpl, workDir });
    return { result, gh };
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

const PRIVATE_SNAPSHOTS = { full_name: 'AranduCompany/arandu-demo-snapshots', id: 555001, private: true };

test('predicado bloqueia nome antigo e atual do produto em qualquer caixa', () => {
  for (const name of ['lucasweber1202/Arandu', 'LUCASWEBER1202/arandu', 'AranduCompany/Arandu', 'aranducompany/ARANDU']) {
    assert.equal(isProtectedPreservationDestination({ name }), true, name);
  }
});

test('predicado bloqueia pelo ID imutável do produto, mesmo com outro nome', () => {
  assert.equal(PROTECTED_PRESERVATION_REPOSITORY_ID, 1262323860);
  assert.equal(isProtectedPreservationDestination({ name: 'owner/renamed', id: 1262323860 }), true);
});

test('predicado não bloqueia o repositório separado de snapshots nem nomes parecidos', () => {
  for (const name of ['lucasweber1202/arandu-demo-snapshots', 'AranduCompany/arandu-demo-snapshots', 'AranduCompany/Arandu-docs']) {
    assert.equal(isProtectedPreservationDestination({ name, id: 555001 }), false, name);
  }
});

for (const repository of ['lucasweber1202/Arandu', 'AranduCompany/Arandu', 'aranducompany/arandu', 'LUCASWEBER1202/ARANDU']) {
  test(`destino ${repository} é recusado antes de qualquer chamada à API`, async () => {
    const { result, gh } = await attempt(repository, PRIVATE_SNAPSHOTS);
    assert.deepEqual(result, { destination_approved: false, reason: 'PRESERVATION_DESTINATION_INVALID' });
    assert.equal(gh.calls.length, 0, 'nenhuma requisição ao GitHub');
  });
}

test('redirecionamento: nome pedido diferente, mas a API devolve o produto, é recusado sem envio', async () => {
  const { result, gh } = await attempt('owner/old-name', { full_name: 'AranduCompany/Arandu', id: 1262323860, private: true });
  assert.deepEqual(result, { destination_approved: false, reason: 'PRESERVATION_DESTINATION_INVALID' });
  assert.equal(gh.uploads(), 0, 'nenhum release criado');
});

test('renomeação: mesmo ID do produto sob outro nome é recusado sem envio', async () => {
  const { result, gh } = await attempt('owner/renamed', { full_name: 'other/renamed', id: 1262323860, private: true });
  assert.deepEqual(result, { destination_approved: false, reason: 'PRESERVATION_DESTINATION_INVALID' });
  assert.equal(gh.uploads(), 0, 'nenhum release criado');
});

test('destino público e não protegido é recusado sem envio', async () => {
  const { result, gh } = await attempt('owner/snapshots', { full_name: 'owner/snapshots', id: 777, private: false });
  assert.deepEqual(result, { destination_approved: false, reason: 'PRESERVATION_DESTINATION_NOT_PRIVATE' });
  assert.equal(gh.uploads(), 0, 'nenhum release criado');
});

test('destino privado não protegido recebe o envio e confere o ciphertext por releitura', async () => {
  const { result, gh } = await attempt('AranduCompany/arandu-demo-snapshots', PRIVATE_SNAPSHOTS);
  assert.equal(result.destination_approved, true);
  assert.equal(result.ciphertext_sha256, result.uploaded_sha256);
  assert.equal(gh.uploads(), 2, 'release e upload do ciphertext');
});
