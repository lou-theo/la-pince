export interface Board {
  readonly title: string;
  /** Label of each version, in order (before, after). */
  readonly versions: readonly string[];
  /** Each screen with the path of its image in each version, relative to the board; undefined when the screen is absent from that version. */
  readonly screens: readonly Screen[];
  /** Width of each image on the board, in CSS pixels. */
  readonly imageWidth: number;
  /** `across`: one column per screen and one row per version, compact for narrow phone screenshots; `down`: one row per screen. */
  readonly screensGo: 'across' | 'down';
}

interface Screen {
  readonly label: string;
  readonly images: readonly (string | undefined)[];
}

const escapeHtml = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

/** Board of screenshots, each screen in each version, as an HTML page to capture; a screen that only the last version has goes to a table of its own, without its empty columns. */
export function boardHtml({ title, versions, screens, imageWidth, screensGo }: Board): string {
  const cell = (label: string, image: string | undefined) =>
    image === undefined
      ? '<td class="absent">absent</td>'
      : `<td><img src="${escapeHtml(image)}" width="${String(imageWidth)}" alt="${escapeHtml(label)}"></td>`;
  const header = (labels: readonly string[]) => `<tr><th></th>${labels.map((label) => `<th>${escapeHtml(label)}</th>`).join('')}</tr>`;
  const row = (label: string, cells: readonly string[]) => `<tr><th scope="row">${escapeHtml(label)}</th>${cells.join('')}</tr>`;
  const table = (tableVersions: readonly string[], tableScreens: readonly Screen[]) => {
    const [head, body] =
      screensGo === 'across'
        ? [
            header(tableScreens.map((screen) => screen.label)),
            tableVersions.map((version, index) =>
              row(
                version,
                tableScreens.map((screen) => cell(screen.label, screen.images[index])),
              ),
            ),
          ]
        : [
            header(tableVersions),
            tableScreens.map((screen) =>
              row(
                screen.label,
                tableVersions.map((_, index) => cell(screen.label, screen.images[index])),
              ),
            ),
          ];
    return `<table>\n<thead>${head}</thead>\n<tbody>\n${body.join('\n')}\n</tbody>\n</table>`;
  };
  const last = versions.length - 1;
  const isNew = (screen: Screen) =>
    last > 0 && screen.images[last] !== undefined && screen.images.slice(0, last).every((image) => image === undefined);
  const changed = screens.filter((screen) => !isNew(screen));
  const added = screens.filter(isNew).map((screen) => ({ ...screen, images: screen.images.slice(last) }));
  const tables = [
    ...(changed.length > 0 ? [table(versions, changed)] : []),
    ...(added.length > 0 ? ['<h2>Nouveaux écrans</h2>', table(versions.slice(last), added)] : []),
  ];
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<style>
  body { margin: 24px; font: 15px system-ui, sans-serif; background: #f5f5f4; color: #1c1917; }
  h1 { font-size: 18px; margin: 0 0 16px; }
  h2 { font-size: 16px; margin: 24px 0 8px; }
  table { border-collapse: separate; border-spacing: 16px 12px; }
  th { text-align: left; vertical-align: top; font-weight: 600; }
  img { display: block; border: 1px solid #d6d3d1; border-radius: 8px; background: #fff; }
  .absent { width: ${String(imageWidth)}px; height: 120px; text-align: center; color: #78716c; border: 1px dashed #a8a29e; border-radius: 8px; }
</style>
</head>
<body>
<h1>${escapeHtml(title)}</h1>
${tables.join('\n')}
</body>
</html>
`;
}
