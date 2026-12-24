// No celular os filtros da lista ficam atrás do botão "Filtros"; no computador estão sempre à vista.
export async function openFilters(page) {
  const toggle = page.locator('.toolbar-fold');
  await toggle.waitFor({ state: 'attached' });
  if (await toggle.isVisible() && await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
}
