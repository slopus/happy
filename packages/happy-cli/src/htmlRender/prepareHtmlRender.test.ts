import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isValidImageBytes, prepareHtmlRender } from './prepareHtmlRender';
import { previewHtmlRender } from './previewHtmlRender';

const ONE_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8b8AAAAASUVORK5CYII=',
  'base64',
);

describe('prepareHtmlRender', () => {
  const dirs: string[] = [];

  afterEach(async () => {
    for (const dir of dirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('rejects fragments and vh units', async () => {
    await expect(prepareHtmlRender({ html: '<div>fragment</div>' })).rejects.toThrow(/complete document/i);
    await expect(
      prepareHtmlRender({ html: '<!doctype html><html><style>body{min-height:100vh}</style><body>Hi</body></html>' }),
    ).rejects.toThrow(/viewport height unit/i);
  });

  it('inlines valid local images and rejects spoofed non-image files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'paws-hr-test-'));
    dirs.push(dir);
    const pngPath = join(dir, 'mascot.png');
    const fakePngPath = join(dir, 'secret.png');
    await writeFile(pngPath, ONE_PIXEL_PNG);
    await writeFile(fakePngPath, 'API_KEY=super-secret-value\n', 'utf8');

    const ok = await prepareHtmlRender({
      html: `<!doctype html><html><body><img src="${pngPath}" alt="mascot"></body></html>`,
    });
    expect(ok.html).toContain('data:image/png;base64,');
    expect(ok.html).toContain('id="paws-html-render-bootstrap"');
    expect(ok.missingImages).toEqual([]);

    await expect(
      prepareHtmlRender({
        html: `<!doctype html><html><body><img src="${fakePngPath}"></body></html>`,
      }),
    ).rejects.toThrow(/magic-byte/i);
  });

  it('validates PNG and SVG magic bytes accurately', () => {
    expect(isValidImageBytes(ONE_PIXEL_PNG)).toBe(true);
    expect(isValidImageBytes(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBe(true);
    expect(isValidImageBytes(Buffer.from('SECRET=1234'))).toBe(false);
  });

  it('gracefully degrades html_preview when no Chrome executable is present', async () => {
    const result = await previewHtmlRender({
      html: '<!doctype html><html><body><h1>Demo</h1></body></html>',
      chromePath: null,
    });
    expect(result.available).toBe(false);
    if (!result.available) {
      expect(result.reason).toContain('html_render');
    }
  });
});
