import { fill, filmSize, flipFilm, isWhole, move, turn, whole, zoom } from './crop.js';
import { draw, loadPhoto, renderJpeg } from './image.js';
import { Printer, PrinterError } from './printer.js';
import { VERSION } from './version.js';

const $ = (id) => document.getElementById(id);
const canvas = $('photo');
const ctx = canvas.getContext('2d', { alpha: false });
const printer = new Printer();

let photo = null;
let crop = null;
let printing = null; // AbortController of the running print

// --- Messages -------------------------------------------------------------

function say(text = '', isError = false) {
  $('message').textContent = text;
  $('message').classList.toggle('error', isError);
}

function fail(error) {
  // The user closed the device dialog or pressed "Abbrechen".
  if (error.name === 'NotFoundError' || error.name === 'AbortError') return say();
  console.warn(error);
  say(
    error instanceof PrinterError ? error.message : 'Das hat nicht geklappt. Bitte nochmal versuchen.',
    true,
  );
}

const pictures = (n) => (n === 1 ? '1 Bild' : `${n} Bilder`);

// --- Photo ----------------------------------------------------------------

let drawing = 0;
function show(next) {
  crop = next;
  cancelAnimationFrame(drawing);
  drawing = requestAnimationFrame(() => {
    const { width, height } = filmSize(crop);
    // Resizing clears the canvas and costs memory, so only when the format changes.
    if (canvas.width !== width) Object.assign(canvas, { width, height });
    $('film').classList.toggle('landscape', crop.landscape);
    $('format').textContent = crop.landscape ? 'Hochformat' : 'Querformat';
    $('whole').setAttribute('aria-pressed', isWhole(photo, crop));
    draw(ctx, photo, crop);
  });
}

async function open(blob) {
  if (printing) return;
  say();
  let next;
  try {
    next = await loadPhoto(blob);
  } catch (error) {
    console.warn(error);
    return say('Dieses Bild kann der Browser nicht öffnen.', true);
  }
  photo?.close();
  photo = next;
  canvas.hidden = false;
  $('empty').hidden = true;
  show(turn(photo, 0));
  update();
}

for (const input of document.querySelectorAll('.file')) {
  input.addEventListener('change', () => {
    const [file] = input.files;
    if (file) open(file);
    input.value = ''; // so that choosing the same photo again counts as a change
  });
}

$('turn').addEventListener('click', () => show(turn(photo, crop.turns + 1)));
$('format').addEventListener('click', () => show(flipFilm(photo, crop)));
$('whole').addEventListener('click', () => show((isWhole(photo, crop) ? fill : whole)(photo, crop)));

// --- Moving and zooming ---------------------------------------------------

const fingers = new Map();

/** Position on the film, measured from its centre. */
function onFilm({ clientX, clientY }) {
  const box = canvas.getBoundingClientRect();
  return {
    x: ((clientX - box.left) / box.width - 0.5) * canvas.width,
    y: ((clientY - box.top) / box.height - 0.5) * canvas.height,
  };
}

function grip() {
  const [a, b = a] = [...fingers.values()];
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, spread: Math.hypot(a.x - b.x, a.y - b.y) };
}

canvas.addEventListener('pointerdown', (event) => {
  if (printing || fingers.size === 2) return;
  canvas.setPointerCapture(event.pointerId);
  fingers.set(event.pointerId, onFilm(event));
});
canvas.addEventListener('pointermove', (event) => {
  if (printing || !fingers.has(event.pointerId)) return;
  const before = grip();
  fingers.set(event.pointerId, onFilm(event));
  const after = grip();
  let next = move(photo, crop, after.x - before.x, after.y - before.y);
  if (before.spread && after.spread) next = zoom(photo, next, after.spread / before.spread, after.x, after.y);
  show(next);
});
for (const type of ['pointerup', 'pointercancel'])
  canvas.addEventListener(type, (event) => fingers.delete(event.pointerId));

canvas.addEventListener(
  'wheel',
  (event) => {
    event.preventDefault();
    const { x, y } = onFilm(event);
    if (!printing) show(zoom(photo, crop, Math.exp(-event.deltaY / 500), x, y));
  },
  { passive: false },
);

