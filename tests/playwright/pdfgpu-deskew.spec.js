const { test, expect } = require('@playwright/test');
const { readFileSync } = require('node:fs');
const { createServer } = require('node:http');
const { extname, resolve } = require('node:path');
const { deflateSync } = require('node:zlib');
const { decodePng } = require('./lib/png');

const WIDTH = 600;
const HEIGHT = 840;
const BASELINE = 210;
const ANGLES = [0.85, -0.7, 0];

function scan(angle) {
  const pixels = Buffer.alloc(WIDTH * HEIGHT, 255);
  const slope = Math.tan(angle * Math.PI / 180);
  for (const y of [72, 109, 159, BASELINE, 248, 286, 350, 393, 431, 485, 547, 588, 640, 681, 735, 779]) {
    for (let x = 42; x < WIDTH - 42; x++) {
      if ((x + (y % 11)) % 17 >= 13) continue;
      const row = Math.round(y + slope * (x - WIDTH / 2));
      for (let offset = -2; offset <= 2; offset++) pixels[(row + offset) * WIDTH + x] = 18;
    }
  }
  return deflateSync(pixels);
}

function scannedPdf() {
  const stream = (dictionary, data) => Buffer.concat([
    Buffer.from(`<< ${dictionary} /Length ${data.length} >>\nstream\n`), data, Buffer.from('\nendstream'),
  ]);
  const objects = [
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
    Buffer.from('<< /Type /Pages /Kids [3 0 R 6 0 R 9 0 R] /Count 3 >>'),
  ];
  for (const angle of ANGLES) {
    const page = objects.length + 1;
    objects.push(
      Buffer.from(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 450 630] /Resources << /XObject << /Scan ${page + 2} 0 R >> >> /Contents ${page + 1} 0 R >>`),
      stream('', Buffer.from('q 450 0 0 630 0 0 cm /Scan Do Q')),
      stream(`/Type /XObject /Subtype /Image /Width ${WIDTH} /Height ${HEIGHT} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode`, scan(angle)),
    );
  }
  const parts = [Buffer.from('%PDF-1.4\n')];
  let offset = parts[0].length;
  let xref = '0000000000 65535 f \n';
  for (const [index, object] of objects.entries()) {
    xref += `${String(offset).padStart(10, '0')} 00000 n \n`;
    const wrapped = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`), object, Buffer.from('\nendobj\n')]);
    parts.push(wrapped);
    offset += wrapped.length;
  }
  parts.push(Buffer.from(`xref\n0 ${objects.length + 1}\n${xref}trailer\n<< /Root 1 0 R /Size ${objects.length + 1} >>\nstartxref\n${offset}\n%%EOF\n`));
  return Buffer.concat(parts);
}

function lineSlope(png, { left, right, row, radius }) {
  const measure = (x) => {
    let weighted = 0;
    let ink = 0;
    for (let y = Math.round(row - radius); y <= row + radius; y++) {
      for (let dx = -18; dx <= 18; dx++) {
        const darkness = 255 - png.rgba[(y * png.width + Math.round(x) + dx) * 4];
        ink += darkness;
        weighted += darkness * y;
      }
    }
    expect(ink).toBeGreaterThan(1000);
    return weighted / ink;
  };
  return Math.atan2(measure(right) - measure(left), right - left) * 180 / Math.PI;
}

const DIST = resolve(__dirname, '../../packages/pdfgpu/dist');
const PDFIUM = resolve(__dirname, '../../node_modules/@embedpdf/pdfium/dist');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm', '.pdf': 'application/pdf' };

// The two PDFium specifiers a bundler normally resolves. Import maps do not reach
// workers, so the server rewrites them; everything else is served as built.
function pdfiumCore() {
  let source = readFileSync(resolve(DIST, 'engine/pdfiumCore.js'), 'utf8');
  for (const [from, to] of [
    ["import('@embedpdf/pdfium')", "import('/pdfium/index.browser.js')"],
    ["import('@embedpdf/pdfium/pdfium.wasm?url')", "Promise.resolve({ default: '/pdfium/pdfium.wasm' })"],
  ]) {
    if (!source.includes(from)) throw new Error(`pdfiumCore.js no longer contains ${from}`);
    source = source.replace(from, to);
  }
  return source;
}

