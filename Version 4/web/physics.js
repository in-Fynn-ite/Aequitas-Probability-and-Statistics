// How things fall. Nothing here decides a result: Python has already drawn it. fall() works out
// a natural-looking path, and turnFor() turns the model so that the drawn side ends on top.
import { THREE, CANNON } from './vendor/three-cannon.js';
import { COIN, DIE, FACE } from './models.js';

export const V = (x, y, z) => new THREE.Vector3(x, y, z), UP = V(0, 1, 0);
export const rand = (a, b) => a + Math.random() * (b - a);
export const DT = 1 / 240;                                             // seconds per recorded frame

// One fall, recorded frame by frame. `rain` = { height, gravity } starts it high up, already falling.
// Always returns a usable fall: if none of the tries lies flat, the last one is eased flat.
export function fall(object, rain) {
  let path;
  for (let attempt = 0; attempt < 8; attempt++) {
    path = simulate(object, rain);
    const strays = !rain && Math.hypot(path.last.p.x, path.last.p.z) > 5;     // a single throw should stay in view
    if (path.flat && !strays) break;
  }
  return layFlat(object, path);
}

function simulate(object, rain) {
  const isCoin = object === 'coin', gravity = rain ? rain.gravity : 21;
  const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -gravity, 0) });
  world.solver.iterations = 25;
  world.defaultContactMaterial.friction = isCoin ? .25 : .35;
  world.defaultContactMaterial.restitution = isCoin ? .42 : .38;
  world.defaultContactMaterial.contactEquationStiffness = 1e8;
  const floor = new CANNON.Body({ mass: 0, shape: new CANNON.Plane() });
  floor.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
  world.addBody(floor);
  const body = new CANNON.Body({
    mass: 1, linearDamping: .02, angularDamping: isCoin ? .12 : .08,
    shape: isCoin ? new CANNON.Cylinder(COIN.radius, COIN.radius, COIN.thickness, 32) : new CANNON.Box(new CANNON.Vec3(DIE.half, DIE.half, DIE.half)),
  });
  const a = rand(0, 6.28), w = rain ? rand(5, 15) : rand(17, 24);
  if (isCoin) body.quaternion.setFromEuler(rand(-.2, .2), rand(0, 6.28), rand(-.2, .2));
  else body.quaternion.setFromEuler(rand(0, 6.28), rand(0, 6.28), rand(0, 6.28));
  if (isCoin || rain) body.angularVelocity.set(Math.cos(a) * w, rand(-3, 3), Math.sin(a) * w);
  else body.angularVelocity.set(rand(-13, 13), rand(-9, 9), rand(-13, 13));
  if (rain) {
    body.position.set(0, rain.height * rand(.95, 1.15), 0);
    body.velocity.set(rand(-1, 1), rand(-6, 0), rand(-1, 1));
  } else {
    body.position.set(0, 1.2, 0);
    body.velocity.set(rand(-.8, .8), isCoin ? rand(12.5, 14) : rand(10.5, 12), rand(-.6, .6));
  }
  world.addBody(body);
  const frames = [], impacts = [], calm = Math.sqrt(gravity / 21);
  let still = 0, touching = false;
  for (let step = 0; step < 7 / DT && still <= 12; step++) {
    const vy = body.velocity.y;
    world.step(DT);
    const now = world.contacts.length > 0;
    if (now && !touching && vy < -.5) impacts.push({ t: step * DT, speed: -vy, x: body.position.x, z: body.position.z });
    touching = now;
    const { position: p, quaternion: q } = body;
    frames.push({ p: V(p.x, p.y, p.z), q: new THREE.Quaternion(q.x, q.y, q.z, q.w) });
    still = body.velocity.length() < .12 * calm && body.angularVelocity.length() < .25 * calm ? still + 1 : 0;
  }
  if (!impacts.length) impacts.push({ t: frames.length * DT * .5, speed: 5, x: 0, z: 0 });
  const last = frames[frames.length - 1], up = UP.clone().applyQuaternion(last.q.clone().invert());
  const axis = isCoin ? 'y' : ['x', 'y', 'z'].reduce((m, n) => Math.abs(up[m]) > Math.abs(up[n]) ? m : n);
  return { frames, impacts, last, up, axis, flat: Math.abs(up[axis]) > .985 };
}

function layFlat(object, { frames, impacts, last, up, axis, flat }) {
  const top = V(0, 0, 0); top[axis] = Math.sign(up[axis]) || 1;
  const settled = new THREE.Quaternion().setFromUnitVectors(top.clone().applyQuaternion(last.q), UP).multiply(last.q);
  const from = last.p.clone(), q0 = last.q.clone(), rest = object === 'coin' ? COIN.thickness / 2 : DIE.half, steps = flat ? 36 : 110;
  for (let i = 1; i <= steps; i++) {
    const k = i / steps, e = k * k * (3 - 2 * k);
    frames.push({ p: V(from.x, from.y + (rest - from.y) * e, from.z), q: q0.clone().slerp(settled, e) });
  }
  for (const f of frames) f.p.y = Math.max(f.p.y, underside(object, f.q));      // never dip into the floor
  return { frames, impacts, top };
}

// How far the lowest point of a turned coin or die is below its middle. The engine only notices the floor
// after a fast edge has already gone a little way in, so each frame is lifted until it just touches.
export function underside(object, q) {
  const steep = axis => Math.abs(axis.applyQuaternion(q).y);
  if (object === 'coin') { const u = Math.min(1, steep(V(0, 1, 0))); return COIN.radius * Math.sqrt(1 - u * u) + COIN.thickness / 2 * u; }
  return (DIE.half - DIE.round) * (steep(V(1, 0, 0)) + steep(V(0, 1, 0)) + steep(V(0, 0, 1))) + DIE.round;
}

// The turn, inside the model's own symmetry, that puts `result` on the side that ended on top.
export function turnFor(result, top) {
  const want = V(...FACE[result]);
  return want.dot(top) < -.99
    ? new THREE.Quaternion().setFromAxisAngle(Math.abs(top.x) > .9 ? UP : V(1, 0, 0), Math.PI)
    : new THREE.Quaternion().setFromUnitVectors(want, top);
}
// Which side is really facing up
export function topOf(object, q) {
  const height = side => V(...FACE[side]).applyQuaternion(q).y;
  return (object === 'coin' ? ['H', 'T'] : ['1', '2', '3', '4', '5', '6']).reduce((a, b) => height(a) > height(b) ? a : b);
}
// Direction from which the lettering of a coin reads upright
export function readingAngle(q) {
  const text = V(0, 0, -1).applyQuaternion(q);
  return Math.atan2(-text.x, -text.z);
}
// Scattered landing places that do not overlap
export function landingPlaces(n) {
  const R = Math.sqrt(n / .5), gap = 2.12;
  const pts = Array.from({ length: n }, () => { const a = rand(0, 6.28), r = R * Math.sqrt(Math.random()); return V(Math.cos(a) * r, 0, Math.sin(a) * r); });
  for (let round = 0; round < 400; round++) {
    let moved = false;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const d = pts[j].clone().sub(pts[i]), l = d.length() || .01;
      if (l < gap) { d.multiplyScalar((gap - l) / l * .52); pts[j].add(d); pts[i].sub(d); moved = true; }
    }
    if (!moved) break;
  }
  return { pts, reach: Math.max(...pts.map(p => p.length())) + 1 };
}
