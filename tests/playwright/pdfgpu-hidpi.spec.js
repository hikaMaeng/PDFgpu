const { test, expect } = require('@playwright/test');
const { resolve } = require('node:path');
const { decodePng } = require('./lib/png');

// Served from dist by routing: the harness needs no bundler because its provider
// never loads PDFium. The origin is localhost so that WebGPU sees a secure context.
const origin = 'http://localhost:51999';
const dist = resolve(__dirname, '../../packages/pdfgpu/dist');

async function openViewer(page, backend, width) {
  await page.route(`${origin}/dist/**`, (route) => route.fulfill({
    contentType: 'text/javascript',
    path: resolve(dist, new URL(route.request().url()).pathname.slice('/dist/'.length)),
  }));
  await page.route(`${origin}/hidpi-harness`, (route) => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><body style="margin:0"><main><div id="viewer" style="width: ${width}px; height: 600px"></div></main>`,
  }));
  if (backend === 'unsupported') await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }));
  await page.goto(`${origin}/hidpi-harness`);
  const hasAdapter = await page.evaluate(async () => Boolean(await navigator.gpu?.requestAdapter()));
  test.skip(backend === 'webgpu' && !hasAdapter && process.env.PDFGPU_REQUIRE_WEBGPU !== '1', 'WebGPU adapter unavailable');
  await page.evaluate(async () => {
    const { createPdfGpuViewer } = await import('/dist/index.js');
    const provider = {
      kind: 'webapi',
      async open() { return { pageCount: 1, pages: [{ index: 0, widthPts: 600, heightPts: 800, rotation: 0 }] }; },
      async renderPreview({ pageIndex, dpi }) {
        const canvas = new OffscreenCanvas(600, 800);
        const context = canvas.getContext('2d');
        context.fillStyle = '#d00';
        context.fillRect(0, 0, 600, 800);
        return { source: canvas.transferToImageBitmap(), width: 600, height: 800, dpi, pageIndex, kind: 'preview' };
      },
      renderTile: () => new Promise(() => {}),
      dispose() {},
    };
    window.viewer = await createPdfGpuViewer({ container: document.getElementById('viewer'), provider, fitMode: 'width' });
    await window.viewer.load('fixture.pdf');
  });
  const viewer = page.getByRole('region', { name: 'PDF viewer' });
  await expect(viewer.getByTestId('pdfgpu-page-shell')).toHaveAttribute('data-render-state', 'preview');
  expect(await page.evaluate(() => window.viewer.getState().backend)).toBe(backend);
  return viewer.locator('canvas');
}

const backing = (canvas) => canvas.evaluate(({ width, height }) => [width, height]);

for (const backend of ['webgpu', 'unsupported']) {
  const name = backend === 'webgpu' ? 'WebGPU' : 'Canvas 2D';

  // Chrome's metrics override changes devicePixelRatio and query matching but
  // delivers no resize, media query or ResizeObserver event, so the test sends
  // the media query event itself. A real display move is not covered here.
  test(`rebuilds the canvas on a resolution query change with ${name}`, async ({ page }) => {
    await page.addInitScript(() => {
      const matchMedia = window.matchMedia.bind(window);
      window.matchMedia = (query) => {
        const list = matchMedia(query);
        if (query.includes('dppx')) window.ratioQuery = list;
        return list;
      };
    });
    const canvas = await openViewer(page, backend, 800);
    await expect.poll(() => backing(canvas)).toEqual([800, 600]);
    const { width, height } = page.viewportSize();
    const cdp = await page.context().newCDPSession(page);
    for (const ratio of [2, 1.5, 1]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: ratio, mobile: false });
      await expect.poll(() => page.evaluate(() => window.ratioQuery.matches)).toBe(false);
      await page.evaluate(() => { window.ratioQuery.dispatchEvent(new Event('change')); });
      await expect.poll(() => backing(canvas)).toEqual([800 * ratio, 600 * ratio]);
    }
    expect(await page.evaluate(() => window.ratioQuery.matches)).toBe(true);
  });

  test.describe(() => {
    test.use({ deviceScaleFactor: 2 });
    test(`paints a viewer wider than the texture limit with ${name}`, async ({ page }) => {
      const canvas = await openViewer(page, backend, 4200);
      await expect.poll(() => backing(canvas)).toEqual([8192, Math.round(600 * 8192 / 4200)]);
      const png = decodePng(await page.screenshot({ clip: { x: 100, y: 100, width: 20, height: 20 } }));
      expect(Array.from(png.rgba.slice(0, 3))).toEqual([221, 0, 0]);
    });
  });
}
