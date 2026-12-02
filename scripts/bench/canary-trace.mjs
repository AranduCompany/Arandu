// Gera uma cópia instrumentada de um canário RLS com um NOTICE TRACE por verificação.
// Uso: node scripts/bench/canary-trace.mjs <entrada.sql> <saida.sql>
// Só para comparação diferencial: a cópia é descartável e nunca vai para o repositório.
import { readFileSync, writeFileSync } from 'node:fs';

const [, , input, output] = process.argv;
if (!input || !output) {
  console.error('uso: canary-trace.mjs <entrada.sql> <saida.sql>');
  process.exit(2);
}

const marker = 'v_checks := v_checks + 1;';
const identity = "coalesce(current_setting('request.jwt.claim.sub', true), '-')";
let traced = 0;
let denied = 0;

const out = readFileSync(input, 'utf8').split('\n').map((line) => {
  if (!line.includes(marker)) return line;
  if (line.includes('exception when insufficient_privilege')) {
    denied += 1;
    return line.replace(marker, `${marker} raise notice 'TRACE|%|%|DENIED', ${identity}, v_tbl;`);
  }
  traced += 1;
  return line.replace(marker, `${marker} raise notice 'TRACE|%|%|%', ${identity}, v_tbl, v_count;`);
});

writeFileSync(output, out.join('\n'));
console.log(JSON.stringify({ traced, denied }));