function respond(pathname) {
  if (pathname === '/harness.html') return '<!doctype html><main><div id="viewer" style="width: 865px; height: 595px"></div></main>';
  if (pathname === '/deskew.pdf') return scannedPdf();
  if (pathname === '/dist/engine/pdfiumCore.js') return pdfiumCore();
  if (pathname.startsWith('/dist/')) return readFileSync(resolve(DIST, pathname.slice('/dist/'.length)));
  if (pathname.startsWith('/pdfium/')) return readFileSync(resolve(PDFIUM, pathname.slice('/pdfium/'.length)));
  return undefined;
}

let server;
let origin;

test.use({ deviceScaleFactor: 2 });

test.beforeAll(async () => {
  server = createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    try {
      const body = respond(pathname);
      response.writeHead(body === undefined ? 404 : 200, { 'content-type': TYPES[extname(pathname)] ?? 'text/plain' });
      response.end(body);
    } catch (error) {
      response.writeHead(500, { 'content-type': 'text/plain' });
      response.end(String(error));
    }
  });
  await new Promise((done, fail) => server.once('error', fail).listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${server.address().port}`;
});

test.afterAll(async () => {
  server?.closeAllConnections();
  await new Promise((done) => (server ? server.close(done) : done()));
});

for (const backend of ['webgpu', 'unsupported']) test(`corrects opposite scan angles with ${backend === 'webgpu' ? 'WebGPU' : 'Canvas 2D'}`, async ({ page }) => {
  if (backend === 'unsupported') await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }));
  await page.goto(`${origin}/harness.html`);
  const hasAdapter = await page.evaluate(async () => Boolean(await navigator.gpu?.requestAdapter()));
  test.skip(backend === 'webgpu' && !hasAdapter && process.env.PDFGPU_REQUIRE_WEBGPU !== '1', 'WebGPU adapter unavailable');
  await page.evaluate(async () => {
    const { createPdfDocumentEngine, createPdfGpuViewer } = await import('/dist/index.js');
    const engine = await createPdfDocumentEngine({ poolSize: 3 });
    const render = engine.tryRenderForViewer.bind(engine);
    const requests = [];
    let allowDetail = false;
    engine.tryRenderForViewer = (slot, task, detectSkew) => {
      if (!allowDetail && task.kind === 'detail') return undefined;
      const result = render(slot, task, detectSkew);
      if (result && task.kind === 'preview' && detectSkew) requests.push(task.pageIndex);
      return result;
    };
    const container = document.getElementById('viewer');
    const viewer = await createPdfGpuViewer({ container, provider: engine, deskew: true });
    window.deskewTest = {
      viewer,
      requests,
      detail() { allowDetail = true; viewer.setDetailDpi(240); },
    };
    await viewer.load('/deskew.pdf');
  });
  const viewer = page.getByRole('region', { name: 'PDF viewer' });
  const canvas = viewer.locator('canvas');
  const backing = await canvas.evaluate((element) => ({
    width: element.width,
    height: element.height,
    styleWidth: element.style.width,
    styleHeight: element.style.height,
  }));
  expect(backing.width).toBe(Math.round(parseFloat(backing.styleWidth) * 2));
  expect(backing.height).toBe(Math.round(parseFloat(backing.styleHeight) * 2));
  const shell = (index) => viewer.getByTestId('pdfgpu-page-shell').and(viewer.locator(`[data-page-index="${index}"]`));
  await expect(shell(0)).toHaveAttribute('data-render-state', 'preview');
  expect(await page.evaluate(() => window.deskewTest.viewer.getState().backend)).toBe(backend);

  async function inspect(index) {
    return page.evaluate((pageIndex) => {
      const { viewer } = window.deskewTest;
      const transform = viewer.getPageTransform(pageIndex);
      const overlay = viewer.projectOverlays([{ pageIndex, rect: { x: 32, y: 70, width: 60, height: 35 }, borderColor: 'red' }])[0];
      const rotation = overlay?.rotation;
      let error;
      if (rotation) {
        const dx = overlay.left - rotation.centerX;
        const dy = overlay.top - rotation.centerY;
        const left = rotation.centerX + Math.cos(rotation.radians) * dx - Math.sin(rotation.radians) * dy;
        const top = rotation.centerY + Math.sin(rotation.radians) * dx + Math.cos(rotation.radians) * dy;
        error = Math.hypot(left - (transform.a * 32 + transform.c * 70 + transform.e), top - (transform.b * 32 + transform.d * 70 + transform.f));
      }
      return { degrees: Math.atan2(transform.b, transform.a) * 180 / Math.PI, rotation, error };
    }, index);
  }
  async function screenLine(index, zoom) {
    const metrics = await shell(index).evaluate((page) => ({
      left: parseFloat(page.style.left), top: parseFloat(page.style.top),
      scroll: page.parentElement.parentElement.scrollTop,
    }));
    const png = decodePng(await canvas.screenshot({ scale: 'css' }));
    return lineSlope(png, {
      left: metrics.left + 150 * zoom, right: metrics.left + 450 * zoom,
      row: metrics.top - metrics.scroll + BASELINE * zoom, radius: 12 * zoom,
    });
  }
  const first = await inspect(0);
  expect(Math.abs(first.degrees + ANGLES[0])).toBeLessThan(0.14);
  expect(first.error).toBeLessThan(0.01);
  expect(Math.abs(await screenLine(0, 1))).toBeLessThan(0.2);

  await page.evaluate(() => {
    window.deskewTest.detail();
    window.deskewTest.viewer.setZoom(1.2);
  });
  await expect(shell(0)).toHaveAttribute('data-render-state', 'detail');
  expect(Math.abs(await screenLine(0, 1.2))).toBeLessThan(0.2);
  expect(await page.evaluate(() => window.deskewTest.requests.filter((index) => index === 0).length)).toBe(1);

  const capture = await page.evaluate(async () => {
    const { viewer } = window.deskewTest;
    const overlay = viewer.projectOverlays([{ pageIndex: 0, rect: { x: 60, y: 140, width: 300, height: 35 }, borderColor: 'red' }])[0];
    return viewer.captureRegion({ x: overlay.left, y: overlay.top }, { x: overlay.left + overlay.width, y: overlay.top + overlay.height });
  });
  const clip = decodePng(Buffer.from(capture.imageBase64, 'base64'));
  expect(capture.rect.width).toBeGreaterThan(300);
  expect(clip.width).toBe(1000);
  expect(Math.abs(lineSlope(clip, { left: 90, right: 910, row: 52, radius: 20 }))).toBeLessThan(0.2);

  await page.evaluate(() => window.deskewTest.viewer.scrollToPage(1));
  await expect.poll(async () => (await inspect(1)).rotation?.radians ?? 0).toBeGreaterThan(0.008);
  const second = await inspect(1);
  expect(Math.abs(second.degrees + ANGLES[1])).toBeLessThan(0.14);
  expect(second.error).toBeLessThan(0.01);
  await expect(shell(1)).toHaveAttribute('data-render-state', 'detail');
  expect(Math.abs(await screenLine(1, 1.2))).toBeLessThan(0.2);

  await page.evaluate(() => window.deskewTest.viewer.scrollToPage(2));
  await expect(shell(2)).toHaveAttribute('data-render-state', 'detail');
  expect(await inspect(2)).toMatchObject({ degrees: 0, rotation: undefined });
  await expect(viewer.getByTestId('pdfgpu-text-layer')).not.toHaveCount(0);
});
