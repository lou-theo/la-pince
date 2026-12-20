import { PREVIEW_HEIGHT, PREVIEW_WIDTH } from '@la-pince/core';

// The page of a group link as a link preview reads it (Discord, messaging apps): the app's own page, with the tags that name the group. The robots
// that draw previews run no script, so the group can only be named in the HTML the Worker answers.

/** Text of the preview under the group's title. */
export const PREVIEW_DESCRIPTION = 'Rejoins le groupe pour partager les dépenses, sans compte à créer.';

/** Picture of a preview without one of its own: the logo alone, served by the assets (`apps/app/public`), of the size of the group's own. */
const COMMON_IMAGE_PATH = '/apercu.png';

const escapeAttribute = (text: string): string =>
  text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/**
 * The `<meta>` tags that name the group, for the `<head>` of the page; `imagePath`, the path of the group's picture, the common one without it. The
 * address of the picture is absolute, as the robots require.
 */
export function previewTags(title: string, origin: string, imagePath = COMMON_IMAGE_PATH): string {
  const tags: [string, string, string][] = [
    ['property', 'og:type', 'website'],
    ['property', 'og:site_name', 'La Pince'],
    ['property', 'og:title', title],
    ['property', 'og:description', PREVIEW_DESCRIPTION],
    ['property', 'og:image', `${origin}${imagePath}`],
    ['property', 'og:image:width', String(PREVIEW_WIDTH)],
    ['property', 'og:image:height', String(PREVIEW_HEIGHT)],
    ['name', 'twitter:card', 'summary_large_image'],
    ['name', 'description', PREVIEW_DESCRIPTION],
  ];
  return tags.map(([key, name, content]) => `<meta ${key}="${name}" content="${escapeAttribute(content)}" />`).join('');
}
