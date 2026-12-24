// Packet format of the Instax Link printers, as documented by
// https://github.com/javl/InstaxBLE and https://github.com/dgwilson/ESP32-Instax-Bridge.
//
//   41 62 | length (2) | opcode (2) | payload | checksum     app -> printer
//   61 42 | length (2) | opcode (2) | status | payload | checksum     printer -> app
//
// The length covers the whole packet, numbers are big-endian, and all bytes of
// a valid packet add up to 255 (mod 256).

export const SERVICE = '70954782-2d83-473d-9e5f-81e1d02d5273';
export const WRITE_CHAR = '70954783-2d83-473d-9e5f-81e1d02d5273';
export const NOTIFY_CHAR = '70954784-2d83-473d-9e5f-81e1d02d5273';

export const OP = {
  INFO: 0x0002,
  START: 0x1000,
  DATA: 0x1001,
  END: 0x1002,
  CANCEL: 0x1003,
  PRINT: 0x1080,
};

// First payload byte of an INFO request.
export const INFO = { IMAGE: 0, BATTERY: 1, FILM: 2 };

// Image bytes per DATA packet; fixed by the firmware of the Mini Link.
export const CHUNK = 900;

const sum = (bytes) => bytes.reduce((a, b) => a + b, 0) & 0xff;

export function encode(op, payload = []) {
  const length = payload.length + 7;
  const packet = new Uint8Array(length);
  packet.set([0x41, 0x62, length >> 8, length & 0xff, op >> 8, op & 0xff]);
  packet.set(payload, 6);
  packet[length - 1] = 0xff - sum(packet);
  return packet;
}

export function encodeStart(size) {
  const payload = new Uint8Array(8);
  payload[0] = 2;
  new DataView(payload.buffer).setUint32(4, size);
  return encode(OP.START, payload);
}

/** One DATA packet per chunk: chunk number, then image bytes, the last one padded with zeros. */
export function encodeImage(jpeg) {
  const packets = [];
  for (let i = 0; i * CHUNK < jpeg.length; i++) {
    const payload = new Uint8Array(4 + CHUNK);
    new DataView(payload.buffer).setUint32(0, i);
    payload.set(jpeg.subarray(i * CHUNK, (i + 1) * CHUNK), 4);
    packets.push(encode(OP.DATA, payload));
  }
  return packets;
}

/** Turns notifications back into packets, however the link has split or joined them. */
export class PacketReader {
  #buffer = [];

  push(bytes) {
    this.#buffer.push(...bytes);
    const buffer = this.#buffer;
    const packets = [];
    while (buffer.length >= 4) {
      const length = (buffer[2] << 8) | buffer[3];
      if (buffer[0] !== 0x61 || buffer[1] !== 0x42 || length < 8 || length > 1024) {
        buffer.shift();
        continue;
      }
      if (buffer.length < length) break;
      if (sum(buffer.slice(0, length)) !== 0xff) {
        buffer.shift();
        continue;
      }
      const packet = buffer.splice(0, length);
      packets.push({
        op: (packet[4] << 8) | packet[5],
        status: packet[6],
        payload: packet.slice(7, -1),
      });
    }
    return packets;
  }
}

// The payload of an INFO reply repeats the requested type in its first byte.
export const parseImageSize = ([, w1, w0, h1, h0]) => ({ width: (w1 << 8) | w0, height: (h1 << 8) | h0 });
export const parseBattery = ([, , percent]) => percent;
export const parseFilm = ([, flags]) => ({ film: flags & 0x0f, charging: (flags & 0x80) !== 0 });
