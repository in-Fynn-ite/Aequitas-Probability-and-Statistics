// The coin and the die: geometry, engraved textures and materials.
import { THREE, RoundedBoxGeometry } from './vendor/three-cannon.js';

export const COIN = { radius: 1, thickness: 0.15 };
export const DIE = { half: 0.7, round: 0.15 };
// Which way each result points on the untouched model. Opposite die faces add to 7.
export const FACE = {
  H: [0, 1, 0], T: [0, -1, 0],
  1: [0, 1, 0], 6: [0, -1, 0], 2: [0, 0, 1], 5: [0, 0, -1], 3: [1, 0, 0], 4: [-1, 0, 0],
};

function canvas(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return [c, c.getContext('2d', { willReadFrequently: true })];
}

function texture(c, colour) {
  const t = new THREE.CanvasTexture(c);
  if (colour) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// Turns a greyscale height picture into a normal map, so light catches the engraving.
export function normalMap(source, strength) {
  const s = source.width, h = source.getContext('2d').getImageData(0, 0, s, s).data;
  const [c, g] = canvas(s), out = g.createImageData(s, s);
  const at = (x, y) => h[(((y + s) % s) * s + ((x + s) % s)) * 4] / 255;
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const dx = (at(x - 1, y) - at(x + 1, y)) * strength, dy = (at(x, y + 1) - at(x, y - 1)) * strength;
    const l = Math.hypot(dx, dy, 1), i = (y * s + x) * 4;
    out.data[i] = (dx / l * .5 + .5) * 255;
    out.data[i + 1] = (dy / l * .5 + .5) * 255;
    out.data[i + 2] = (1 / l * .5 + .5) * 255;
    out.data[i + 3] = 255;
  }
  g.putImageData(out, 0, 0);
  return texture(c);
}

// Picture changes, pixel by pixel. Canvas filters would be shorter, but Safari ignores them.
// brightness 1.02, contrast 1.2, saturation 1.45
function richer(g, s) {
  const picture = g.getImageData(0, 0, s, s), d = picture.data;        // the array rounds and limits to 0-255
  for (let i = 0; i < d.length; i += 4) {
    for (let k = 0; k < 3; k++) d[i + k] = (d[i + k] * 1.02 - 127.5) * 1.2 + 127.5;
    const [r, gr, b] = [d[i], d[i + 1], d[i + 2]], grey = .213 * r + .715 * gr + .072 * b;
    d[i] = grey + (r - grey) * 1.45; d[i + 1] = grey + (gr - grey) * 1.45; d[i + 2] = grey + (b - grey) * 1.45;
  }
  g.putImageData(picture, 0, 0);
}
// Grey, with a Gaussian blur of `radius` pixels, then contrast
function softGrey(g, s, radius, contrast = 1) {
  const picture = g.getImageData(0, 0, s, s), d = picture.data, reach = Math.ceil(radius * 3);
  const weights = Array.from({ length: reach * 2 + 1 }, (_, i) => Math.exp(-((i - reach) ** 2) / (2 * radius * radius)));
  const sum = weights.reduce((a, b) => a + b);
  let from = new Float32Array(s * s), to = new Float32Array(s * s);
  for (let i = 0; i < from.length; i++) from[i] = .2126 * d[i * 4] + .7152 * d[i * 4 + 1] + .0722 * d[i * 4 + 2];
  for (const [along, across] of [[1, s], [s, 1]]) {                    // rows, then columns
    for (let line = 0; line < s; line++) for (let n = 0; n < s; n++) {
      let v = 0;
      for (let k = -reach; k <= reach; k++) v += weights[k + reach] * from[line * across + Math.min(s - 1, Math.max(0, n + k)) * along];
      to[line * across + n * along] = v / sum;
    }
    [from, to] = [to, from];
  }
  for (let i = 0; i < from.length; i++) d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = (from[i] - 127.5) * contrast + 127.5;
  g.putImageData(picture, 0, 0);
}

const HOLE = .478;                                                     // size of the hollow centre

function loadImage(src) {
  return new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = src; });
}

// One side of the coin, from the photo. Light parts of the photo are raised parts of the
// metal, so the photo also gives the relief that catches the light.
async function coinFace(side) {
  const S = 1400, photo = await loadImage(`img/${side === 'H' ? 'heads' : 'tails'}.jpg`);
  const [col, p] = canvas(S);
  p.drawImage(photo, 0, 0, S, S);
  richer(p, S);
  const [hgt, g] = canvas(S);
  g.drawImage(photo, 0, 0, S, S);
  softGrey(g, S, 2, 1.3);
  return { map: texture(col, true), normalMap: normalMap(hgt, 3.2) };
}

