import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareSgsCapture } from '../../../lib/finance/sgs-capture.mjs';
import { replayDi } from '../../../lib/finance/di-replay.mjs';
const base={seriesId:12,from:'2026-10-01',through:'2026-10-02',rows:[{data:'01/10/2026',valor:'0.050000'}],collectedAt:'2026-10-02T09:00:00.000Z',originUrl:'https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados?formato=json'};
test('captura idempotente não elimina uma consulta posterior',()=>{
 const first=prepareSgsCapture(base);
 assert.equal(prepareSgsCapture(base).content_hash,first.content_hash);
 assert.notEqual(prepareSgsCapture({...base,collectedAt:'2026-10-03T09:00:00.000Z'}).content_hash,first.content_hash);
});
test('revisão posterior não muda o corte anterior',()=>{
 const first=prepareSgsCapture(base), revised=prepareSgsCapture({...base,rows:[{data:'01/10/2026',valor:'0.060000'}],collectedAt:'2026-10-03T09:00:00.000Z'});
 const captures=[first,revised].map(x=>({rows:x.rows,collectedAt:x.collected_at}));
 assert.equal(replayDi({captures,cutoff:'2026-10-02T23:59:59.999Z',expectedDates:['2026-10-01']}).observations[0].dailyRate,'0.00050000');
 assert.equal(replayDi({captures:[captures[1]],cutoff:'2026-10-02T23:59:59.999Z',expectedDates:['2026-10-01']}).missingDates.length,1);
});
test('resposta vazia ou origem fora do BCB não produz captura',()=>{
 assert.throws(()=>prepareSgsCapture({...base,rows:[]}));
 assert.throws(()=>prepareSgsCapture({...base,originUrl:'https://example.com/dados/serie/bcdata.sgs.12/dados'}));
});
