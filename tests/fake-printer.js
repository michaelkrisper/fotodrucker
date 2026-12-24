/**
 * A Mini Link as seen through Web Bluetooth, for tests in Node and in Chrome.
 * It is self-contained (tests/browser-check.mjs injects its source into the
 * page) and checks packets on its own instead of using js/protocol.js.
 *
 * Options: film, battery, width, height, maxWrite (longer writes get lost, like
 * on the real link), notReady (START refused that often), silentPrint (print
 * reply gets lost), printStatus, jam (film counter stays), log.
 */
export function fakeBluetooth(options = {}) {
  const printer = {
    film: 8,
    battery: 80,
    width: 600,
    height: 800,
    maxWrite: 182,
    notReady: 0,
    printStatus: 0,
    dialogs: 0,
    images: [], // every completely received JPEG
    printed: [], // the printed ones
    ops: [],
    ...options,
  };
  let inbox = [];
  let image = null; // { size, chunks }
  let held = null;
  const notify = new EventTarget();
  const device = new EventTarget();

  const reply = (op, status, payload = []) => {
    const body = [0x61, 0x42, 0, 8 + payload.length, op >> 8, op & 255, status, ...payload];
    const bytes = new Uint8Array([...body, 255 - (body.reduce((a, b) => a + b, 0) & 255)]);
    setTimeout(() => {
      // In two parts, as a small MTU would do it.
      for (const part of [bytes.slice(0, 5), bytes.slice(5)]) {
        notify.value = new DataView(part.buffer);
        notify.dispatchEvent(new Event('characteristicvaluechanged'));
      }
    });
  };

  const u32 = (payload, i) => new DataView(new Uint8Array(payload).buffer).getUint32(i);
  const info = () => {
    const { width: w, height: h } = printer;
    return [
      [0, w >> 8, w & 255, h >> 8, h & 255, 2, 0x7b, 0, 1, 0x9a, 0x28, 0, 0, 0, 0],
      [1, 2, printer.battery, 0, 16],
      [2, 0x20 | printer.film, 0, 0, 12, 0, 0, 0, 0],
    ];
  };
  const handlers = {
    2: (op, payload) => reply(op, 0, info()[payload[0]]),
    4096: (op, payload) => {
      if (image) return reply(op, 0xb5);
      if (printer.notReady-- > 0) return reply(op, 1);
      image = { size: u32(payload, 4), chunks: [] };
      reply(op, 0, [0, 0, 3, 0x84]);
    },
    4097: (op, payload) => {
      if (!image || payload.length !== 904 || u32(payload, 0) !== image.chunks.length) return reply(op, 0xff);
      image.chunks.push(payload.slice(4));
      reply(op, 0);
    },
    4098: (op) => {
      held = new Uint8Array(image.chunks.flat()).slice(0, image.size);
      printer.images.push(held);
      image = null;
      reply(op, 0);
    },
    4099: (op) => {
      image = null;
      reply(op, 0);
    },
    4224: (op) => {
      if (printer.printStatus) return reply(op, printer.printStatus);
      if (!printer.jam) {
        printer.printed.push(held);
        printer.film--;
      }
      if (!printer.silentPrint) reply(op, 0);
    },
  };
  const handle = (packet) => {
    const op = (packet[4] << 8) | packet[5];
    printer.ops.push(op);
    handlers[op](op, packet.slice(6, -1));
  };

  const write = {
    async writeValueWithoutResponse(data) {
      if (!device.gatt.connected) throw new DOMException('GATT Server is disconnected', 'NetworkError');
      if (data.length > printer.maxWrite) return;
      inbox.push(...data);
      // A lost write leaves a broken packet behind; the next header starts anew.
      for (let at = 1; at < inbox.length - 3; at++)
        if (inbox[at] === 0x41 && inbox[at + 1] === 0x62 && inbox.length - at === data.length) {
          inbox = inbox.slice(at);
          break;
        }
      const length = (inbox[2] << 8) | inbox[3];
      if (inbox[0] !== 0x41 || inbox[1] !== 0x62) inbox = [];
      if (inbox.length < 7 || inbox.length < length) return;
      const packet = inbox.splice(0, length);
      if ((packet.reduce((a, b) => a + b, 0) & 255) === 255) handle(packet);
    },
  };
  notify.startNotifications = async () => notify;

  const service = '70954782-2d83-473d-9e5f-81e1d02d5273';
  const characteristics = {
    '70954783-2d83-473d-9e5f-81e1d02d5273': write,
    '70954784-2d83-473d-9e5f-81e1d02d5273': notify,
  };
  device.name = 'INSTAX-12345678(IOS)';
  device.gatt = {
    connected: false,
    async connect() {
      device.gatt.connected = true;
      return {
        async getPrimaryService(uuid) {
          if (uuid !== service) throw new DOMException('No such service', 'NotFoundError');
          return { getCharacteristic: async (id) => characteristics[id] };
        },
      };
    },
    disconnect() {
      if (!device.gatt.connected) return;
      device.gatt.connected = false;
      image = null;
      inbox = [];
      device.dispatchEvent(new Event('gattserverdisconnected'));
    },
  };
  return {
    printer,
    device,
    async requestDevice({ filters }) {
      printer.dialogs++;
      if (!device.name.startsWith(filters[0].namePrefix))
        throw new DOMException('Cancelled', 'NotFoundError');
      return device;
    },
  };
}
