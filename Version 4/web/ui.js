// Buttons, library and results. Every result and statistic comes from Python.
import { createStage } from './stage.js';
import { bars, legend, lines, saveCharts } from './charts.js';
import { numberField } from './fields.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const num = n => Number(n).toLocaleString();
const NAME = { H: 'Heads', T: 'Tails' }, SIDES = { coin: ['H', 'T'], die: ['1', '2', '3', '4', '5', '6'] };
const name = s => NAME[s] || s, thing = o => o === 'coin' ? 'coin' : 'die';
const noun = (o, n) => o === 'coin' ? (n === 1 ? 'toss' : 'tosses') : (n === 1 ? 'throw' : 'throws');
let object = 'coin', data, stage, busy = false, live = null, lastRain = '';

async function api(path, body) {
  let r;
  try {
    r = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  } catch { throw new Error('The Python program is not running. Start app.py again, then reload this page.'); }
  const out = await r.json().catch(() => ({ error: 'The Python program sent an answer that could not be read.' }));
  if (!r.ok) throw Object.assign(new Error(out.error || 'Something went wrong.'), { status: r.status });
  return out;
}
const guard = fn => async e => {
  e?.preventDefault?.();
  $('message').textContent = '';
  try { await fn(e); } catch (err) { if (!err.shown) $('message').textContent = err.message; }     // a box already shows its own error
};
const setBias = () => $('fair').value === 'biased' ? { side: $('side').value, p: fields.p.get() } : null;
const seedNote = s => s === null ? 'system random' : `seed ${s}`;
const biasNote = raw => { if (!raw) return 'Fair'; const b = JSON.parse(raw); return `Biased, P(${name(b.side)}) = ${b.p}`; };

