import { describe, expect, it } from 'vitest';

import { PREVIEW_DESCRIPTION, previewTags } from './preview.ts';

describe('previewTags', () => {
  it('names the group and points at the picture by an absolute address', () => {
    const tags = previewTags('Trip', 'https://example.org');
    expect(tags).toContain('<meta property="og:title" content="Trip" />');
    expect(tags).toContain(`<meta property="og:description" content="${PREVIEW_DESCRIPTION}" />`);
    expect(tags).toContain('<meta property="og:image" content="https://example.org/apercu.png" />');
    expect(tags).toContain('<meta name="twitter:card" content="summary_large_image" />');
  });

  it("points at the group's own picture when it has one", () => {
    expect(previewTags('Trip', 'https://example.org', '/api/previews/v')).toContain(
      '<meta property="og:image" content="https://example.org/api/previews/v" />',
    );
  });

  it('escapes a title that would close the attribute or open a tag', () => {
    expect(previewTags('"><script>alert(1)</script> & co', 'https://example.org')).toContain(
      '<meta property="og:title" content="&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt; &amp; co" />',
    );
  });
});
