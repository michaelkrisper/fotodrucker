import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fill, filmSize, flipFilm, isWhole, move, turn, whole, zoom } from '../js/crop.js';
import { bestQuality } from '../js/image.js';

const wide = { width: 4000, height: 3000 };
const tall = { width: 3000, height: 6000 };

/** Edges of the photo on the film, measured from the film's corners. */
function gaps(photo, crop) {
  const film = filmSize(crop);
  const [w, h] = crop.turns % 2 ? [photo.height, photo.width] : [photo.width, photo.height];
  return {
    left: film.width / 2 + crop.x - (w * crop.scale) / 2,
    right: film.width / 2 - crop.x - (w * crop.scale) / 2,
    top: film.height / 2 + crop.y - (h * crop.scale) / 2,
    bottom: film.height / 2 - crop.y - (h * crop.scale) / 2,
  };
}

test('holds the film the way the photo is', () => {
  assert.equal(turn(wide, 0).landscape, true);
  assert.equal(turn(tall, 0).landscape, false);
  assert.equal(turn(tall, 1).landscape, true);
  assert.equal(turn(tall, 4).turns, 0);
});

test('fills the film without a gap in every position', () => {
  for (const photo of [wide, tall])
    for (let turns = 0; turns < 4; turns++)
      for (const start of [turn(photo, turns), flipFilm(photo, turn(photo, turns))])
        for (const [dx, dy] of [
          [0, 0],
          [9999, 9999],
          [-9999, -9999],
        ])
          for (const gap of Object.values(gaps(photo, move(photo, start, dx, dy)))) assert.ok(gap < 1e-6);
});

test('the whole photo fits on the film, centred', () => {
  const crop = move(tall, whole(tall, turn(tall, 0)), 500, 500);
  assert.equal(isWhole(tall, crop), true);
  assert.equal(isWhole(tall, fill(tall, crop)), false);
  const { left, right, top, bottom } = gaps(tall, crop);
  assert.equal(left, right);
  assert.ok(left > 0 && Math.abs(top) < 1e-6 && Math.abs(bottom) < 1e-6);
});

test('zooming keeps the point under the fingers and has limits', () => {
  const start = turn(wide, 0);
  const next = zoom(wide, start, 2, 100, 50);
  const under = (crop) => [(100 - crop.x) / crop.scale, (50 - crop.y) / crop.scale];
  assert.deepEqual(under(next).map(Math.round), under(start).map(Math.round));
  assert.ok(Math.abs(zoom(wide, start, 1e6).scale / start.scale - 8) < 1e-9);
  assert.equal(zoom(tall, turn(tall, 0), 1e-6).scale, whole(tall, turn(tall, 0)).scale);
});

test('picks the best quality within the size limit', async () => {
  const encode = async (quality) => ({ size: Math.round(200_000 * quality), quality });
  assert.equal((await bestQuality(encode, 190_000)).quality, 0.92);
  const { size } = await bestQuality(encode, 100_000);
  assert.ok(size <= 100_000 && size > 95_000);
});