function icon(side) {
  if (NAME[side]) return `<svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="18.5" fill="#8f6b49"/><circle cx="20" cy="20" r="15.6" fill="none" stroke="#c9a57c" stroke-dasharray="1.4 1.6"/><circle cx="20" cy="20" r="11" fill="#33271a"/><text x="20" y="25.6" text-anchor="middle" font-size="16" font-weight="850" fill="#ffd98c">${side}</text></svg>`;
  const spots = { 1: [[20, 20]], 2: [[12, 12], [28, 28]], 3: [[12, 12], [20, 20], [28, 28]], 4: [[12, 12], [28, 28], [12, 28], [28, 12]], 5: [[12, 12], [28, 28], [12, 28], [28, 12], [20, 20]], 6: [[12, 11], [12, 20], [12, 29], [28, 11], [28, 20], [28, 29]] };
  return `<svg viewBox="0 0 40 40" aria-hidden="true"><rect x="2" y="2" width="36" height="36" rx="7" fill="#a3101c"/>${spots[side].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3.7" fill="#fff6e6"/>`).join('')}</svg>`;
}

// ---------- library ----------
function shareLine(o) {
  const d = data[o];
  if (!d.fair_total) return '';
  const text = o === 'coin' ? `${(d.fair_counts[0] / d.fair_total * 100).toFixed(1)}% heads` : `average ${(d.fair_counts.reduce((a, c, i) => a + c * (i + 1), 0) / d.fair_total).toFixed(2)}`;
  return `<p class="soft">${num(d.fair_total)} fair: ${text}</p>`;
}

// The throw that is happening now. Results appear only as each one lands.
function drawLive(fresh = -1) {
  const box = $('live');
  box.hidden = !live;
  if (!live) return;
  const { object: o, results, landed, phase } = live, n = results.length, down = landed.size;
  const seen = [...landed].map(i => results[i]), count = s => seen.filter(r => r === s).length;
  const state = n === 1 ? phase : `${down} of ${n} landed`;
  const tally = !down ? '' : o === 'coin' ? `${count('H')} heads, ${count('T')} tails` : `Total ${seen.reduce((a, r) => a + Number(r), 0)}, average ${(seen.reduce((a, r) => a + Number(r), 0) / down).toFixed(2)}`;
  box.innerHTML = `<div class="row"><b>${o === 'coin' ? 'Tossing' : 'Throwing'} now</b><span>${state}</span></div>
    <progress max="${n}" value="${down}"></progress><div>${n > 1 ? tally : ''}${live.start && n === 1 ? `Started with ${name(live.start)} facing you` : ''}</div>
    <div class="tiles">${[...results].map((r, i) => `<div class="tile ${i === fresh ? 'new' : ''}">${landed.has(i) ? icon(r) + name(r) : `<span class="wait ${o}"></span>…`}</div>`).join('')}</div>`;
}
function drawLibrary() {
  for (const o of ['coin', 'die']) {
    const d = data[o], verb = o === 'coin' ? 'Tosses' : 'Throws';
    const runs = d.runs.map(r => `<div class="run"><b>${num(r.n)} ${verb.toLowerCase()}</b><br><span class="soft">${o === 'coin' ? `${num(r.counts[0])} heads, ${num(r.counts[1])} tails` : r.counts.map((c, i) => `<span class="nb">${i + 1}: ${num(c)}</span>`).join(', ')}<br>${biasNote(r.bias)}, ${seedNote(r.seed)}</span>
      <div class="links"><button class="link" data-open="${o}:${r.id}">Results</button><a class="link" href="/api/export.csv?object=${o}&source=${r.id}" download>CSV</a><button class="link" data-delete="run:${r.id}">Delete</button></div></div>`).join('');
    const tiles = d.singles.map((t, i) => `<div class="tile ${t.bias ? 'biased' : ''}" title="${biasNote(t.bias)}, ${seedNote(t.seed)}${t.start ? `, ${name(t.start)} was facing you` : ''}, ${t.made}">${icon(t.result)}${name(t.result)}<br>#${d.single_total - i}</div>`).join('');
    $('col-' + o).innerHTML = `<h2>${o === 'coin' ? 'Coin' : 'Die'}</h2>
      <h3>${verb} (${num(d.single_total)})</h3>
      ${shareLine(o)}
      ${tiles ? `<div class="tiles">${tiles}</div>${d.single_total > d.singles.length ? `<p class="soft">Latest ${d.singles.length} shown. Export for all.</p>` : ''}
      <div class="run"><div class="links">${d.fair_total ? `<button class="link" data-open="${o}:singles">Results</button>` : ''}<a class="link" href="/api/export.csv?object=${o}&source=singles" download>CSV</a></div></div>` : `<p class="soft">${o === 'coin' ? 'Toss the coin' : 'Throw the die'} to start.</p>`}
      <h3>Simulation runs (${num(d.runs.length)})</h3>${runs || '<p class="soft">None yet.</p>'}`;
  }
  const options = ['coin', 'die'].flatMap(o => [
    ...data[o].runs.map(r => [`${o}:${r.id}`, `${o === 'coin' ? 'Coin' : 'Die'}: ${num(r.n)} simulated, ${biasNote(r.bias).toLowerCase()}, ${seedNote(r.seed)}`]),
    ...(data[o].fair_total ? [[`${o}:singles`, `${o === 'coin' ? 'Coin' : 'Die'}: ${num(data[o].fair_total)} fair single throws`]] : []),
    ...(data[o].real_total ? [[`${o}:real`, `${o === 'coin' ? 'Coin' : 'Die'}: ${num(data[o].real_total)} real trials only`]] : [])]);
  const keep = $('source').value;
  $('source').innerHTML = options.map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join('');
  if (options.some(([v]) => v === keep)) $('source').value = keep;
}
let asked = 0, shown = 0;
async function refresh() {
  const mine = ++asked, fresh = await api('/api/library');
  if (mine < shown) return;                                            // a newer answer is already on the page
  shown = mine; data = fresh; drawLibrary(); drawReal(); drawErrors();
}

