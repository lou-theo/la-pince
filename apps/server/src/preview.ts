// The page of a group link as a link preview reads it (Discord, messaging apps): the app's own page, with the tags that name the group. The robots
// that draw previews run no script, so the group can only be named in the HTML the Worker answers.

/** Text of the preview under the group's title. */
export const PREVIEW_DESCRIPTION = 'Rejoins le groupe pour partager les dépenses, sans compte à créer.';

/** Picture of a preview without one of its own: the logo alone, served by the assets (`apps/app/public`). */
export const PREVIEW_IMAGE_PATH = '/apercu.png';
const PREVIEW_IMAGE_WIDTH = 1200;
const PREVIEW_IMAGE_HEIGHT = 630;

const escapeAttribute = (text: string): string =>
  text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** The `<meta>` tags that name the group, for the `<head>` of the page; the address of the picture is absolute, as the robots require. */
export function previewTags(title: string, origin: string): string {
  const tags: [string, string, string][] = [
    ['property', 'og:type', 'website'],
    ['property', 'og:site_name', 'La Pince'],
    ['property', 'og:title', title],
    ['property', 'og:description', PREVIEW_DESCRIPTION],
    ['property', 'og:image', `${origin}${PREVIEW_IMAGE_PATH}`],
    ['property', 'og:image:width', String(PREVIEW_IMAGE_WIDTH)],
    ['property', 'og:image:height', String(PREVIEW_IMAGE_HEIGHT)],
    ['name', 'twitter:card', 'summary_large_image'],
    ['name', 'description', PREVIEW_DESCRIPTION],
  ];
  return tags.map(([key, name, content]) => `<meta ${key}="${name}" content="${escapeAttribute(content)}" />`).join('');
}
