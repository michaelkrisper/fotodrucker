// Where the photo sits on the film. A crop is
//   { turns, landscape, scale, x, y }
// turns: quarter turns of the photo, landscape: how the film is held, scale: film
// pixels per photo pixel, x/y: offset of the photo's centre from the film's.
// All functions are pure and return new crops.

const MAX_ZOOM = 8;

export const filmSize = ({ landscape }) =>
  landscape ? { width: 800, height: 600 } : { width: 600, height: 800 };

const turned = (photo, turns) =>
  turns % 2 ? { width: photo.height, height: photo.width } : { width: photo.width, height: photo.height };

function scales(photo, crop) {
  const film = filmSize(crop);
  const { width, height } = turned(photo, crop.turns);
  const ratios = [film.width / width, film.height / height];
  return { whole: Math.min(...ratios), fill: Math.max(...ratios) };
}

/** Keeps the photo over the film: no gap where it is large enough, centred where it is not. */
function clamp(photo, crop) {
  const film = filmSize(crop);
  const { width, height } = turned(photo, crop.turns);
  const { whole, fill } = scales(photo, crop);
  const scale = Math.min(Math.max(crop.scale, whole), fill * MAX_ZOOM);
  const limit = (offset, size, room) => {
    const slack = Math.max(0, (size * scale - room) / 2);
    return Math.min(Math.max(offset, -slack), slack);
  };
  return { ...crop, scale, x: limit(crop.x, width, film.width), y: limit(crop.y, height, film.height) };
}

/** Fills the film with the photo. */
export const fill = (photo, crop) => ({ ...crop, scale: scales(photo, crop).fill, x: 0, y: 0 });

/** Shows the whole photo, with white borders where it does not match the film. */
export const whole = (photo, crop) => ({ ...crop, scale: scales(photo, crop).whole, x: 0, y: 0 });

export const isWhole = (photo, crop) => crop.scale < scales(photo, crop).fill * 0.999;

/** Turns the photo by `turns` quarters and holds the film the way that suits it. */
export function turn(photo, turns) {
  const { width, height } = turned(photo, turns);
  return fill(photo, { turns: turns % 4, landscape: width > height });
}

export const flipFilm = (photo, crop) => fill(photo, { ...crop, landscape: !crop.landscape });

export const move = (photo, crop, dx, dy) => clamp(photo, { ...crop, x: crop.x + dx, y: crop.y + dy });

/** Zooms so that the photo point under (px, py), measured from the film's centre, stays there. */
export function zoom(photo, crop, factor, px = 0, py = 0) {
  const { scale } = clamp(photo, { ...crop, scale: crop.scale * factor });
  const f = scale / crop.scale;
  return clamp(photo, { ...crop, scale, x: px + (crop.x - px) * f, y: py + (crop.y - py) * f });
}