const KEYS = {
  ArrowLeft: () => move(photo, crop, -20, 0),
  ArrowRight: () => move(photo, crop, 20, 0),
  ArrowUp: () => move(photo, crop, 0, -20),
  ArrowDown: () => move(photo, crop, 0, 20),
  '+': () => zoom(photo, crop, 1.1),
  '-': () => zoom(photo, crop, 1 / 1.1),
};
canvas.addEventListener('keydown', (event) => {
  if (printing || !KEYS[event.key]) return;
  event.preventDefault();
  show(KEYS[event.key]());
});

// --- Printer --------------------------------------------------------------

function update() {
  const { state, status } = printer;
  $('printer').dataset.state = state;
  $('printer').textContent =
    state === 'connecting'
      ? 'Verbinde …'
      : state === 'ready'
        ? `${pictures(status.film)} · ${status.charging ? 'lädt, ' : ''}${status.battery} %`
        : 'Drucker verbinden';
  $('printer').disabled = !printer.supported || state !== 'off';

  $('film').classList.toggle('busy', Boolean(printing));
  $('tools').hidden = !photo || Boolean(printing);
  $('start').hidden = Boolean(photo);
  $('print').hidden = !photo;
  $('print').disabled = !printer.supported || Boolean(printing) || state === 'connecting';
  if (!printing) {
    $('print').textContent = 'Drucken';
    $('print').style.removeProperty('--progress');
    $('cancel').hidden = true;
  }
}
printer.addEventListener('change', update);

$('printer').addEventListener('click', () => {
  say();
  printer.connect().catch(fail);
});

function progress(done) {
  $('cancel').hidden = done === null;
  $('print').style.setProperty('--progress', `${(done ?? 1) * 100}%`);
  $('print').textContent = done === null ? 'Druckt …' : `Überträgt … ${Math.round(done * 100)} %`;
}

$('print').addEventListener('click', async () => {
  say();
  printing = new AbortController();
  update();
  let lock;
  try {
    // First of all, because the device dialog needs the fresh click.
    await printer.connect();
    // The transfer stops when the display goes dark.
    lock = await navigator.wakeLock?.request('screen').catch(() => null);
    const jpeg = await renderJpeg(photo, crop);
    const confirmed = await printer.print(jpeg, { onProgress: progress, signal: printing.signal });
    say(
      confirmed
        ? `Fertig. Noch ${pictures(printer.status?.film ?? 0)} im Drucker.`
        : 'Gesendet, aber der Drucker hat das Bild nicht bestätigt. Bitte nachsehen, ob es herauskam.',
      !confirmed,
    );
  } catch (error) {
    fail(error);
  } finally {
    lock?.release();
    printing = null;
    update();
  }
});
$('cancel').addEventListener('click', () => printing?.abort());

// Film and battery also change without the app, e.g. with a new film pack.
const refresh = () => {
  if (document.visibilityState === 'visible') printer.refresh().catch(console.warn);
};
setInterval(refresh, 20000);
document.addEventListener('visibilitychange', () => {
  refresh();
  if (document.visibilityState === 'visible') printer.restore().catch(console.warn);
});

// --- Start ----------------------------------------------------------------

/** A photo from the share menu: the service worker has put it into a cache. */
async function openShared() {
  if (!new URLSearchParams(location.search).has('geteilt')) return;
  history.replaceState(null, '', './');
  const cache = await caches.open('fotodrucker-geteilt');
  const response = await cache.match('foto');
  await cache.delete('foto');
  if (response) await open(await response.blob());
}

let installPrompt = null;
addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  installPrompt = event;
  $('install').hidden = false;
});
$('install').addEventListener('click', () => {
  installPrompt.prompt();
  $('install').hidden = true;
});

$('version').textContent = VERSION === 'dev' ? 'dev' : `v${VERSION}`;
update();
if (!printer.supported)
  say('Dieser Browser kann kein Bluetooth. Am Handy geht es mit Chrome unter Android.', true);
printer.restore().catch(console.warn);
openShared().catch(fail);

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(console.warn);
  navigator.serviceWorker.ready.then(() => {
    $('offline').textContent = 'Offline bereit';
  });
  // Asks the browser not to evict the offline copy when storage runs low.
  navigator.storage?.persist?.();
}