// ---------- results ----------
const pText = p => p < .0001 ? 'p < 0.0001' : `p = ${p.toFixed(4)}`;
function orderRow(a, o) {
  if (!a.runs) return '';
  return `<tr><td>Independent order? Runs test</td><td>${num(a.runs.runs)} runs, ${num(Math.round(a.runs.expected))} expected, ${pText(a.runs.p_value)}</td></tr>`;
}
function sideRow(a, o) {
  const s = a.same_side;
  if (!s) return '';
  const share = v => (v * 100).toFixed(1) + '%';
  const seen = o === 'coin' ? s.by_start.map(b => `Started ${name(b.start).toLowerCase()}: ${share(b.counts[0] / b.n)} heads of ${num(b.n)}`).join('<br>')
    : `Landed on it ${num(s.same)} of ${num(s.n)} (${share(s.same / s.n)}), ${share(s.expected)} expected`;
  const left = s.left_out ? `<br><span class="soft">${num(s.left_out)} biased ${noun(o, s.left_out)} left out</span>` : '';
  return `<tr><td>Does the starting side matter?${s.test ? ` ${s.test}` : ''}</td><td>${seen}${s.p_value === null ? '' : `<br>${pText(s.p_value)}`}${s.note ? `<br><span class="soft">${s.note}</span>` : ''}${left}</td></tr>`;
}
function verdict(a, what, kind, o) {
  const fair = `P-value ${a.p_value < .0001 ? 'below 0.0001' : a.p_value.toFixed(4)}`;
  const main = a.reject ? `Reject H₀ for the ${what}: the results do not fit a fair ${thing(o)}.` : `Do not reject H₀ for the ${what}: no evidence of unfairness.`;
  const crit = o === 'coin' ? (a.critical ? `Heads ≤ ${num(a.critical[0])} or ≥ ${num(a.critical[1])}` : 'None: too few trials')
    : `χ² > ${a.critical.toFixed(3)}`;
  let extra = '';
  if (kind === 'fair' && a.reject) extra = 'This simulation is fair, so this is a Type I error (false alarm).';
  if (kind === 'biased' && !a.reject) extra = 'This simulation is biased, so this is a Type II error (missed bias).';
  if (o === 'die' && a.n < 30) extra += ' Fewer than 30 throws: expected counts are below 5, so chi-square is not reliable.';
  const d = a.ci_decimals;
  return `<p class="verdict">${main}</p><table>
    <tr><td>${a.test}</td><td>${o === 'coin' ? `${num(a.statistic)} heads in ${num(a.n)}` : `χ² = ${a.statistic.toFixed(3)}, df = 5`}</td></tr>
    <tr><td>${fair.split(' ')[0]}</td><td>${fair.slice(8)}</td></tr><tr><td>Critical region</td><td>${crit}</td></tr>
    <tr><td>${Math.round((1 - a.alpha) * 100)}% confidence interval, ${a.ci_of}</td><td>${a.ci ? `${a.ci[0].toFixed(d)} to ${a.ci[1].toFixed(d)}` : 'Needs 30 throws'}</td></tr>
    ${o === 'die' ? `<tr><td>Mean and standard deviation</td><td>${a.mean.toFixed(3)} and ${a.sd.toFixed(3)}</td></tr>` : ''}
    ${orderRow(a, o)}${sideRow(a, o)}</table>${extra ? `<p style="margin-top:10px">${extra}</p>` : ''}`;
}

