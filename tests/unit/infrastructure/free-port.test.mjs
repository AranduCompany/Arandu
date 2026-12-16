import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { readFileSync } from 'node:fs';
import { freeLoopbackPort, LOOPBACK } from '../../../scripts/free-port.mjs';

const listen = (host, port = 0) => new Promise((resolve, reject) => {
  const server = net.createServer(); server.once('error', reject);
  server.listen(port, host, () => resolve(server));
});
const close = (server) => new Promise((resolve) => server.close(resolve));

test('porta livre: válida e utilizável logo em seguida no mesmo endereço', async () => {
  for (let n = 0; n < 20; n++) {
    const port = await freeLoopbackPort();
    assert.ok(Number.isInteger(port) && port >= 1024 && port <= 65535, String(port));
    const server = await listen(LOOPBACK, port);
    assert.equal(server.address().port, port);
    await close(server);
  }
});

test('porta livre nunca é uma porta já ocupada: escuta em curinga ou em loopback e origem de conexão de saída', async () => {
  // Regressão do "Address in use" intermitente: o sorteio em 30000-49999 podia cair numa porta em uso.
  const held = [];
  try {
    for (let n = 0; n < 25; n++) held.push(await listen(n % 2 ? '0.0.0.0' : LOOPBACK));
    const target = await listen(LOOPBACK);
    const client = net.connect(target.address().port, LOOPBACK);
    await new Promise((resolve, reject) => { client.once('connect', resolve); client.once('error', reject); });
    const busy = new Set([...held.map((server) => server.address().port), client.localPort, target.address().port]);
    for (let n = 0; n < 50; n++) assert.equal(busy.has(await freeLoopbackPort()), false);
    client.destroy();
    await close(target);
  } finally { await Promise.all(held.map(close)); }
});

test('os ensaios de API com PostgREST real pedem a porta ao sistema e escutam só em loopback', () => {
  for (const file of ['test-economic-missions-api.mjs', 'test-economic-investigations-api.mjs']) {
    const source = readFileSync(new URL(`../../../scripts/${file}`, import.meta.url), 'utf8');
    assert.match(source, /const port = await freeLoopbackPort\(\)/, file);
    assert.match(source, /PGRST_SERVER_HOST: LOOPBACK/, file);
    assert.doesNotMatch(source, /randomInt\(20000\)/, `${file}: sorteio de porta na faixa efêmera`);
  }
});
