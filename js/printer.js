import {
  encode,
  encodeImage,
  encodeStart,
  INFO,
  NOTIFY_CHAR,
  OP,
  PacketReader,
  parseBattery,
  parseFilm,
  parseImageSize,
  SERVICE,
  WRITE_CHAR,
} from './protocol.js';

/** An error whose message is meant for the user. */
export class PrinterError extends Error {}

/** The printer did not answer, or a write failed: worth another try with smaller writes. */
class LinkError extends Error {}

const STATUS_TEXT = {
  178: 'Kein Film im Drucker.',
  179: 'Die Filmklappe ist offen.',
  180: 'Der Akku des Druckers ist zu schwach.',
  181: 'Der Drucker ist beschäftigt. Bitte gleich nochmal versuchen.',
};
const statusError = (status) =>
  new PrinterError(STATUS_TEXT[status] ?? `Der Drucker meldet Fehler 0x${status.toString(16)}.`);

// START answers this while the printer is still setting up a fresh film pack.
const NOT_READY = 1;

// Write size and pause between writes. The printer's MTU of 185 leaves 182 bytes;
// larger writes are dropped silently. The later entries are for a bad link.
const LINKS = [
  { size: 182, pause: 15 },
  { size: 128, pause: 30 },
  { size: 20, pause: 15 },
];

const REPLY_TIMEOUT = 5000;
const CONNECT_TIMEOUT = 15000;
const SETTLE = 1000; // between the last image packet and the print command
const PRINT_TIME = 15000;

const realSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * One Instax Mini Link over Web Bluetooth.
 *
 * Fires "change" whenever `state` ("off", "connecting", "ready") or `status`
 * ({ film, battery, charging }) changes.
 */
export class Printer extends EventTarget {
  state = 'off';
  status = null;

  #bluetooth;
  #sleep;
  #device = null;
  #write = null;
  #reader = null;
  #waiting = null;
  #watch = null;
  #busy = false;
  #link = 0;

  constructor({ bluetooth = globalThis.navigator?.bluetooth, sleep = realSleep } = {}) {
    super();
    this.#bluetooth = bluetooth;
    this.#sleep = sleep;
  }

