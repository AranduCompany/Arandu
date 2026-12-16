// Porta livre para processos auxiliares dos ensaios (PostgREST real). Quem escolhe é o sistema operacional, no
// mesmo endereço em que o processo vai escutar. Antes, a porta saía de um sorteio em 30000-49999, faixa em que o
// Linux também entrega as portas de origem das conexões de saída: quando o sorteio caía numa porta já usada, o
// PostgREST encerrava com "Address in use" e o ensaio esperava 60 s por uma resposta que nunca viria.
import net from 'node:net';

export const LOOPBACK = '127.0.0.1';

export function freeLoopbackPort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, LOOPBACK, () => {
      const { port } = probe.address();
      probe.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}
