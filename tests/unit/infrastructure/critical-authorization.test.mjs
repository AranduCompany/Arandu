import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { verifyCriticalAuthorization } from '../../../scripts/trust/authorization.mjs';

test('assinatura crítica vincula repositório, PR, SHA e política confiável', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const headSha = 'a'.repeat(40), policySha = 'b'.repeat(40);
  const message = `arandu-critical-v1\n1262323860\n448\n${headSha}\n${policySha}\n`;
  const signatures = [{keyId:'owner-key', signature:sign(null, Buffer.from(message), privateKey).toString('base64url')}];
  const input = { repositoryId:1262323860, pr:448, headSha, policySha, signatures,
    authorizers:[{keyId:'owner-key',userId:199529264,publicKey:publicKey.export({type:'spki',format:'pem'})}] };
  assert.equal(verifyCriticalAuthorization(input), true);
  for (const change of [{repositoryId:1},{pr:449},{headSha:'c'.repeat(40)},{policySha:'c'.repeat(40)}, {authorizers:[]}, {signatures:[{...signatures[0],signature:'x'.repeat(86)}]}])
    assert.equal(verifyCriticalAuthorization({...input,...change}), false);
  assert.equal(verifyCriticalAuthorization({...input,authorizers:undefined}), false, 'bootstrap sem chave é fechado');
});

test('revogação, chave não autorizada e replay em outra PR falham fechados', () => {
  const key = generateKeyPairSync('ed25519');
  const headSha = 'a'.repeat(40), policySha = 'b'.repeat(40);
  const claim = `arandu-critical-v1\n1262323860\n448\n${headSha}\n${policySha}\n`;
  const signature = sign(null, Buffer.from(claim), key.privateKey).toString('base64url');
  const authorizer = {keyId:'k1',userId:199529264,publicKey:key.publicKey.export({type:'spki',format:'pem'})};
  const facts = {repositoryId:1262323860,pr:448,headSha,policySha,signatures:[{keyId:'k1',signature}],authorizers:[authorizer]};
  assert.equal(verifyCriticalAuthorization(facts),true);
  assert.equal(verifyCriticalAuthorization({...facts,authorizers:[]}),false);
  assert.equal(verifyCriticalAuthorization({...facts,authorizers:[{...authorizer,keyId:'other'}]}),false);
  assert.equal(verifyCriticalAuthorization({...facts,authorizers:[{...authorizer,userId:1}]}),false);
  assert.equal(verifyCriticalAuthorization({...facts,pr:449}),false);
  assert.equal(verifyCriticalAuthorization({...facts,policySha:'c'.repeat(40)}),false);
  assert.equal(verifyCriticalAuthorization({...facts,headSha:'d'.repeat(40)}),false);
});
