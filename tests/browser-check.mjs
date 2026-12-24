/**
 * End-to-end test in headless Chrome with a simulated printer
 * (tests/fake-printer.js): opens a photo, prints it and checks the JPEG the
 * printer got. Then it stops the web server and does the same again, offline.
 *
 *   node tests/browser-check.mjs [folder for screenshots]
 */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { fakeBluetooth } from './fake-printer.js';

const root = resolve(import.meta.dirname, '..');
const shots = process.argv[2] && resolve(process.argv[2]);
const port = 9335;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};
const server = createServer((req, res) => {
  let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path.endsWith('/')) path += 'index.html';
  try {
    const body = readFileSync(join(root, path));
    res.writeHead(200, {
      'content-type': types[extname(path)] ?? 'application/octet-stream',
      // As on the web server, so that anything it would block fails here first.
      'content-security-policy':
        "default-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
}).listen(0);
const base = `http://127.0.0.1:${server.address().port}/`;

const profile = mkdtempSync(join(tmpdir(), 'fotodrucker-chrome-'));
const chrome = spawn(
  'google-chrome-stable',
  [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    'about:blank',
  ],
  { stdio: 'ignore' },
);

class Tab {
  #ws;
  #id = 0;
  #pending = new Map();
  errors = [];

  static async open(url) {
    // A cold Chrome start on a shared CI runner occasionally takes over 10 s.
    for (let i = 0; i < 150; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`, {
          method: 'PUT',
        });
        const tab = new Tab();
        await tab.#connect((await res.json()).webSocketDebuggerUrl);
        return tab;
      } catch {
        await wait(200);
      }
    }
    throw new Error('Chrome does not respond within 30 s');
  }

  #connect(url) {
    return new Promise((ok, fail) => {
      this.#ws = new WebSocket(url);
      this.#ws.addEventListener('message', (event) => {
        const m = JSON.parse(event.data);
        if (m.method === 'Runtime.exceptionThrown')
          this.errors.push(
            m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text,
          );
        if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error')
          this.errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
        const done = this.#pending.get(m.id);
        if (done) {
          this.#pending.delete(m.id);
          done(m);
        }
      });
      this.#ws.addEventListener('open', ok);
      this.#ws.addEventListener('error', fail);
    });
  }

  async send(method, params = {}) {
    const id = ++this.#id;
    const m = await new Promise((ok) => {
      this.#pending.set(id, ok);
      this.#ws.send(JSON.stringify({ id, method, params }));
    });
    if (m.error) throw new Error(`${method}: ${m.error.message}`);
    return m.result;
  }

  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails)
      throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  }

  async until(expression, timeout = 60000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (await this.eval(expression)) return;
      await wait(200);
    }
    throw new Error(`Timeout: ${expression}`);
  }
}

let failed = false;
const check = (ok, msg) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`);
  if (!ok) failed = true;
};

// Runs in the page: a photo with a different colour in each corner.
const choosePhoto = (width, height) => `(async () => {
  const canvas = new OffscreenCanvas(${width}, ${height});
  const ctx = canvas.getContext('2d');
  ['red', 'lime', 'blue', 'yellow'].forEach((colour, i) => {
    ctx.fillStyle = colour;
    ctx.fillRect((i % 2) * ${width / 2}, (i >> 1) * ${height / 2}, ${width / 2}, ${height / 2});
  });
  const files = new DataTransfer();
  files.items.add(new File([await canvas.convertToBlob({ type: 'image/jpeg' })], 'foto.jpg', { type: 'image/jpeg' }));
  const input = document.querySelector('.file');
  input.files = files.files;
  input.dispatchEvent(new Event('change'));
})()`;

// Runs in the page: size and corner colours of the last printed JPEG.
const printedImage = `(async () => {
  const jpeg = fake.printer.printed.at(-1);
  const image = await createImageBitmap(new Blob([jpeg], { type: 'image/jpeg' }));
  const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d');
  ctx.drawImage(image, 0, 0);
  const colour = (x, y) => {
    const [r, g, b] = ctx.getImageData(x, y, 1, 1).data;
    return r > 128 ? (g > 128 ? 'yellow' : 'red') : g > 128 ? 'lime' : 'blue';
  };
  return [image.width, image.height, jpeg.length <= 100000,
    colour(20, 20), colour(580, 20), colour(20, 780), colour(580, 780)].join(' ');
})()`;

const text = (id) => `document.getElementById('${id}').textContent`;
const click = (id) => `document.getElementById('${id}').click()`;

try {
  const tab = await Tab.open('about:blank');
  await tab.send('Runtime.enable');
  await tab.send('Page.enable');
  await tab.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `globalThis.fake = (${fakeBluetooth})();
      Object.defineProperty(navigator, 'bluetooth', { value: fake });`,
  });
  await tab.send('Emulation.setDeviceMetricsOverride', {
    width: 412,
    height: 860,
    deviceScaleFactor: 2,
    mobile: true,
  });
  const shoot = async (name) => {
    if (!shots) return;
    mkdirSync(shots, { recursive: true });
    const { data } = await tab.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(shots, `${name}.png`), Buffer.from(data, 'base64'));
  };
  const goto = async (url) => {
    await tab.send('Page.navigate', { url });
    await tab.until(`document.readyState === 'complete' && ${text('version')} !== ''`);
  };
  const print = async (want, message) => {
    await tab.eval(click('print'));
    await tab.until(`${text('message')} !== ''`);
    const said = await tab.eval(text('message'));
    check(said === message, `message: ${said}`);
    const got = await tab.eval(printedImage);
    check(got === want, `printed: ${got}`);
  };

  await goto(base);
  await tab.until(`${text('offline')} === 'Offline bereit'`);
  await shoot('1-start');

  await tab.eval(choosePhoto(4000, 3000));
  await tab.until(`document.getElementById('film').classList.contains('landscape')`);
  await shoot('2-quer');
  await tab.eval(click('print'));
  await tab.until(`${text('print')}.includes('Überträgt')`);
  await shoot('3-druckt');
  check(await tab.eval(`document.getElementById('tools').hidden`), 'no editing while printing');
  await tab.eval(click('cancel'));
  await tab.until(`${text('print')} === 'Drucken'`);
  check((await tab.eval('fake.printer.printed.length')) === 0, 'cancelled, nothing printed');

  // The landscape film is turned clockwise for the printer.
  await print('600 800 true blue red yellow lime', 'Fertig. Noch 7 Bilder im Drucker.');
  check((await tab.eval('fake.printer.dialogs')) === 1, 'one device dialog for both');
  check((await tab.eval(text('printer'))) === '7 Bilder · 80 %', 'film and battery shown');
  await shoot('4-fertig');

  // From here on there is no server any more.
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
  const online = await fetch(base).then(
    () => true,
    () => false,
  );
  check(!online, 'web server stopped');
  await goto(base);
  await tab.eval(choosePhoto(1500, 2000));
  await tab.until(`!document.getElementById('photo').hidden`);
  await shoot('5-hoch-offline');
  await print('600 800 true red lime blue yellow', 'Fertig. Noch 7 Bilder im Drucker.');

  // The share menu posts the photo to ./teilen, which only the service worker answers.
  await tab.eval(`(async () => {
    const files = new DataTransfer();
    files.items.add(new File([await (await fetch('icons/icon-512.png')).blob()], 'foto.png', { type: 'image/png' }));
    const form = document.createElement('form');
    Object.assign(form, { method: 'post', action: 'teilen', enctype: 'multipart/form-data' });
    const input = Object.assign(document.createElement('input'), { type: 'file', name: 'foto' });
    input.files = files.files;
    form.append(input);
    document.body.append(form);
    globalThis.leaving = true;
    form.submit();
  })()`);
  await tab.until(`!globalThis.leaving && !document.getElementById('photo').hidden`, 5000);
  check((await tab.eval('location.href')) === base, 'shared photo opened offline');
  check(
    (await tab.eval(`caches.open('fotodrucker-geteilt').then((c) => c.keys()).then((k) => k.length)`)) === 0,
    'shared photo not kept',
  );

  check(tab.errors.length === 0, `no console errors ${tab.errors.join(' | ')}`);
} catch (error) {
  check(false, error.stack);
} finally {
  chrome.kill();
  server.close();
  await wait(300);
  rmSync(profile, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
