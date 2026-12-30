// Number boxes that accept 1000000 or 1,000,000 and always say what is wrong.
// A comma or space counts only between thousands. "30,5" could mean 30.5, so it is refused, not guessed.
const GROUPED = /^[1-9]\d{0,2}([,\s]\d{3})+(\.\d+)?$/;
const plain = text => GROUPED.test(text.trim()) ? text.replace(/[,\s]/g, '') : text.trim();

// Errors float above the page, so they never push it around. Each frame, every one on show is put where it covers
// the least: over its box, on the box's own label, or under it. It keeps clear of the result on the stage.
const showing = new Set();
const GAP = 5;
let timer = 0;
const overlap = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
function place(input, note, taken) {
  const area = input.closest('.controls, .tab'), box = input.getBoundingClientRect(), room = area.getBoundingClientRect(), middle = (box.top + box.bottom) / 2;
  const seen = box.width > 0 && middle > Math.max(0, room.top) && middle < Math.min(innerHeight, room.bottom);
  note.style.visibility = seen ? '' : 'hidden';                        // its box is hidden or scrolled away
  if (!seen) return;
  const w = note.offsetWidth, h = note.offsetHeight, own = input.closest('label'), result = document.querySelector('#result.on');
  const others = [...area.querySelectorAll('button, input, select, label, p'), ...document.querySelectorAll('.panel-top button')]
    .filter(e => e !== input && e !== own).map(e => [e.getBoundingClientRect(), e.matches('label, p') ? 1 : 5]);      // rather cover words than a button
  let best, least = Infinity;
  for (const top of [own.getBoundingClientRect().top - h - GAP, box.top - h - GAP, box.bottom + GAP]) for (const side of [box.left, box.right - w]) {
    const left = Math.max(8, Math.min(innerWidth - w - 8, side)), spot = { left, top, right: left + w, bottom: top + h };
    let cost = others.reduce((sum, [o, weight]) => sum + overlap(spot, o) * weight, 0) + 100 * taken.reduce((sum, o) => sum + overlap(spot, o), 0);
    if (result) cost += 100 * overlap(spot, result.getBoundingClientRect());
    if (top < 4 || spot.bottom > innerHeight - 4) cost += 1e7;
    if (cost < least) { least = cost; best = spot; }
  }
  taken.push(best);
  note.style.transform = `translate(${Math.round(best.left)}px, ${Math.round(best.top)}px)`;
  note.style.setProperty('--point', `${Math.round(Math.max(12, Math.min(w - 12, box.left + Math.min(24, box.width / 2) - best.left)))}px`);
  note.classList.toggle('under', best.top > box.top);
}
function placeAll() {
  const taken = [];
  for (const [input, note] of showing) place(input, note, taken);
  cancelAnimationFrame(timer);
  if (showing.size) timer = requestAnimationFrame(placeAll);
}

export function numberField(input, { name, min, max, whole = true, onChange }) {
  const note = document.createElement('small');
  note.className = 'note'; note.id = input.id + '-note'; note.hidden = true; note.setAttribute('role', 'alert');
  input.closest('label').after(note); input.setAttribute('aria-describedby', note.id);
  const pair = [input, note];
  let edited = false;
  const show = n => n.toLocaleString('en-US', { maximumFractionDigits: 6 });

  function read() {
    const text = plain(input.value);
    if (!text) return { error: `${name}: type a number.` };
    if (/[,\s]/.test(text)) return { error: `${name}: ${whole ? 'use commas only as in 10,000' : `use a dot for decimals, such as ${max < 1 ? '0.6' : '30.5'}`}.` };
    if (!(whole ? /^\d+$/ : /^\d*\.?\d+$/).test(text)) return { error: `${name}: use ${whole ? 'a whole number' : 'a number'}.` };
    const value = Number(text);
    if (value < min || value > max) return { error: `${name}: ${show(min)} to ${show(max)}.` };
    return { value };
  }
  // An error waits until you leave the box or press a button, and goes as soon as the number is right.
  function check(tell) {
    const { value, error } = read(), on = !!error && (tell || !note.hidden);
    note.textContent = on ? error : ''; note.hidden = !on;
    input.setAttribute('aria-invalid', on);
    if (!on) showing.delete(pair); else if (!showing.has(pair)) { showing.add(pair); placeAll(); }
    onChange?.(value ?? null);
  }
  input.addEventListener('input', () => { edited = true; check(false); });
  input.addEventListener('focus', () => { input.value = plain(input.value); input.select(); });   // no commas while editing
  input.addEventListener('blur', () => {
    const { value } = read();
    if (value !== undefined) input.value = show(value); else if (edited) check(true);
    edited = false;
  });
  input.addEventListener('keydown', e => {
    const by = { ArrowUp: 1, ArrowDown: -1 }[e.key];
    if (!by) return;
    e.preventDefault();
    const step = (whole ? 1 : .01) * (e.shiftKey ? 10 : 1), now = Number(plain(input.value)) || 0;
    input.value = String(+Math.min(max, Math.max(min, now + by * step)).toFixed(6)); check(false);
  });
  return {
    get() { const { value, error } = read(); check(true); if (error) { input.focus(); throw Object.assign(new Error(error), { shown: true }); } return value; },
    set(v) { input.value = show(v); check(false); },
    peek: () => read().value ?? null,
  };
}
