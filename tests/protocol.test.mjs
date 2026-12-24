import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  encode,
  encodeImage,
  encodeStart,
  OP,
  PacketReader,
  parseBattery,
  parseFilm,
  parseImageSize,
} from '../js/protocol.js';

const hex = (text) => Uint8Array.from(text.split(' '), (byte) => Number.parseInt(byte, 16));

// Replies of real printers, from the packet captures in INSTAX_PROTOCOL.md of
// https://github.com/dgwilson/ESP32-Instax-Bridge.
const BATTERY = hex('61 42 00 0D 00 02 00 01 02 41 00 10 F9');
const START = hex('61 42 00 0C 10 00 00 00 00 03 84 B9');
const SIZE = hex('61 42 00 13 00 02 00 00 04 EC 03 48 02 7B 00 05 28 00 62');

test('packets carry length and checksum', () => {
  assert.deepEqual(encode(OP.INFO, [1]), hex('41 62 00 08 00 02 01 51'));
  assert.deepEqual(encode(OP.PRINT), hex('41 62 00 07 10 80 C5'));
  assert.deepEqual(encodeStart(0xb26e).slice(6, -1), hex('02 00 00 00 00 00 B2 6E'));
});

test('an image is cut into numbered chunks, the last one padded with zeros', () => {
  const packets = encodeImage(new Uint8Array(2100).fill(7));
  assert.equal(packets.length, 3);
  for (const [i, packet] of packets.entries()) {
    assert.equal(packet.length, 911);
    assert.equal(packet.reduce((a, b) => a + b) % 256, 255);
    assert.deepEqual([...packet.slice(6, 10)], [0, 0, 0, i]);
  }
  assert.equal(packets[2][10 + 299], 7);
  assert.equal(packets[2][10 + 300], 0);
});

test('an image of exactly full chunks gets no empty one', () => {
  assert.equal(encodeImage(new Uint8Array(1800)).length, 2);
});

test('reads replies of real printers', () => {
  const [battery, start, size] = new PacketReader().push([...BATTERY, ...START, ...SIZE]);
  assert.equal(battery.op, OP.INFO);
  assert.equal(parseBattery(battery.payload), 65);
  assert.equal(start.op, OP.START);
  assert.equal(start.status, 0);
  assert.deepEqual(parseImageSize(size.payload), { width: 1260, height: 840 });
});

test('film counter and charging flag share a byte', () => {
  assert.deepEqual(parseFilm([2, 0x28]), { film: 8, charging: false });
  assert.deepEqual(parseFilm([2, 0xaa]), { film: 10, charging: true });
});

test('puts split packets together and skips garbage', () => {
  const reader = new PacketReader();
  assert.deepEqual(reader.push([0, 0x61, ...BATTERY.slice(0, 3)]), []);
  assert.equal(reader.push(BATTERY.slice(3)).length, 1);
  const broken = Uint8Array.from(BATTERY);
  broken[9] ^= 1;
  assert.equal(reader.push([...broken, ...START]).length, 1);
});
