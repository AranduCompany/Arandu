import { defineConfig } from 'vite';
import { resolve, relative, sep } from 'node:path';
import { deploymentBaseUrl, renderSeoHead, PUBLIC_PAGES } from './scripts/seo-meta.mjs';
import { ownSiteUrl } from './lib/public-site-url.mjs';
import { assertPresentationModeIsSafe } from './lib/presentation-mode.mjs';
import { assertDemoModeIsSafe } from './lib/demo-mode.mjs';
import { PAGES as FINANCE_PAGES, DEMO_ONLY_PAGES } from './scripts/generate-finance-pages.mjs';
import { bundleProfile } from './scripts/bundle-profile.mjs';

const root = process.cwd();
const siteUrl = ownSiteUrl(process.env.ARANDU_SITE_URL);
assertPresentationModeIsSafe();
// Demonstração interativa: decidida no build, nunca por parâmetro de URL. Em
// produção financeira a constante é false e o motor não entra no pacote.
const demoMode = assertDemoModeIsSafe();
const publicPages = new Set(PUBLIC_PAGES);
// Explicit production surface: legacy HTML is never discovered automatically.
const financePages = FINANCE_PAGES.map((page) => page.path);
// Telas exclusivas da demo (Work OS) só entram no build demonstrativo.
// A visita guiada pública (P0-A) é exclusiva do build demonstrativo, como /demo.
const demoPages = demoMode ? ['demo/index.html', 'demo/visita.html', ...FINANCE_PAGES.filter((page) => !page.sandboxExcluded).map((page) => `demo/${page.path}`), ...DEMO_ONLY_PAGES.map((page) => `demo/${page.path}`)] : [];
const pages = [...publicPages, 'login.html', 'cadastro.html', '404.html', ...financePages, ...demoPages];
const input = Object.fromEntries(pages.map(page => [page.replace(/\.html$/, ''), resolve(root, page)]));
const speedInsightsTag = '<script type="module" src="/src/vercel-speed-insights.js"></script>';

export default defineConfig({
  appType: 'mpa',
  plugins: [bundleProfile(), {
    name: 'financial-head',
    transformIndexHtml: {
      order: 'pre',
      handler(html, context) {
        const page = relative(root, context.filename).split(sep).join('/');
        // A demonstração não carrega analytics: nada do sandbox vira métrica real.
        // O convite também não: o token de uso único nunca pode chegar a terceiros.
        if (!['provider/invite.html', 'finance/invite.html'].includes(page) && !page.startsWith('demo/')) html = html.replace('</body>', speedInsightsTag + '</body>');
        // Site institucional: na Demo canônica, um aviso leva à escolha de persona (decidido em runtime pelo servidor).
        if (publicPages.has(page)) html = html.replace('</body>', '<script type="module" src="/financial-public-demo.js"></script></body>');
        if (demoMode && page === 'index.html') {
          html = html.replace('<a class="button ghost" href="#fluxo">', '<a class="button ghost" href="/demo/index.html" data-demo-cta>Explorar demonstração</a><a class="button ghost" href="#fluxo">');
        }
        return renderSeoHead(html, {
          pageName: page, siteUrl, shareBaseUrl: deploymentBaseUrl(),
          isCanonical: publicPages.has(page)
        });
      }
    }
  }],
  define: { __ARANDU_DEMO__: JSON.stringify(demoMode) },
  build: { modulePreload: false, rollupOptions: { input, output: {
    // Regras de workflow (lib) em chunk próprio: sem isso o Rollup as embute no
    // motor do sandbox (único importador no navegador) e o motor inteiro passa a
    // contar como produto no build demonstrativo (scripts/build-size.mjs).
    manualChunks: (id) => (id.split(sep).join('/').endsWith('/lib/finance/workflow.mjs') ? 'workflow' : undefined)
  } } }
});
