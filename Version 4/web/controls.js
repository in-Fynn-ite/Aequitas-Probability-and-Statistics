// Mouse, trackpad, touch and keyboard. Turns raw events into a few plain actions for the stage.
//
//   drag, two-finger scroll, arrow keys   turn
//   pinch, mouse wheel, + and -           zoom
//   shift-drag or right-drag              slide the view
//   two-finger twist (Safari, touch)      twist
//   double-click or 0                     reset
//   hover, click                          point at one item, look closer

// Trackpads send small pixel steps; a notched mouse wheel does not. Browsers have no direct way to
// ask, but on a trackpad the old wheelDelta value is exactly -3 times the new one.
function fromTrackpad(e) {
  if (e.deltaMode !== 0) return false;
  if (e.wheelDeltaY === undefined) return true;
  return e.wheelDeltaY === -3 * e.deltaY && e.wheelDeltaX === -3 * e.deltaX;
}

export function addControls(host, act) {
  const fingers = new Map();
  let x = 0, y = 0, when = 0, travelled = 0, sliding = false, gap = 0, tilt = 0, vx = 0, vy = 0;

  const pair = () => {
    const [a, b] = [...fingers.values()];
    return { gap: Math.hypot(a.x - b.x, a.y - b.y), tilt: Math.atan2(b.y - a.y, b.x - a.x) };
  };

  host.addEventListener('pointerdown', e => {
    if (!act.ready() || e.button === 1) return;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    host.setPointerCapture(e.pointerId);
    x = e.clientX; y = e.clientY; when = e.timeStamp; vx = vy = 0;
    travelled = fingers.size > 1 ? 99 : 0;
    sliding = e.shiftKey || e.button === 2;
    if (fingers.size === 2) ({ gap, tilt } = pair());
    act.grab(true); host.classList.add('dragging');
  });

  host.addEventListener('pointermove', e => {
    if (!fingers.has(e.pointerId)) { host.classList.toggle('pointing', act.ready() && act.hover(e.clientX, e.clientY)); return; }
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!act.ready()) return;
    if (fingers.size === 2) {
      const now = pair();
      act.zoom(gap / Math.max(1, now.gap));
      act.twist(-Math.atan2(Math.sin(now.tilt - tilt), Math.cos(now.tilt - tilt)));
      ({ gap, tilt } = now);
      return;
    }
    const dx = e.clientX - x, dy = e.clientY - y, dt = Math.max(.008, (e.timeStamp - when) / 1000);
    travelled += Math.hypot(dx, dy);
    if (travelled < 4) return;                                         // still a click, not a drag
    x = e.clientX; y = e.clientY; when = e.timeStamp;
    act.hover(null);
    if (sliding) { act.slide(dx, dy); return; }
    act.turn(dx * .009, dy * .009);
    vx = (vx + dx * .009 / dt) / 2; vy = (vy + dy * .009 / dt) / 2;
  });

  function release(e) {
    if (!fingers.delete(e.pointerId)) return;
    if (fingers.size) { const f = [...fingers.values()][0]; x = f.x; y = f.y; return; }
    act.grab(false); host.classList.remove('dragging');
    if (!act.ready() || e.type === 'pointercancel') return;
    if (travelled < 4) act.tap(e.clientX, e.clientY);
    else if (!sliding && e.timeStamp - when < 80) act.fling(vx, vy);
  }
  host.addEventListener('pointerup', release);
  host.addEventListener('pointercancel', release);
  host.addEventListener('pointerleave', () => { if (!fingers.size) act.hover(null); });
  host.addEventListener('contextmenu', e => e.preventDefault());
  host.addEventListener('dblclick', () => act.ready() && act.reset());

  host.addEventListener('wheel', e => {
    e.preventDefault();                                                // keep the page and browser zoom still
    if (!act.ready()) return;
    if (e.ctrlKey) act.zoom(Math.exp(e.deltaY * .012));                // browsers report a trackpad pinch this way
    else if (!fromTrackpad(e)) act.zoom(Math.exp(Math.sign(e.deltaY || e.deltaX) * .14));
    else if (e.shiftKey) act.slide(-e.deltaX, -e.deltaY);
    else act.turn(-e.deltaX * .006, -e.deltaY * .006);
  }, { passive: false });

  // Safari reports pinch and twist with its own events
  let size = 1, angle = 0;
  host.addEventListener('gesturestart', e => { e.preventDefault(); size = 1; angle = 0; });
  host.addEventListener('gesturechange', e => {
    e.preventDefault();
    if (!act.ready() || fingers.size) return;
    act.zoom(size / e.scale); act.twist(-(e.rotation - angle) * Math.PI / 180);
    size = e.scale; angle = e.rotation;
  });

  host.addEventListener('keydown', e => {
    if (!act.ready() || e.ctrlKey || e.metaKey || e.altKey) return;
    const s = .2, keys = {
      ArrowLeft: () => act.turn(-s, 0), ArrowRight: () => act.turn(s, 0), ArrowUp: () => act.turn(0, -s), ArrowDown: () => act.turn(0, s),
      '+': () => act.zoom(.88), '=': () => act.zoom(.88), '-': () => act.zoom(1.14), 0: () => act.reset(),
    };
    if (keys[e.key]) { e.preventDefault(); keys[e.key](); }
  });
}
