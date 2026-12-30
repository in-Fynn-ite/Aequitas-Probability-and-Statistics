// The 3D stage: scene, camera, throws and controls.
// Python has already drawn every result before a throw starts here (see physics.js).
import { THREE, RoomEnvironment, EffectComposer, RenderPass, UnrealBloomPass, OutputPass } from './vendor/three-cannon.js';
import { makeCoin, makeDie, normalMap, COIN, DIE, FACE } from './models.js';
import { V, UP, DT, rand, fall, turnFor, topOf, readingAngle, landingPlaces } from './physics.js';
import { clink, soundOn } from './sound.js';
import { addControls } from './controls.js';

export async function createStage(host, on = {}) {
  const renderer = new THREE.WebGLRenderer({ powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  host.append(renderer.domElement);

  const scene = new THREE.Scene(), night = new THREE.Color('#04100c');
  scene.background = night;
  scene.fog = new THREE.Fog(night, 9, 24);
  const lightRoom = () => { scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), .04).texture; };
  lightRoom();
  scene.environmentIntensity = .42;
  const camera = new THREE.PerspectiveCamera(38, 1, .1, 80);

  // floor: dark worn stone
  const c = document.createElement('canvas'); c.width = c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#808080'; g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 9000; i++) {
    const v = Math.random() * 255 | 0, r = Math.random() ** 3 * 9 + .5;
    g.fillStyle = `rgba(${v},${v},${v},.16)`;
    g.beginPath(); g.arc(Math.random() * 512, Math.random() * 512, r, 0, 7); g.fill();
  }
  const bumps = normalMap(c, .4), rough = new THREE.CanvasTexture(c);
  for (const t of [bumps, rough]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(9, 9); }
  const floor = new THREE.Mesh(new THREE.CircleGeometry(40, 64),
    new THREE.MeshStandardMaterial({ color: '#16291f', normalMap: bumps, roughnessMap: rough, roughness: 1, metalness: .15 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true;
  scene.add(floor);

  const rig = new THREE.Group();                                       // the lights turn with the camera, so no angle glares
  scene.add(rig);
  const key = new THREE.SpotLight('#ffe2b0', 440, 40, .36, .75, 2);
  key.position.set(-3.5, 12, 3.5); key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -.0004; key.shadow.normalBias = .02;
  key.shadow.camera.near = 3; key.shadow.camera.far = 22;
  rig.add(key, key.target);
  const rim = new THREE.SpotLight('#4fe0a8', 260, 40, .5, 1, 2);
  rim.position.set(5, 5, -8); rig.add(rim, rim.target);
  const flash = new THREE.PointLight('#ffd58a', 0, 9, 2);
  scene.add(flash);

  // visible beam of light
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(.5, 4.2, 13, 64, 1, true), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    vertexShader: 'varying float h; varying float f; void main(){ h=uv.y; vec4 p=modelViewMatrix*vec4(position,1.); f=abs(dot(normalize(normalMatrix*normal),normalize(-p.xyz))); gl_Position=projectionMatrix*p; }',
    fragmentShader: 'varying float h; varying float f; void main(){ gl_FragColor=vec4(1.,.86,.62, pow(max(f,0.),2.5)*.055*smoothstep(0.,.35,h)); }',
  }));
  beam.position.set(-1.75, 6, 1.75); beam.lookAt(-3.5, 12, 3.5); beam.rotateX(Math.PI / 2);
  rig.add(beam);

  // particles: floating motes, and dust or sparks thrown up by an impact
  function cloud(count, size, colour, additive) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3).fill(-50), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    const d = document.createElement('canvas'); d.width = d.height = 64;
    const k = d.getContext('2d'), grad = k.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, '#fff'); grad.addColorStop(1, 'rgba(255,255,255,0)');
    k.fillStyle = grad; k.fillRect(0, 0, 64, 64);
    const points = new THREE.Points(geo, new THREE.PointsMaterial({ size, map: new THREE.CanvasTexture(d), vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    points.frustumCulled = false; scene.add(points);
    return { geo, colour: new THREE.Color(colour), parts: [], count, next: 0 };
  }
  const motes = cloud(160, .045, '#ffe9c4'), dust = cloud(420, .34, '#7d8f83'), sparks = cloud(160, .06, '#ffc65c');
  for (let i = 0; i < motes.count; i++) {
    motes.geo.attributes.position.setXYZ(i, rand(-5, 5), rand(.1, 6), rand(-5, 4));
    const b = rand(.1, .55); motes.geo.attributes.color.setXYZ(i, b, b * .9, b * .7);
  }
  function burst(set, amount, make) {
    for (let i = 0; i < amount; i++) { set.parts[set.next] = make(); set.next = (set.next + 1) % set.count; }
  }
  function moveParts(set, dt, bright) {
    const pos = set.geo.attributes.position, col = set.geo.attributes.color;
    set.parts.forEach((p, i) => {
      if (!p) return;
      p.age += dt;
      const k = Math.max(0, 1 - p.age / p.life);
      p.v.multiplyScalar(Math.exp(-p.drag * dt)); p.v.y -= p.g * dt;
      p.p.addScaledVector(p.v, dt);
      if (p.p.y < .02) { p.p.y = .02; p.v.y *= -.4; }
      pos.setXYZ(i, p.p.x, p.p.y, p.p.z);
      const b = k * k * bright; col.setXYZ(i, set.colour.r * b, set.colour.g * b, set.colour.b * b);
      if (!k) set.parts[i] = null;
    });
    pos.needsUpdate = col.needsUpdate = true;
  }
  const ring = new THREE.Mesh(new THREE.RingGeometry(.975, 1, 128), new THREE.MeshBasicMaterial({ color: '#ffd89a', transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = .012; scene.add(ring);
  let ringAge = 9, shake = 0;

  const models = { coin: await makeCoin(), die: makeDie() };
  for (const m of Object.values(models)) { m.visible = false; scene.add(m); }
  // Many copies of each model for the rain, drawn together
  const MOST = 100, swarm = {};
  for (const [k, m] of Object.entries(models)) {
    swarm[k] = m.children.map(c => {
      const copy = new THREE.InstancedMesh(c.geometry, c.material, MOST);
      copy.castShadow = copy.receiveShadow = true; copy.frustumCulled = false; copy.visible = false;
      scene.add(copy);
      return copy;
    });
  }

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), .38, .6, .88);
  composer.addPass(bloom); composer.addPass(new OutputPass());

  // Fit the window, and lower the detail while the computer cannot keep up
  const best = () => Math.min(devicePixelRatio, 2);
  let wide = 1, detail = best(), pace = 16, slowFrames = 0, goodFrames = 0, patience = 300, raised = false;
  function resize() {
    const w = host.clientWidth || 1, h = host.clientHeight || 1;
    bloom.enabled = detail >= 1;
    for (const t of [composer.renderTarget1, composer.renderTarget2]) t.samples = detail < 1 ? 0 : 4;      // smooth edges
    renderer.setPixelRatio(detail); renderer.setSize(w, h);
    composer.setPixelRatio(detail); composer.setSize(w, h);
    camera.aspect = w / h; wide = Math.max(1, 1.15 / camera.aspect); camera.updateProjectionMatrix();
  }
  // Changing the size wipes the canvas. The browser reports a new size after this frame's picture was made and just
  // before it is shown, so draw again at once. Waiting for the next frame would show an empty, black stage.
  new ResizeObserver(() => { resize(); draw(); }).observe(host); resize();
  function watchSpeed(ms) {
    pace += (ms - pace) * .05;                                         // smoothed, because single frames jump between 33 and 50 ms
    slowFrames = pace > 38 ? slowFrames + 1 : 0;                       // a steady 30 a second is fine
    goodFrames = pace < 25 ? goodFrames + 1 : 0;
    if (slowFrames >= 45 && detail > .75) {
      detail = Math.max(.75, detail * .7);
      if (raised) patience = Math.min(patience * 2, 20000);            // raising it did not work, so wait longer next time
      raised = false;
    } else if (goodFrames >= patience && detail < best() && mode !== 'throw') {
      detail = Math.min(best(), detail / .7); raised = true;
    } else return;
    slowFrames = goodFrames = 0;
    resize();
  }

  // The graphics system can take the 3D view away, for example after sleep. three.js reloads the models and
  // pictures by itself, but the light of the room was drawn on the graphics card, so it is made again.
  const view = renderer.domElement;
  view.addEventListener('webglcontextlost', () => { view.style.visibility = 'hidden'; on.lost?.(true); });
  view.addEventListener('webglcontextrestored', () => { lightRoom(); resize(); draw(); view.style.visibility = ''; on.lost?.(false); });

  // ---------- state ----------
  // mode: hover (waiting), inspect (held by the mouse), throw (falling), rest (landed)
  const HOME = { a: 0, r: 7.2, h: 2.1, look: V(0, 1.2, 0), speed: 2.5 };
  let current = 'coin', mode = 'hover', play = null, drops = [], clock = 0, hovered = -1;
  let goal = HOME, home = HOME, dragging = false, unseen = false;                      // unseen: many were thrown, and the single model not turned since
  const spin = V(0, 0, 0), lean = V(0, 0, 0), leanNow = V(0, 0, 0);
  const cam = { a: 0, r: 7.2, h: 2.1, look: V(0, 1.2, 0) };            // angle, distance, height, target
  const arrive = view => { goal = home = view; };
  const halo = new THREE.Mesh(new THREE.RingGeometry(1.08, 1.2, 64), new THREE.MeshBasicMaterial({ color: '#ffd89a', transparent: true, opacity: .9 }));
  halo.rotation.x = -Math.PI / 2; halo.visible = false; scene.add(halo);

  function hit(impact, first, cinematic, share = 1) {
    const s = Math.min(1, impact.speed / 12), at = V(impact.x, .05, impact.z);
    clink(current, s * Math.max(.3, share));
    if (!cinematic) return;
    burst(dust, Math.round(150 * s * share), () => {
      const a = rand(0, 6.28), v = rand(.6, 3.4) * s;
      return { p: at.clone().add(V(Math.cos(a) * .7, 0, Math.sin(a) * .7)), v: V(Math.cos(a) * v, rand(.1, 1.3) * s, Math.sin(a) * v), age: 0, life: rand(.7, 2), drag: 2.2, g: .25 };
    });
    if (current === 'coin') burst(sparks, Math.round(60 * s * share), () => {
      const a = rand(0, 6.28), v = rand(1.5, 6) * s;
      return { p: at.clone(), v: V(Math.cos(a) * v, rand(1, 5) * s, Math.sin(a) * v), age: 0, life: rand(.25, .8), drag: .6, g: 11 };
    });
    shake = Math.max(shake, .2 * s * share);
    flash.position.set(impact.x, .7, impact.z); flash.intensity = 11 * s * share;
    if (first) { ringAge = 0; ring.position.x = impact.x; ring.position.z = impact.z; }
  }

  // Rain: every item has its own path, start time, landing place and result.
  function placeDrops(t) {
    const m = new THREE.Matrix4(), size = V(1, 1, 1);
    drops.forEach((d, n) => {
      const x = Math.max(0, Math.min((t - d.delay) / DT, d.frames.length - 1)), i = Math.floor(x), j = Math.min(i + 1, d.frames.length - 1);
      const p = d.frames[i].p.clone().lerp(d.frames[j].p, x - i).applyQuaternion(d.yaw).multiplyScalar(d.scale).add(d.offset);
      d.q = d.yaw.clone().multiply(d.frames[i].q.clone().slerp(d.frames[j].q, x - i)).multiply(d.turn);
      m.compose(p, d.q, size.setScalar(t < d.delay ? 0 : d.scale));
      for (const mesh of swarm[current]) mesh.setMatrixAt(n, m);
    });
    for (const mesh of swarm[current]) mesh.instanceMatrix.needsUpdate = true;
  }

  // How far back the camera must stand, looking down from angle `a`, to see every landed item whole.
  function distanceToFit(a, look) {
    const back = V(Math.sin(a) * .42, .9, Math.cos(a) * .42), long = back.length(); back.normalize();
    const right = V(Math.cos(a), 0, -Math.sin(a)), up = back.clone().cross(right);
    const tall = Math.tan(camera.fov * Math.PI / 360) * .9, broad = tall * camera.aspect;       // .9 leaves a margin
    const high = current === 'coin' ? COIN.thickness : DIE.half * 2;
    let most = 0;
    for (const d of drops) for (const y of [0, high * d.scale]) {
      const p = d.place.clone().setY(y).sub(look), size = d.scale;     // no coin or die reaches further than 1 from its middle
      most = Math.max(most, p.dot(back) + Math.max((Math.abs(p.dot(up)) + size) / tall, (Math.abs(p.dot(right)) + size) / broad));
    }
    return most / long / wide;
  }

  function advanceRain(dt) {
    const { cinematic, first, reach } = play;
    const slow = cinematic ? THREE.MathUtils.smoothstep(play.t, first - .15, first) * (1 - THREE.MathUtils.smoothstep(play.t, first + .25, first + .6)) : 0;
    const rate = cinematic ? 1 - slow * .6 : 2;
    play.t += dt * rate;
    placeDrops(play.t);
    drops.forEach((d, i) => {
      if (!d.landed && play.t >= d.delay + d.hit) {
        d.landed = true;
        hit({ speed: 5 + 5 * d.scale, x: d.place.x, z: d.place.z }, false, cinematic, 1 / Math.sqrt(drops.length));
      }
      if (!d.settled && play.t >= d.delay + d.frames.length * DT) { d.settled = true; play.onLand(i); }
    });
    if (drops.every(d => d.settled)) {
      mode = 'rest';
      const look = V(Math.sin(cam.a) * reach * .16, 0, Math.cos(cam.a) * reach * .16), far = Math.max(reach / .335, distanceToFit(cam.a, look));
      arrive({ a: cam.a, r: far * .42, h: far * .9, look, speed: cinematic ? 2.2 : 6 });
      play.done();
    }
    return dt * rate;
  }

  function advanceThrow(m, dt) {
    const { frames, impacts, cinematic } = play;
    if (play.wind < 1) {                                               // a small dip before release, from however it was held
      play.wind = Math.min(1, play.wind + dt / (cinematic ? .38 : .12));
      const e = play.wind * play.wind * (3 - 2 * play.wind);
      m.position.lerpVectors(play.p0, frames[0].p, e); m.position.y -= Math.sin(play.wind * Math.PI) * .45;
      m.quaternion.copy(play.q0).slerp(frames[0].q, e);
      return dt;
    }
    let rate = 2.2;
    if (cinematic) {                                                   // slow motion around the first impact
      const d = play.t - impacts[0].t;
      rate = 1 - .87 * Math.min(THREE.MathUtils.smoothstep(d, -.26, -.12), 1 - THREE.MathUtils.smoothstep(d, .1, .3));
    }
    play.t += dt * rate;
    while (play.hits < impacts.length && impacts[play.hits].t <= play.t) {
      if (!play.hits) play.onBounce();
      hit(impacts[play.hits], play.hits === 0, cinematic); play.hits++;
    }
    const x = Math.min(play.t / DT, frames.length - 1), i = Math.floor(x), j = Math.min(i + 1, frames.length - 1);
    m.position.lerpVectors(frames[i].p, frames[j].p, x - i);
    m.quaternion.copy(frames[i].q).slerp(frames[j].q, x - i);
    if (cinematic) {
      const near = play.t > impacts[0].t - .3;
      goal = { a: play.a0 + (near ? .35 : 0), r: near ? 4.6 : 7.4, h: near ? .42 : .8, look: V(m.position.x, Math.max(.35, m.position.y * (near ? .8 : .92)), m.position.z), speed: near ? 5 : 6 };
    } else goal = { a: play.a0, r: 7.5, h: 3, look: V(m.position.x, Math.min(1.6, m.position.y * .6), m.position.z), speed: 6 };
    if (x >= frames.length - 1) {
      mode = 'rest';
      const coin = current === 'coin', a = coin ? readingAngle(m.quaternion) : cam.a;     // stand where the lettering reads upright
      arrive({ a, r: coin ? 2.5 : 3.4, h: coin ? 4.1 : 5, look: V(m.position.x + Math.sin(a) * .45, .1, m.position.z + Math.cos(a) * .45), speed: cinematic ? 2.6 : 7 });
      play.onLand(0);
      play.done();
    }
    return dt * rate;
  }

  // Moves everything on by dt seconds. Returns the time that passed on stage, which is less in slow motion.
  function advance(dt) {
    const m = models[current];
    if (mode === 'throw') return drops.length ? advanceRain(dt) : advanceThrow(m, dt);
    if (mode === 'inspect') {
      m.position.lerp(V(0, 1.45, 0), 1 - Math.exp(-6 * dt));
      if (!dragging && spin.lengthSq() > 1e-4) { rotate(spin.x * dt, spin.y * dt); spin.multiplyScalar(Math.exp(-2.2 * dt)); }
    }
    if (mode === 'hover') {                                            // turns slowly and leans towards the pointer
      leanNow.lerp(lean, 1 - Math.exp(-5 * dt));
      m.position.lerp(V(0, 1.25 + Math.sin(clock * 1.3) * .06, 0), 1 - Math.exp(-4 * dt));
      const pose = current === 'coin' ? new THREE.Euler(Math.PI / 2 - .12, 0, Math.sin(clock * .5) * -.5) : new THREE.Euler(.5, clock * .45, .2);
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(leanNow.y * .3, leanNow.x * .45, 0)).multiply(new THREE.Quaternion().setFromEuler(pose));
      m.quaternion.slerp(q, 1 - Math.exp(-6 * dt));
    }
    return dt;
  }

  function step(dt) {
    clock += dt;
    const stageDt = advance(dt), k = 1 - Math.exp(-goal.speed * dt);
    cam.a += Math.atan2(Math.sin(goal.a - cam.a), Math.cos(goal.a - cam.a)) * k;
    cam.r += (goal.r - cam.r) * k; cam.h += (goal.h - cam.h) * k; cam.look.lerp(goal.look, k);
    shake *= Math.exp(-5 * dt);
    rig.rotation.y = cam.a;
    key.angle += ((drops.length ? .56 : .36) - key.angle) * (1 - Math.exp(-3 * dt));
    rim.intensity += ((mode === 'rest' || mode === 'inspect' ? 25 : 240) - rim.intensity) * (1 - Math.exp(-3 * dt));
    scene.fog.near = 9 + Math.max(0, Math.hypot(cam.r, cam.h) * wide - 8); scene.fog.far = scene.fog.near + 15;
    moveParts(dust, stageDt, .34); moveParts(sparks, stageDt, 2.4);
    flash.intensity *= Math.exp(-7 * stageDt);
    ringAge += stageDt;
    ring.scale.setScalar(1 + ringAge * 9); ring.material.opacity = Math.max(0, .4 - ringAge * 1.3);
    const mp = motes.geo.attributes.position;
    for (let i = 0; i < motes.count; i++) mp.setY(i, (mp.getY(i) + stageDt * .07) % 6);
    mp.needsUpdate = true;
    draw(dt);
  }
  // Places the camera for the current window shape and draws. Moves nothing on, so it can be called at any time.
  function draw(dt = 0) {
    camera.position.set(cam.look.x + Math.sin(cam.a) * cam.r * wide, cam.h * (mode === 'rest' ? wide : 1), cam.look.z + Math.cos(cam.a) * cam.r * wide);
    camera.position.x += rand(-1, 1) * shake; camera.position.y = Math.max(.2, camera.position.y + rand(-1, 1) * shake);
    camera.lookAt(cam.look);
    composer.render(dt);
  }

  // ---------- what the controls can do ----------
  function rotate(x, y) {                                              // around the screen's own axes
    const across = V(1, 0, 0).applyQuaternion(camera.quaternion), up = V(0, 1, 0).applyQuaternion(camera.quaternion);
    turnModel(new THREE.Quaternion().setFromAxisAngle(up, x).multiply(new THREE.Quaternion().setFromAxisAngle(across, y)));
  }
  function turnModel(q) {
    models[current].quaternion.premultiply(q).normalize();
    on.inspect?.(facing());
  }
  function pickUp() {
    if (mode === 'inspect') return;
    mode = 'inspect'; unseen = false; spin.set(0, 0, 0);
    arrive({ a: cam.a, r: 5, h: 1.9, look: V(0, 1.4, 0), speed: 4 });
  }
  // The side turned most towards the viewer
  function facing() {
    if (drops.length || unseen) return null;                           // no single side was shown or chosen
    const m = models[current], eye = camera.position.clone().sub(m.position).normalize();
    const seen = s => V(...FACE[s]).applyQuaternion(m.quaternion).dot(eye);
    return (current === 'coin' ? ['H', 'T'] : ['1', '2', '3', '4', '5', '6']).reduce((a, b) => seen(a) >= seen(b) ? a : b);
  }
  // The landed item nearest to a point on the screen, or -1
  function itemAt(x, y) {
    if (!drops.length || mode !== 'rest') return -1;
    const box = host.getBoundingClientRect();
    let best = -1, near = Infinity;
    drops.forEach((d, i) => {
      const c = d.place.clone().setY(.05).project(camera), edge = d.place.clone().add(V(Math.cos(cam.a), 0, -Math.sin(cam.a)).multiplyScalar(d.scale)).project(camera);
      const far = Math.hypot((c.x + 1) / 2 * box.width + box.left - x, (1 - c.y) / 2 * box.height + box.top - y), size = Math.abs(edge.x - c.x) / 2 * box.width;
      if (far < size && far < near) { near = far; best = i; }
    });
    return best;
  }

  addControls(host, {
    ready: () => mode !== 'throw',
    grab(active) { dragging = active; if (active) spin.set(0, 0, 0); },
    fling(x, y) { if (mode === 'inspect') spin.set(x, y, 0).clampLength(0, 9); },
    turn(x, y) {
      if (!drops.length) { pickUp(); rotate(x, y); return; }
      const d = Math.hypot(goal.r, goal.h), e = Math.min(1.45, Math.max(.12, Math.atan2(goal.h, goal.r) + y * .6));
      goal = { ...goal, a: goal.a - x * .7, r: Math.cos(e) * d, h: Math.sin(e) * d, speed: 9 };
    },
    twist(angle) {                                                     // two fingers turning on the trackpad
      if (drops.length) { goal = { ...goal, a: goal.a + angle, speed: 9 }; return; }
      pickUp();
      turnModel(new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1).applyQuaternion(camera.quaternion), angle));
    },
    zoom(factor) {
      const d = Math.hypot(goal.r, goal.h), k = Math.min(26, Math.max(drops.length ? 1.6 : 3, d * factor)) / d;
      goal = { ...goal, r: goal.r * k, h: goal.h * k, speed: 9 };
    },
    slide(x, y) {                                                      // move the view sideways
      const d = Math.hypot(goal.r, goal.h) * .0012, c = Math.cos(cam.a), s = Math.sin(cam.a), look = goal.look.clone();
      look.x += (-x * c - (drops.length ? y * s : 0)) * d; look.z += (x * s - (drops.length ? y * c : 0)) * d;
      if (!drops.length) look.y += y * d;
      look.clamp(V(-7, 0, -7), V(7, 4, 7));
      goal = { ...goal, look, speed: 12 };
    },
    reset() {
      if (mode === 'inspect') { mode = 'hover'; arrive(HOME); on.inspect?.(null); } else goal = { ...home, speed: 5 };
    },
    hover(x, y) {
      const box = host.getBoundingClientRect();
      if (x === null) lean.set(0, 0, 0); else lean.set((x - box.left) / box.width * 2 - 1, (y - box.top) / box.height * 2 - 1, 0);
      const i = x === null ? -1 : itemAt(x, y);
      if (i !== hovered) {
        hovered = i; halo.visible = i >= 0;
        if (i >= 0) { halo.position.copy(drops[i].place).setY(.02); halo.scale.setScalar(drops[i].scale * (current === 'die' ? .98 : 1)); }
      }
      on.hover?.(i, x, y);
      return i >= 0;
    },
    tap(x, y) {                                                        // look closely at one landed coin or die
      const i = itemAt(x, y);
      if (i < 0) return;
      const d = drops[i];
      goal = { a: cam.a, r: 2.4 * d.scale + .8, h: 5.2 * d.scale + 1.2, look: d.place.clone(), speed: 5 };
    },
  });

  function clearRain() {
    halo.visible = false; hovered = -1;
    if (!drops.length) return;
    drops = [];
    for (const mesh of [...swarm.coin, ...swarm.die]) mesh.visible = false;
    models[current].visible = true; models[current].position.set(0, 1.4, 0);
  }
  const nothing = () => {};

  let last = performance.now();
  renderer.setAnimationLoop(now => {
    const ms = now - last; last = now;
    if (ms <= 0) return;
    if (ms < 500) watchSpeed(ms);                                      // longer gaps mean the tab was hidden
    step(Math.min(.05, ms / 1000));
  });

  return {
    models, fall, facing,
    show(object) {
      if (mode === 'throw') return;
      clearRain(); current = object; unseen = false;
      for (const [k, m] of Object.entries(models)) m.visible = k === object;
      models[object].position.set(0, 1.9, 0);
      mode = 'hover'; arrive(HOME);
    },
    // After many: bring the single model back, waiting to be turned or thrown
    single() { if (mode === 'throw') return; clearRain(); mode = 'hover'; arrive(HOME); },
    // One coin or die. `told` = { onBounce(), onLand(i) }. Resolves when it has landed.
    throwTo(result, cinematic, told = {}) {
      clearRain(); unseen = false;
      const { frames, impacts, top } = fall(current), m = models[current], turn = turnFor(result, top);
      for (const f of frames) f.q.multiply(turn);
      return new Promise(done => {
        play = { onBounce: nothing, onLand: nothing, ...told, frames, impacts, cinematic, result, t: 0, hits: 0, wind: 0, p0: m.position.clone(), q0: m.quaternion.clone(), a0: cam.a, done };
        mode = 'throw';
      });
    },
    // Many at once.
    rain(results, cinematic, told = {}) {
      clearRain(); unseen = true;
      const n = results.length, { pts, reach } = landingPlaces(n), scale = Math.min(.85, 5.2 / reach);
      const kinds = Array.from({ length: Math.min(n, 18) }, () => fall(current, { height: 10 / scale, gravity: 21 / scale }));
      const spread = Math.min(2.2, .7 + n * .05);                      // seconds between the first and the last
      drops = [...results].map((result, i) => {
        const { frames, impacts, top } = kinds[i % kinds.length], end = frames[frames.length - 1], turn = turnFor(result, top);
        const angle = current === 'coin' ? rand(-.8, .8) - readingAngle(end.q.clone().multiply(turn)) : rand(0, 6.28);
        const yaw = new THREE.Quaternion().setFromAxisAngle(UP, angle), place = pts[i].clone().multiplyScalar(scale);
        const offset = place.clone().sub(V(end.p.x, 0, end.p.z).applyQuaternion(yaw).multiplyScalar(scale));
        return { result, frames, turn, yaw, scale, place, offset, delay: i ? Math.random() * spread : 0, hit: impacts[0].t };
      });
      models[current].visible = false;
      for (const mesh of swarm[current]) { mesh.count = n; mesh.visible = true; }
      const size = reach * scale;
      goal = { a: 0, r: 5 + size * 1.25, h: 1.6 + size * .45, look: V(0, 1.5, 0), speed: 4 };
      return new Promise(done => {
        play = { onLand: nothing, ...told, cinematic, t: 0, reach: size, done, first: Math.min(...drops.map(d => d.delay + d.hit)) };
        mode = 'throw';
        placeDrops(0);
      });
    },
    // If an animation ever fails, go back to waiting. The results are already saved.
    recover() { mode = 'hover'; clearRain(); arrive(HOME); },
    // For checking that the side shown is the side Python drew
    topSide: () => topOf(current, models[current].quaternion),
    rainTops: () => drops.map(d => topOf(current, d.q)).join(''),
    detail: () => detail,
    sound: soundOn,
  };
}
