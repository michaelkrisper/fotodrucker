import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Printer, PrinterError } from '../js/printer.js';
import { fakeBluetooth } from './fake-printer.js';

const CANCEL = 0x1003;
const jpeg = Uint8Array.from({ length: 5000 }, (_, i) => (i * 7) & 255);

// Shortens every wait, but long ones (connect timeout, print time) must not win a
// race against replies.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms > 10000 ? 200 : 0));

async function connected(options) {
  const bluetooth = fakeBluetooth(options);
  const printer = new Printer({ bluetooth, sleep });
  await printer.connect();
  return { printer, fake: bluetooth.printer, device: bluetooth.device };
}

test('connects and reads film and battery', async () => {
  const { printer } = await connected({ film: 3, battery: 55 });
  assert.equal(printer.state, 'ready');
  assert.deepEqual(printer.status, { film: 3, battery: 55, charging: false });
});

test('prints exactly the bytes it was given', async () => {
  const { printer, fake } = await connected();
  const progress = [];
  assert.equal(await printer.print(jpeg, { onProgress: (p) => progress.push(p) }), true);
  assert.equal(fake.printed.length, 1);
  assert.deepEqual(fake.printed[0], jpeg);
  assert.deepEqual(progress.slice(0, 2), [0, 1 / 6]);
  assert.deepEqual(progress.slice(-2), [1, null]);
  assert.equal(printer.status.film, 7);
});

test('refuses other film formats', async () => {
  await assert.rejects(connected({ width: 800 }), /kein Instax Mini Link/);
});

test('does not send anything without film', async () => {
  const { printer, fake } = await connected({ film: 0 });
  await assert.rejects(printer.print(jpeg), /Kein Film/);
  assert.equal(fake.images.length, 0);
});

test('waits while the printer sets up a new film pack', async () => {
  const { printer, fake } = await connected({ notReady: 3 });
  assert.equal(await printer.print(jpeg), true);
  assert.equal(fake.printed.length, 1);
});

test('names the reason when the printer refuses to print', async () => {
  const { printer } = await connected({ printStatus: 0xb3 });
  await assert.rejects(printer.print(jpeg), (error) => {
    assert.ok(error instanceof PrinterError);
    assert.match(error.message, /Filmklappe/);
    return true;
  });
});

test('a lost reply to the print command is not a failure', async () => {
  const { printer, fake } = await connected({ silentPrint: true });
  assert.equal(await printer.print(jpeg), true);
  assert.equal(fake.printed.length, 1);
});

test('reports a print the film counter does not confirm', async () => {
  const { printer } = await connected({ jam: true });
  assert.equal(await printer.print(jpeg), false);
});

test('falls back to smaller writes when large ones get lost', async () => {
  const { printer, fake } = await connected({ maxWrite: 130 });
  assert.equal(await printer.print(jpeg), true);
  assert.deepEqual(fake.printed, [jpeg]);
  assert.ok(fake.ops.includes(CANCEL));
});

test('cancelling tells the printer and prints nothing', async () => {
  const { printer, fake } = await connected();
  const abort = new AbortController();
  const onProgress = (p) => p > 0.4 && abort.abort();
  await assert.rejects(printer.print(jpeg, { onProgress, signal: abort.signal }), { name: 'AbortError' });
  assert.equal(fake.ops.at(-1), CANCEL);
  assert.equal(fake.printed.length, 0);
  assert.equal(await printer.print(jpeg), true);
});

test('a lost connection ends the transfer, the next click needs no dialog', async () => {
  const { printer, fake, device } = await connected();
  const onProgress = (p) => p > 0.4 && device.gatt.disconnect();
  await assert.rejects(printer.print(jpeg, { onProgress }), /abgerissen|nicht verbunden/);
  assert.equal(printer.state, 'off');
  assert.equal(printer.status, null);
  await printer.connect();
  assert.equal(await printer.print(jpeg), true);
  assert.equal(fake.dialogs, 1);
});

test('reconnects to a known printer without a dialog once it is seen', async () => {
  const bluetooth = fakeBluetooth();
  const { device } = bluetooth;
  bluetooth.getDevices = async () => [device];
  device.watchAdvertisements = async () => {
    setTimeout(() => device.dispatchEvent(new Event('advertisementreceived')), 5);
  };
  const printer = new Printer({ bluetooth, sleep });
  await printer.restore();
  assert.equal(printer.state, 'ready');
  assert.equal(bluetooth.printer.dialogs, 0);
});