let latest = 0;                                                        // only the newest request may draw, however slow the others are
async function drawResults() {
  const mine = ++latest, value = $('source').value, box = $('analysis');
  box.classList.remove('loading');
  if (!value) { box.innerHTML = '<p class="soft">Run a simulation or toss the coin first. Results appear here.</p>'; return; }
  const [o, source] = value.split(':');
  let r;
  box.classList.add('loading');
  try { r = await api(`/api/analysis?object=${o}&source=${source}&alpha=${$('alpha').value}`); }
  catch (e) {
    if (mine !== latest) return;
    if (e.status === 404) {                                            // deleted or put aside, perhaps in another tab
      await refresh();
      if (mine === latest && $('source').value !== value) await drawResults();
    }
    throw e;
  } finally { if (mine === latest) box.classList.remove('loading'); }
  if (mine !== latest) return;
  const run = data[o].runs.find(x => String(x.id) === source), sets = [];
  if (source !== 'real') sets.push({ key: 'sim', name: 'Simulated', a: r.simulated });
  if (r.real.n) sets.push({ key: 'real', name: 'Real', a: r.real });
  const series = sets.map(s => ({ key: s.key, name: s.name, n: s.a.n, counts: s.a.counts, shares: s.a.proportions, running: s.a.running }));
  const sides = SIDES[o], fair = 1 / sides.length, given = r.simulated.set_to;
  const places = Math.max(...sets.map(s => s.a.side_decimals)) - 2, pc = v => (v * 100).toFixed(places), level = Math.round((1 - sets[0].a.alpha) * 100);
  box.innerHTML = `
    ${sets.map(s => verdict(s.a, s.key === 'sim' ? 'simulation' : 'real trials', s.key === 'sim' ? (run?.bias ? 'biased' : 'fair') : '', o)).join('<h3></h3>')}
    ${source !== 'real' && !r.real.n ? `<p class="soft" style="margin-top:10px">Add real ${thing(o)} trials to compare them here.</p>` : ''}
    <h3>Share of each result</h3>${legend(series)}<div data-legend='${JSON.stringify(series.map(s => [s.name, '--' + s.key]))}'>${bars(sides, sides.map(name), series)}</div>
    <table><tr><th>Result</th><th>If fair</th>${given ? '<th>Set to</th>' : ''}${series.map(s => `<th>${s.name}</th><th>% (${level}% interval)</th>`).join('')}</tr>
    ${sides.map((s, i) => `<tr><td>${name(s)}</td><td>${pc(fair)}%</td>${given ? `<td>${pc(given[i])}%</td>` : ''}${sets.map(({ a }) => `<td>${num(a.counts[i])}</td><td>${pc(a.proportions[i])}<br><span class="soft nb">${a.side_ci[i].map(pc).join(' to ')}</span></td>`).join('')}</tr>`).join('')}</table>
    <p class="soft" style="margin-top:8px">Exact (Clopper-Pearson) ${level}% intervals.${o === 'die' ? ' Each face has its own interval, not corrected for checking six at once, so one face can miss 1/6 by chance. The chi-square test above judges the whole die.' : ''}</p>
    <h3>${o === 'coin' ? 'Running share of heads' : 'Running average of the face'}</h3>${legend(series)}<div id="line" data-legend='${JSON.stringify(series.map(s => [s.name, '--' + s.key]))}'></div>
    ${r.height ? `<h3>Drop height and result (real trials)</h3><p>r = ${r.height.r.toFixed(3)}, r² = ${r.height.r2.toFixed(3)}. ${o === 'coin' ? 'Heads (1) or tails (0)' : 'Face'} = ${r.height.intercept.toFixed(3)} ${r.height.slope < 0 ? '−' : '+'} ${Math.abs(r.height.slope).toFixed(4)} × height in cm. With a fair ${thing(o)}, r should be close to 0.</p>` : ''}`;
  if (o === 'coin') lines($('line'), series, 0, 1, .5, 'Running share of heads'); else lines($('line'), series, 1, 6, 3.5, 'Running average of the face');
}

// ---------- real trials ----------
// One change at a time. The pause also covers the second half of a double-click, which can come after a fast save.
let recording = false;
async function oneTrial(change) {
  if (recording) return;
  const lock = on => { recording = on; document.querySelectorAll('[data-real], [data-delete^=real]').forEach(b => { b.disabled = on; }); };
  const pause = new Promise(done => setTimeout(done, 500)), back = keepFocus();
  lock(true);
  try { await change(); await refresh(); } finally { await pause; lock(false); back(); }
}
function drawReal() {
  const o = $('real-object').value, d = data[o];
  const before = $('real-start').value;
  $('real-start').innerHTML = '<option value="">Not recorded</option>' + SIDES[o].map(s => `<option value="${s}">${name(s)}</option>`).join('');
  $('real-start').value = SIDES[o].includes(before) ? before : '';
  $('record').innerHTML = SIDES[o].map(s => `<button data-real="${s}" ${recording ? 'disabled' : ''}>${icon(s)}${name(s)}</button>`).join('');
  $('real-list').innerHTML = `<div class="row"><b>${num(d.real_total)} of 200 recorded</b>${d.real_total ? `<span><button class="link" data-delete="real:${d.real[0].id}" ${recording ? 'disabled' : ''}>Undo last</button> &nbsp; <a class="link" href="/api/export.csv?object=${o}&source=real" download>CSV</a></span>` : ''}</div>
    <progress max="200" value="${d.real_total}"></progress>
    ${d.real_total ? `<p class="soft" style="margin-top:8px">${SIDES[o].map((s, i) => `${name(s)}: ${num(d.real_counts[i])}`).join(', ')}</p>
    <table><tr><th>Trial</th><th>Before</th><th>After</th><th>Height</th><th>Thrown by</th></tr>${d.real.map((t, i) => `<tr><td>${d.real_total - i}</td><td>${t.start ? name(t.start) : '–'}</td><td>${name(t.result)}</td><td>${t.height_cm} cm</td><td>${esc(t.thrower) || '–'}</td></tr>`).join('')}</table>` : ''}`;
}

