/**
 * Carteira com mais de três contratos abre em linhas; os dados e os atalhos aparecem ao abrir a linha.
 * Abre o contrato que tem todos os textos e devolve o cartão dele.
 */
export async function openContract(page, ...texts) {
  const row = texts.reduce((rows, text) => rows.filter({ hasText: text }), page.locator('.contract-row')).first();
  const id = await row.getAttribute('id');
  await row.locator('.contract-row-open').click();
  return page.locator(`.contract-card[id="${id}"]`);
}