  get supported() {
    return Boolean(this.#bluetooth);
  }

  /** Connects, through the browser's device dialog if needed; call it from a click. */
  async connect() {
    if (this.state === 'ready') return;
    if (this.state === 'connecting') throw new PrinterError('Die Verbindung wird gerade aufgebaut.');
    this.#watch?.abort();
    if (!this.#device) {
      this.#use(
        await this.#bluetooth.requestDevice({
          filters: [{ namePrefix: 'INSTAX' }],
          optionalServices: [SERVICE],
        }),
      );
    }
    await this.#open();
  }

  /** Reconnects to a printer allowed earlier, without a dialog, where the browser can do that. */
  async restore() {
    if (this.state !== 'off' || this.#watch || !this.#bluetooth?.getDevices) return;
    const device = (await this.#bluetooth.getDevices()).find((d) => d.name?.startsWith('INSTAX'));
    if (!device?.watchAdvertisements) return;
    // Chrome only connects to a device it has seen since the page was opened.
    const watch = new AbortController();
    this.#watch = watch;
    try {
      const seen = new Promise((resolve) => {
        device.addEventListener('advertisementreceived', () => resolve(true), { once: true });
        watch.signal.addEventListener('abort', () => resolve(false));
        this.#sleep(30000).then(() => resolve(false));
      });
      await device.watchAdvertisements({ signal: watch.signal });
      if (!(await seen) || this.state !== 'off') return;
      this.#use(device);
      await this.#open();
    } finally {
      watch.abort();
      this.#watch = null;
    }
  }

  /** Reads film and battery again, unless the printer has something better to do. */
  async refresh() {
    if (this.state !== 'ready' || this.#busy) return;
    this.#busy = true;
    try {
      await this.#readStatus();
    } finally {
      this.#busy = false;
    }
  }

  /**
   * Sends the JPEG and prints it. `onProgress` gets 0..1 during the transfer and
   * null once the film is being exposed; from then on `signal` has no effect.
   * Returns false if the film counter does not confirm that a picture came out.
   */
  async print(jpeg, { onProgress = () => {}, signal } = {}) {
    while (this.#busy) await this.#sleep(50);
    this.#busy = true;
    try {
      const before = (await this.#readStatus()).film;
      if (before === 0) throw statusError(0xb2);
      await this.#transfer(jpeg, onProgress, signal);
      await this.#sleep(SETTLE);
      signal?.throwIfAborted();
      onProgress(null);

      // Past this point a lost reply does not mean a lost print. Only a clear "no"
      // may count as a failure, or the user prints the same picture twice.
      const reply = await this.#request(encode(OP.PRINT)).catch(() => null);
      if (reply?.status >= 0x80) throw statusError(reply.status);
      await this.#sleep(PRINT_TIME);
      for (let i = 0; i < 4 && this.state === 'ready'; i++) {
        const status = await this.#readStatus().catch(() => null);
        if (status && status.film < before) return true;
        await this.#sleep(3000);
      }
      return false;
    } finally {
      this.#busy = false;
    }
  }

  #set(state) {
    this.state = state;
    if (state !== 'ready') this.status = null;
    this.dispatchEvent(new Event('change'));
  }

  #use(device) {
    if (device === this.#device) return;
    this.#device = device;
    device.addEventListener('gattserverdisconnected', () => {
      if (device === this.#device) this.#closed();
    });
  }

  #closed() {
    this.#write = null;
    this.#waiting?.reject(new PrinterError('Die Verbindung zum Drucker ist abgerissen.'));
    if (this.state !== 'off') this.#set('off');
  }

  async #open() {
    const device = this.#device;
    this.#set('connecting');
    try {
      await Promise.race([
        this.#openGatt(device),
        this.#sleep(CONNECT_TIMEOUT).then(() => {
          throw new LinkError('connect timeout');
        }),
      ]);
      const { payload } = await this.#request(encode(OP.INFO, [INFO.IMAGE]));
      const { width, height } = parseImageSize(payload);
      if (width !== 600 || height !== 800)
        throw new PrinterError('Das ist kein Instax Mini Link. Andere Formate kann die App nicht.');
      await this.#readStatus();
      this.#set('ready');
    } catch (error) {
      // Forget the device, so that the next click offers the dialog again.
      this.#device = null;
      device.gatt.disconnect();
      this.#closed();
      if (error instanceof PrinterError) throw error;
      if (error.name === 'NotFoundError')
        throw new PrinterError('Bitte in der Liste den Eintrag mit „(IOS)“ wählen.');
      throw new PrinterError('Der Drucker antwortet nicht. Ist er eingeschaltet und die Instax-App zu?', {
        cause: error,
      });
    }
  }

  async #openGatt(device) {
    const server = await device.gatt.connect();
    const service = await server.getPrimaryService(SERVICE);
    const notify = await service.getCharacteristic(NOTIFY_CHAR);
    const write = await service.getCharacteristic(WRITE_CHAR);
    const reader = new PacketReader();
    this.#reader = reader;
    notify.addEventListener('characteristicvaluechanged', ({ target: { value } }) => {
      if (reader !== this.#reader) return;
      const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
      // The printer also sends packets nobody asked for; the opcode tells them apart.
      for (const packet of reader.push(bytes))
        if (packet.op === this.#waiting?.op) this.#waiting.resolve(packet);
    });
    await notify.startNotifications();
    this.#write = write;
  }

  async #readStatus() {
    const battery = await this.#request(encode(OP.INFO, [INFO.BATTERY]));
    const film = await this.#request(encode(OP.INFO, [INFO.FILM]));
    this.status = { battery: parseBattery(battery.payload), ...parseFilm(film.payload) };
    this.dispatchEvent(new Event('change'));
    return this.status;
  }

  /** Sends the image, over again with smaller writes if the link does not carry it. */
  async #transfer(jpeg, onProgress, signal) {
    for (;;) {
      try {
        await this.#send(jpeg, LINKS[this.#link], onProgress, signal);
        return;
      } catch (error) {
        // Without this the printer keeps waiting for the rest and refuses the next image.
        if (this.state === 'ready') await this.#request(encode(OP.CANCEL)).catch(() => {});
        if (!(error instanceof LinkError)) throw error;
        this.#link = (this.#link + 1) % LINKS.length;
        if (this.#link === 0)
          throw new PrinterError('Die Übertragung klappt nicht. Bitte näher an den Drucker gehen.', {
            cause: error,
          });
      }
    }
  }

  async #send(jpeg, link, onProgress, signal) {
    const step = async (packet) => {
      const { status } = await this.#request(packet, link);
      if (status !== 0 && status !== NOT_READY) throw statusError(status);
      return status;
    };
    onProgress(0);
    for (let tries = 1; (await step(encodeStart(jpeg.length))) === NOT_READY; tries++) {
      if (tries === 10) throw statusError(0xb5);
      await this.#sleep(2000);
      signal?.throwIfAborted();
    }
    const packets = encodeImage(jpeg);
    for (const [i, packet] of packets.entries()) {
      signal?.throwIfAborted();
      await step(packet);
      onProgress((i + 1) / packets.length);
    }
    await step(encode(OP.END));
  }

  /** Sends one packet and waits for the reply with the same opcode. */
  async #request(packet, { size, pause } = LINKS[0]) {
    if (!this.#write) throw new PrinterError('Der Drucker ist nicht verbunden.');
    const waiting = { op: (packet[4] << 8) | packet[5] };
    const reply = new Promise((resolve, reject) => Object.assign(waiting, { resolve, reject }));
    reply.catch(() => {}); // it may be rejected while the writes below are still running
    this.#waiting = waiting;
    let timer;
    try {
      for (let i = 0; i < packet.length; i += size) {
        if (i > 0) await this.#sleep(pause);
        if (!this.#write) break;
        await this.#write.writeValueWithoutResponse(packet.slice(i, i + size)).catch((error) => {
          if (this.#write) throw new LinkError('write failed', { cause: error });
        });
      }
      timer = setTimeout(() => waiting.reject(new LinkError('no reply')), REPLY_TIMEOUT);
      return await reply;
    } finally {
      clearTimeout(timer);
      if (this.#waiting === waiting) this.#waiting = null;
    }
  }
}