// ---------- error rates ----------
function drawErrors() {
  $('error-list').innerHTML = data.checks.map(c => {
    const s = c.summary, share = v => (v * 100).toFixed(1) + '%';
    const head = s.fair ? `Type I error rate: ${share(s.rate)}` : `Type II error rate: ${share(1 - s.rate)}`;
    const text = s.fair ? `Fair ${thing(c.object)} wrongly rejected in ${num(s.rejected)} of ${num(s.repeats)} experiments.`
      : `${biasNote(c.bias)}. Bias missed in ${num(s.repeats - s.rejected)} of ${num(s.repeats)} experiments. Power: ${share(s.rate)}.`;
    const theory = s.theory == null ? '' : ` Exact value: ${share(s.fair ? s.theory : 1 - s.theory)}.`;
    return `<div class="run"><p class="verdict">${head}</p>${text}${theory}<br><span class="soft">${c.object === 'coin' ? 'Coin' : 'Die'}, ${num(s.n)} trials each, significance level ${s.alpha}, seed ${c.seed}</span>
      <div class="links"><button class="link" data-delete="check:${c.id}">Delete</button></div></div>`;
  }).join('');
}

// ---------- controls ----------
const fields = {
  many: numberField($('many'), { name: 'At once', min: 1, max: 100, onChange: labelThrow }),
  n: numberField($('n'), { name: 'Number of times', min: 1, max: 1000000 }),
  seed: numberField($('seed'), { name: 'Seed', min: 0, max: 1000000000 }),
  p: numberField($('p'), { name: 'Probability', min: .01, max: .99, whole: false, onChange: flagBias }),
  height: numberField($('height'), { name: 'Drop height', min: 1, max: 500, whole: false }),
  en: numberField($('en'), { name: 'Trials', min: 10, max: 2000 }),
  er: numberField($('er'), { name: 'Experiments', min: 100, max: 10000 }),
  es: numberField($('es'), { name: 'Seed', min: 0, max: 1000000000 }),
};