// The plate that fills the hollow centre: a large letter with the word below it.
function plateFace(side) {
  const S = 768, [hgt, g] = canvas(S), [col, p] = canvas(S);
  const letters = (k, big, small) => {
    k.textAlign = 'center'; k.textBaseline = 'alphabetic';
    k.fillStyle = big; k.font = '900 470px Archivo, sans-serif'; k.fillText(side, S / 2, 500);
    k.fillStyle = small; k.font = '800 104px Archivo, sans-serif'; k.fillText(side === 'H' ? 'HEAD' : 'TAIL', S / 2, 628);
  };
  g.fillStyle = '#444'; g.fillRect(0, 0, S, S); letters(g, '#fff', '#fff'); softGrey(g, S, 3);
  p.fillStyle = '#4a3a29'; p.fillRect(0, 0, S, S); letters(p, '#ffd98c', '#ffd98c');
  return { map: texture(col, true), normalMap: normalMap(hgt, 6) };
}

export async function makeCoin() {
  const coin = new THREE.Group(), { radius: R, thickness: T } = COIN, h = T / 2, plate = h - .035;
  const add = (geometry, material) => coin.add(new THREE.Mesh(geometry, material));
  const bronze = new THREE.MeshStandardMaterial({ color: '#7d5637', metalness: .9, roughness: .42, side: THREE.DoubleSide });
  const line = pts => pts.map(([x, y]) => new THREE.Vector2(x * R, y));
  add(new THREE.LatheGeometry(line([[.972, -h], [.99, -h + .004], [1, -h + .022], [1, h - .022], [.99, h - .004], [.972, h]]), 128), bronze);
  add(new THREE.LatheGeometry(line([[HOLE + .006, -h], [HOLE, -h + .008], [HOLE, h - .008], [HOLE + .006, h]]), 96), bronze);
  for (const side of ['H', 'T']) {
    const s = side === 'H' ? 1 : -1;
    const place = (g, y) => g.rotateX(-s * Math.PI / 2).rotateY(s > 0 ? 0 : Math.PI).translate(0, s * y, 0);
    add(place(new THREE.RingGeometry(HOLE + .004, .975 * R, 96, 1), h), new THREE.MeshStandardMaterial({ ...await coinFace(side), metalness: .72, roughness: .42 }));
    add(place(new THREE.CircleGeometry(HOLE, 64), plate), new THREE.MeshStandardMaterial({ ...plateFace(side), metalness: .75, roughness: .4 }));
  }
  coin.traverse(o => { o.castShadow = o.receiveShadow = true; });
  return coin;
}

export function makeDie() {
  const spots = { 1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]], 4: [[-1, -1], [1, 1], [-1, 1], [1, -1]],
    5: [[-1, -1], [1, 1], [-1, 1], [1, -1], [0, 0]], 6: [[-1, -1], [-1, 0], [-1, 1], [1, -1], [1, 0], [1, 1]] };
  const materials = [3, 4, 1, 6, 2, 5].map(n => {                     // +x -x +y -y +z -z
    const S = 512, [col, p] = canvas(S), [hgt, g] = canvas(S);
    p.fillStyle = '#8c0a14'; p.fillRect(0, 0, S, S);
    g.fillStyle = '#fff'; g.fillRect(0, 0, S, S);
    for (const [x, y] of spots[n]) {
      const cx = S / 2 + x * 122, cy = S / 2 + y * 122, r = n === 1 ? 62 : 46;
      p.fillStyle = '#fff6e6'; p.beginPath(); p.arc(cx, cy, r, 0, 7); p.fill();
      const bowl = g.createRadialGradient(cx, cy, 0, cx, cy, r + 5);
      bowl.addColorStop(0, '#000'); bowl.addColorStop(.6, '#444'); bowl.addColorStop(1, '#fff');
      g.fillStyle = bowl; g.beginPath(); g.arc(cx, cy, r + 5, 0, 7); g.fill();
    }
    return new THREE.MeshPhysicalMaterial({ map: texture(col, true), normalMap: normalMap(hgt, 9), roughness: .32, clearcoat: .5, clearcoatRoughness: .2 });
  });
  const s = DIE.half * 2;
  const mesh = new THREE.Mesh(new RoundedBoxGeometry(s, s, s, 6, DIE.round), materials), die = new THREE.Group();
  mesh.castShadow = mesh.receiveShadow = true;
  return die.add(mesh);
}
