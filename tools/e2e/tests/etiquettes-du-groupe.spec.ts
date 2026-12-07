import { expect, type Page, test } from '@playwright/test';

import { tokenFor } from '../src/groups.ts';
import { seedTags } from '../src/tags.ts';
import { appUrl, fillField, openAs } from './app.ts';

/** Opens the screen of the group's tags from my page, as a person does. */
async function openTags(page: Page, member: string): Promise<void> {
  await page.getByRole('link', { name: `Je suis ${member}`, exact: true }).click();
  await page.getByRole('link', { name: 'Le groupe', exact: true }).click();
  await page.getByRole('link', { name: 'Étiquettes du groupe', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Étiquettes du groupe' })).toBeVisible();
}

const section = (page: Page, type: string) =>
  page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: new RegExp(`^${type}`) }) });

test('the group’s tags, counted on the expenses, unfolded a type at a time, and a tag added in place that another browser renames, archives and deletes', async ({
  page,
  browser,
}, info) => {
  const token = tokenFor(info.project.name, 'group-tags');
  await seedTags(appUrl(), token);
  await openAs(page, token, 'Agathe');
  await page.getByRole('link', { name: 'Je suis Agathe', exact: true }).click();
  await page.getByRole('link', { name: 'Le groupe', exact: true }).click();
  const line = page.getByRole('link', { name: 'Étiquettes du groupe', exact: true });
  await expect(line).toContainText('Étiquettes du groupe · 5');
  await expect(line).toContainText('Catégorie, Événement, Lieu');
  await line.click();

  const category = section(page, 'Catégorie');
  await expect(page.getByRole('heading', { level: 2, name: 'Catégorie · 3' })).toBeVisible();
  await expect(category.getByRole('listitem')).toHaveText(['Courses1 dépense', 'Resto2 dépenses', 'Transport1 dépense']);
  await category.getByRole('button', { name: 'Archivées · 1' }).click();
  await expect(category.getByRole('listitem').last()).toHaveText('Livraisonarchivée · 1 dépense');

  await section(page, 'Lieu').getByRole('button', { name: /^Lieu/ }).click();
  await expect(page).toHaveURL(/\/moi\/groupe\/etiquettes\?type=place$/);
  await expect(category.getByRole('listitem')).toHaveCount(0);
  await section(page, 'Lieu').getByRole('button', { name: 'Ajouter une étiquette dans Lieu' }).click();
  await fillField(page.getByRole('textbox', { name: 'Nom de la nouvelle étiquette' }), 'Plage');
  await page.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await expect(section(page, 'Lieu').getByRole('listitem')).toHaveText(['Lac d’Annecy1 dépense', 'Plagepas encore utilisée']);

  const other = await browser.newContext();
  const second = await other.newPage();
  await openAs(second, token, 'Basile');
  await openTags(second, 'Basile');
  await second.getByRole('searchbox', { name: 'Chercher une étiquette' }).fill('pla');
  await expect(section(second, 'Lieu').getByRole('listitem')).toHaveText(['Plagepas encore utilisée']);

  await section(second, 'Lieu')
    .getByRole('link', { name: /^Plage/ })
    .click();
  await expect(second.getByRole('heading', { level: 1, name: 'Plage' })).toBeVisible();
  await second.getByRole('button', { name: 'Renommer « Plage »' }).click();
  await fillField(second.getByRole('textbox', { name: 'Nom', exact: true }), 'Plages');
  await second.getByRole('button', { name: 'Valider' }).click();
  await expect(second.getByRole('heading', { level: 1, name: 'Plages' })).toBeVisible();
  const keywords = second.getByRole('group', { name: 'Mots-clés (facultatif)' });
  await fillField(second.getByRole('textbox', { name: 'Ajouter un mot-clé' }), 'sable');
  await second.getByRole('textbox', { name: 'Ajouter un mot-clé' }).press('Enter');
  await expect(keywords).toHaveAttribute('aria-busy', 'false');
  await expect(keywords).toContainText('sable');
  await second.getByRole('button', { name: /^Archiver l'étiquette/ }).click();
  await expect(second.getByRole('button', { name: /^Désarchiver l'étiquette/ })).toBeVisible();
  await second.getByRole('link', { name: 'Retour aux étiquettes du groupe' }).click();
  await expect(second).toHaveURL(/\/moi\/groupe\/etiquettes\?type=place$/);
  await expect(section(second, 'Lieu').getByRole('listitem')).toHaveText(['Lac d’Annecy1 dépense']);
  await section(second, 'Lieu').getByRole('button', { name: 'Archivées · 1' }).click();
  await section(second, 'Lieu')
    .getByRole('link', { name: /^Plages/ })
    .click();
  await second.getByRole('button', { name: /^Supprimer l'étiquette/ }).click();
  await second.getByRole('dialog').getByRole('button', { name: 'Supprimer', exact: true }).click();
  await expect(second).toHaveURL(/\/moi\/groupe\/etiquettes\?type=place$/);
  await expect(section(second, 'Lieu').getByRole('button', { name: /^Archivées/ })).toHaveCount(0);
  await other.close();

  // The first browser, still on the list, reads the deletion at its next reading of the group.
  await page.reload();
  await expect(section(page, 'Lieu').getByRole('listitem')).toHaveText(['Lac d’Annecy1 dépense']);
});

test('a type added with its color, its hue changed by the keys and read by another browser, which deletes it', async ({ page, browser }, info) => {
  const token = tokenFor(info.project.name, 'group-tags');
  await seedTags(appUrl(), token);
  await openAs(page, token, 'Agathe');
  await openTags(page, 'Agathe');
  await page.getByRole('button', { name: 'Ajouter un type', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Nouveau type' })).toBeVisible();
  await fillField(page.getByRole('textbox', { name: 'Nom du type' }), 'Voyage');
  await page.getByRole('slider', { name: 'Couleur' }).fill('100');
  await page.getByRole('button', { name: 'Créer le type', exact: true }).click();
  await expect(page).toHaveURL(/\/moi\/groupe\/etiquettes\?type=/);
  await expect(section(page, 'Voyage').getByRole('button', { name: /^Voyage/ })).toHaveAttribute('aria-expanded', 'true');

  await page.getByRole('link', { name: 'Réglages du type Voyage' }).click();
  const slider = page.getByRole('slider', { name: 'Couleur' });
  await expect(slider).toHaveValue('100');
  const saved = page.waitForResponse((response) => response.request().method() === 'PATCH' && response.url().includes('/tag-types/'));
  await slider.press('ArrowRight');
  await expect(slider).toHaveValue('101');
  expect((await saved).ok()).toBe(true);

  const other = await browser.newContext();
  const second = await other.newPage();
  await openAs(second, token, 'Basile');
  await openTags(second, 'Basile');
  await second.getByRole('link', { name: 'Réglages du type Voyage' }).click();
  await expect(second.getByRole('slider', { name: 'Couleur' })).toHaveValue('101');
  await expect(second.getByText('aucune étiquette, aucune dépense')).toBeVisible();
  await second.getByRole('button', { name: /^Supprimer le type/ }).click();
  await expect(second.getByRole('dialog')).toContainText("Il n'a aucune étiquette.");
  await second.getByRole('dialog').getByRole('button', { name: 'Supprimer le type', exact: true }).click();
  await expect(second).toHaveURL(/\/moi\/groupe\/etiquettes$/);
  await expect(section(second, 'Voyage')).toHaveCount(0);
  await other.close();

  // The first browser, still on the settings, reads the deletion at its next reading of the group.
  await page.reload();
  await expect(page.getByText('Ce type a été supprimé.')).toBeVisible();
});