function openTab(id) {
  document.querySelectorAll('[data-tab]').forEach(b => { b.setAttribute('aria-selected', b.dataset.tab === id); b.tabIndex = b.dataset.tab === id ? 0 : -1; });
  document.querySelectorAll('.tab').forEach(t => { t.hidden = t.id !== id; });
  if (id === 'results') guard(drawResults)();
}
function labelThrow() {
  const n = fields?.many.peek() ?? 1;
  $('throw').textContent = object === 'coin' ? (n > 1 ? `Toss ${n} coins` : 'Toss coin') : (n > 1 ? `Throw ${n} dice` : 'Throw die');
}
function flagBias() {
  const biased = $('fair').value === 'biased', p = fields?.p.peek();
  $('bias').hidden = !biased;
  $('bias-flag').hidden = !biased;
  const fair = p !== null && p !== undefined && Math.abs(p - 1 / SIDES[object].length) <= 1e-5;       // same rule as NEAR_FAIR in stats.py
  $('bias-flag').textContent = fair ? `P(${name($('side').value)}) = ${p} counts as fair` : `Biased on purpose: P(${name($('side').value)}) = ${p ?? '?'}`;
}
function showStart(side) {
  $('start-side').hidden = !side;
  if (side) $('start-side').textContent = `${object === 'coin' ? name(side) : `Face ${side}`} is facing you. This is saved, but it does not affect the result.`;
}
function choose(o) {
  if (busy) return;
  object = o;
  document.querySelectorAll('[data-object]').forEach(b => b.setAttribute('aria-pressed', b.dataset.object === o));
  $('many-label').textContent = o === 'coin' ? 'Coins at once' : 'Dice at once';
  $('side').innerHTML = SIDES[o].map(s => `<option value="${s}">${name(s)}</option>`).join('');
  if (o === 'die') $('side').value = '6';
  fields.p.set(o === 'coin' ? .6 : .25);
  labelThrow(); flagBias(); showStart(null);
  $('result').className = ''; lastRain = '';
  stage?.show(o);
}
// Disabling or redrawing a button drops the keyboard focus. Returns a function that puts it back.
function keepFocus() {
  const el = document.activeElement, real = el?.dataset?.real;
  return () => {
    if (document.activeElement && document.activeElement !== document.body) return;                  // already moved on
    (real ? document.querySelector(`[data-real="${real}"]`) : el)?.focus({ preventScroll: true });
  };
}
let refocus = () => {};
function setBusy(on) {
  if (on) refocus = keepFocus();
  busy = on;
  document.querySelector('.theatre').classList.toggle('busy', on);
  for (const b of [$('throw'), $('many'), $('simulate').querySelector('button'), ...document.querySelectorAll('[data-object]')]) b.disabled = on;
  if (!on) refocus();
}
function summary(results) {
  if (results.length === 1) return name(results);
  const count = s => [...results].filter(r => r === s).length;
  return object === 'coin' ? `${count('H')} heads, ${count('T')} tails` : `${results.length} dice, total ${[...results].reduce((a, r) => a + Number(r), 0)}`;
}

$('throw-form').onsubmit = guard(async () => {
  if (busy) return;
  const count = fields.many.get(), bias = setBias(), film = $('cinematic').checked, theatre = document.querySelector('.theatre');
  setBusy(true);
  $('result').className = ''; $('tip').hidden = true; lastRain = '';
  try {
    stage?.sound($('sound').checked);
    const start = count === 1 && stage ? stage.facing() : null;
    const { results } = await api('/api/throw', { object, count, bias, start });
    showStart(null);
    live = { object, results, landed: new Set(), phase: 'In the air', start };
    drawLive();
    if (stage) {
      const told = { onBounce() { live.phase = 'Bouncing'; drawLive(); }, onLand(i) { live.landed.add(i); live.phase = 'Landed'; drawLive(i); } };
      theatre.classList.toggle('filming', film);
      try { await (count > 1 ? stage.rain(results, film, told) : stage.throwTo(results, film, told)); }
      catch (e) {                                                      // the results are saved, so carry on without the film
        console.error(e); stage.recover();
        $('message').textContent = 'The animation could not be shown. The results below are correct and saved.';
      }
    }
    lastRain = count > 1 ? results : '';
    $('result').textContent = summary(results);
    $('result').className = count >= 20 ? 'on many crowd' : count > 1 ? 'on many' : 'on';
  } finally {
    live = null; drawLive();
    theatre.classList.remove('filming'); setBusy(false);
    await refresh();
  }
  if (!$('results').hidden) await drawResults();
});
$('simulate').onsubmit = guard(async () => {
  if (busy) return;
  const body = { object, n: fields.n.get(), seed: $('random').value === 'seed' ? fields.seed.get() : null, bias: setBias() }, b = $('simulate').querySelector('button');
  setBusy(true); b.textContent = 'Working…';
  try {
    const { id } = await api('/api/simulate', body);
    await refresh();
    $('source').value = `${object}:${id}`;
    openTab('results');
  } finally { setBusy(false); b.textContent = 'Simulate'; }
});
$('error-form').onsubmit = guard(async e => {
  const body = { object, n: fields.en.get(), repeats: fields.er.get(), alpha: $('ea').value, seed: fields.es.get(), bias: setBias() }, b = e.target.querySelector('button');
  const refocus = keepFocus();
  b.disabled = true; b.textContent = 'Running…';
  try { await api('/api/errors', body); await refresh(); }
  finally { b.disabled = false; b.textContent = 'Run experiments'; refocus(); }
});
$('random').onchange = () => { $('seed-label').hidden = $('random').value !== 'seed'; };
$('fair').onchange = $('side').onchange = flagBias;
$('source').onchange = $('alpha').onchange = guard(drawResults);
$('real-object').onchange = drawReal;
// Back to one after many: show the single coin or die again, so it can be turned to a starting side
$('many').addEventListener('blur', () => {
  if (!busy && lastRain && fields.many.peek() === 1) { stage?.single(); $('result').className = ''; lastRain = ''; $('tip').hidden = true; }
});
document.querySelector('nav').addEventListener('keydown', e => {
  const tabs = [...document.querySelectorAll('[data-tab]')], i = tabs.indexOf(e.target);
  const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: -1 }[e.key];
  if (i < 0 || to === undefined) return;
  e.preventDefault();
  const tab = tabs.at(to % tabs.length); openTab(tab.dataset.tab); tab.focus();
});
// Light or dark. The page reads the saved choice before it is first drawn, see index.html. The charts use the same
// colour names as the page, so they change with it.
function showTheme() {
  const dark = document.documentElement.dataset.theme === 'dark';
  $('theme').setAttribute('aria-pressed', dark); $('theme').title = dark ? 'Switch to light mode' : 'Switch to dark mode';
}
$('theme').onclick = () => {
  const dark = document.documentElement.dataset.theme !== 'dark';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  try { localStorage.setItem('theme', dark ? 'dark' : 'light'); } catch { /* storage is blocked: the choice lasts until the page closes */ }
  showTheme();
};
showTheme();
$('sound').onchange = () => stage?.sound($('sound').checked);
$('save-charts').onclick = guard(() => saveCharts($('analysis'), `${$('source').value.replace(':', '-') || 'charts'}.png`));
$('archive').onclick = guard(async () => {
  if (busy || !confirm('Put this library aside and start an empty one? The old one is kept as a dated file in the program folder.')) return;
  const { name: file } = await api('/api/archive', {});
  await refresh();
  $('message').textContent = `Started a new library. The old one is saved as ${file}.`;
});

