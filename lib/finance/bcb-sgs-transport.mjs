import { retryableFailure, withDeadline } from './operational-resilience.mjs';

const MAX_BYTES = 100000;
const RETRY_DELAY_MS = 150;
const TRANSIENT_NETWORK = new Set(['EAI_AGAIN', 'ECONNRESET', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET']);

async function responseFor(url, fetcher, signal) {
  const options = { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store', signal };
  let response;
  try {
    response = await fetcher(url, options);
  } catch (error) {
    if (!TRANSIENT_NETWORK.has(error?.cause?.code)) throw error;
  }
  if (response && (response.ok || response.status === 429 || response.headers.has('Retry-After') ||
      !retryableFailure({ status: response.status }))) return response;

  // Libera o corpo descartado antes de repetir o GET. O mesmo prazo cobre
  // ambas as tentativas, a espera e a leitura do corpo final.
  await response?.body?.cancel();
  await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS));
  signal.throwIfAborted();
  return fetcher(url, options);
}

// O consumidor valida e normaliza os dados; erros de conteúdo não são repetidos.
export async function readSgsJson(url, { fetcher, unavailableMessage }) {
  return withDeadline(async signal => {
    const response = await responseFor(url, fetcher, signal);
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw Object.assign(new Error(unavailableMessage), { status: response.status });
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let size = 0;
    let raw = '';
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > MAX_BYTES) {
          await reader.cancel();
          throw new Error('Resposta do SGS acima do limite esperado.');
        }
        raw += decoder.decode(chunk.value, { stream: true });
      }
      raw += decoder.decode();
    } finally {
      reader.releaseLock();
    }
    return JSON.parse(raw);
  }, 8000);
}