document.addEventListener('click', e => {
  const d = e.target.closest('[data-object],[data-tab],[data-open],[data-delete],[data-real]')?.dataset;
  if (!d) return;
  if (d.object && d.object !== object) choose(d.object);
  if (d.tab) openTab(d.tab);
  if (d.open) { $('source').value = d.open; openTab('results'); }
  if (d.real) guard(() => {
    const trial = { object: $('real-object').value, result: d.real, start: $('real-start').value, height: fields.height.get(), thrower: $('thrower').value };
    return oneTrial(() => api('/api/real', trial));
  })();
  if (d.delete) {
    const [what, id] = d.delete.split(':');
    if (what === 'real') guard(() => oneTrial(() => api('/api/delete', { what, id })))();
    else if (confirm('Delete this from the library? It cannot be undone.')) guard(async () => { await api('/api/delete', { what, id }); await refresh(); })();
  }
});
document.addEventListener('keydown', e => {                            // space tosses, unless you are using a control
  if (e.code !== 'Space' || e.repeat || e.target.closest('input, select, button, a, summary, textarea')) return;
  e.preventDefault(); $('throw-form').requestSubmit();
});

if (matchMedia('(prefers-reduced-motion: reduce)').matches) $('cinematic').checked = false;
try {
  await document.fonts.load('800 40px Archivo');
  stage = await createStage($('stage'), {
    inspect(side) { $('result').className = ''; showStart(side); },
    lost(on) { $('stage-lost').hidden = !on; },
    hover(i, x, y) {
      const tip = $('tip');
      tip.hidden = i < 0 || !lastRain;
      if (tip.hidden) return;
      tip.textContent = `${object === 'coin' ? 'Coin' : 'Die'} ${i + 1}: ${name(lastRain[i])}`;
      tip.style.left = Math.min(innerWidth - 130, x + 14) + 'px'; tip.style.top = Math.max(8, y - 40) + 'px';
    },
  });
} catch (e) { console.error(e); $('message').textContent = '3D graphics are not available in this browser. Everything else still works.'; }
window.stage = stage;                                                  // lets the tests compare what is shown with what was saved
choose('coin');
guard(refresh)();
