// Small SVG charts: share of each result, and the running average.
const W = 428, tip = document.getElementById('tip');
const css = { sim: 'var(--sim)', real: 'var(--real)' };
const short = n => n >= 1e6 ? n / 1e6 + 'M' : n >= 1e4 ? n / 1e3 + 'k' : n.toLocaleString();
const pct = v => (v * 100).toFixed(1) + '%';

export function legend(series) {
  return `<div class="legend">${series.map(s => `<span><i style="background:${css[s.key]}"></i>${s.name}</span>`).join('')}<span><i class="dash"></i>Expected if fair</span></div>`;
}

export function bars(sides, names, series) {
  const H = 210, L = 38, B = 24, T = 18, fair = 1 / sides.length;
  const top = Math.max(fair, ...series.flatMap(s => s.shares)) * 1.12;
  const y = v => T + (H - T - B) * (1 - v / top), slot = (W - L) / sides.length;
  const bw = Math.min(46, (slot - 14) / series.length - 2), step = top > .4 ? .2 : top > .2 ? .1 : .05;
  let out = '';
  for (let v = 0; v < top; v += step) out += `<line x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="var(--rule)"/><text x="${L - 7}" y="${y(v) + 4}" text-anchor="end">${Math.round(v * 100)}%</text>`;
  sides.forEach((_, i) => {
    const x0 = L + slot * i + (slot - series.length * (bw + 2) + 2) / 2;
    series.forEach((s, j) => {
      const v = s.shares[i], x = x0 + j * (bw + 2), h = y(0) - y(v), r = Math.min(4, h);
      if (h > 0) out += `<path d="M${x},${y(0)}v${-(h - r)}q0,${-r} ${r},${-r}h${bw - 2 * r}q${r},0 ${r},${r}v${h - r}z" fill="${css[s.key]}"/>`;
      if (sides.length === 2 || series.length === 1) out += `<text class="v" x="${x + bw / 2}" y="${y(Math.max(v, fair)) - 7}" text-anchor="middle">${pct(v)}</text>`;
      out += `<rect x="${x - 1}" y="${T}" width="${bw + 2}" height="${H - T - B}" fill="transparent" data-tip="${names[i]}, ${s.name.toLowerCase()}\n${s.counts[i].toLocaleString()} of ${s.n.toLocaleString()} (${pct(v)})"/>`;
    });
    out += `<text class="v" x="${L + slot * (i + .5)}" y="${H - 6}" text-anchor="middle">${names[i]}</text>`;
  });
  out += `<line x1="${L}" x2="${W}" y1="${y(fair)}" y2="${y(fair)}" stroke="var(--ink)" stroke-width="2" stroke-dasharray="6 5" pointer-events="none"/>`;
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Share of each result">${out}</svg>`;
}

export function lines(box, series, lo, hi, fair, label) {
  const H = 200, L = 38, B = 38, T = 10, most = Math.max(10, ...series.map(s => s.n));
  const x = n => L + (W - L - 6) * Math.log10(n) / Math.log10(most), y = v => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
  let out = '';
  for (let v = lo; v <= hi + 1e-9; v += (hi - lo) / 5) out += `<line x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="var(--rule)"/><text x="${L - 7}" y="${y(v) + 4}" text-anchor="end">${+v.toFixed(1)}</text>`;
  for (let n = 1; n <= most; n *= 10) out += `<text x="${x(n)}" y="${H - 20}" text-anchor="${n === most ? 'end' : 'middle'}">${short(n)}</text>`;
  out += `<text x="${(L + W) / 2}" y="${H - 3}" text-anchor="middle">Number of trials (log scale)</text>`;
  out += `<line x1="${L}" x2="${W}" y1="${y(fair)}" y2="${y(fair)}" stroke="var(--ink)" stroke-width="2" stroke-dasharray="6 5"/>`;
  for (const s of series) out += `<polyline points="${s.running.map(([n, v]) => x(n).toFixed(1) + ',' + y(v).toFixed(1)).join(' ')}" fill="none" stroke="${css[s.key]}" stroke-width="2" stroke-linejoin="round"/>`;
  out += `<line class="cross" y1="${T}" y2="${H - B}" stroke="var(--soft)" visibility="hidden"/><rect class="area" x="${L}" y="${T}" width="${W - L}" height="${H - T - B}" fill="transparent"/>`;
  box.innerHTML = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${label}">${out}</svg>`;
  const svg = box.firstChild, cross = svg.querySelector('.cross'), area = svg.querySelector('.area');
  area.onpointermove = e => {
    const r = svg.getBoundingClientRect(), px = (e.clientX - r.left) / r.width * W;
    const n = Math.max(1, Math.round(10 ** ((px - L) / (W - L - 6) * Math.log10(most))));
    cross.setAttribute('x1', px); cross.setAttribute('x2', px); cross.setAttribute('visibility', 'visible');
    const rows = series.filter(s => n <= s.n).map(s => `${s.name}: ${s.running.reduce((a, b) => Math.abs(b[0] - n) < Math.abs(a[0] - n) ? b : a)[1].toFixed(3)}`);
    showTip(e, `After about ${n.toLocaleString()} trials\n${rows.join('\n')}`);
  };
  area.onpointerleave = () => { cross.setAttribute('visibility', 'hidden'); tip.hidden = true; };
}

function showTip(e, text) {
  tip.textContent = text; tip.hidden = false;
  tip.style.left = Math.min(innerWidth - tip.offsetWidth - 8, e.clientX + 12) + 'px';
  tip.style.top = Math.max(8, e.clientY - tip.offsetHeight - 10) + 'px';
}
document.addEventListener('pointermove', e => {
  const t = e.target.dataset?.tip;
  if (t) showTip(e, t); else if (!e.target.closest?.('.area, #stage')) tip.hidden = true;
});

// All charts on the page as one PNG, for a report
export async function saveCharts(box, filename) {
  const charts = [...box.querySelectorAll('svg.chart')];
  if (!charts.length) throw new Error('Open some results first. Then the charts can be saved.');
  const look = getComputedStyle(document.documentElement), scale = 3, pad = 24, head = 44;
  const colour = text => text.replace(/var\((--[\w-]+)\)/g, (_, n) => look.getPropertyValue(n).trim());
  const [paper, ink] = [colour('var(--card)'), colour('var(--ink)')];                                  // light or dark, as on the page
  const heights = charts.map(c => c.viewBox.baseVal.height + head), c = document.createElement('canvas');
  c.width = (W + pad * 2) * scale; c.height = (heights.reduce((a, b) => a + b, 0) + pad * 2) * scale;
  const g = c.getContext('2d');
  g.scale(scale, scale); g.fillStyle = paper; g.fillRect(0, 0, c.width, c.height);
  let y = pad;
  for (const [i, svg] of charts.entries()) {
    const copy = svg.cloneNode(true), h = svg.viewBox.baseVal.height;
    copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg'); copy.setAttribute('width', W * scale); copy.setAttribute('height', h * scale);
    copy.insertAdjacentHTML('afterbegin', '<style>text{font:12px sans-serif;fill:var(--soft)}.v{fill:var(--ink)}</style>');
    const picture = new Image();
    picture.src = 'data:image/svg+xml,' + encodeURIComponent(colour(new XMLSerializer().serializeToString(copy)));
    await picture.decode();
    g.fillStyle = ink; g.font = '600 15px sans-serif'; g.fillText(svg.getAttribute('aria-label'), pad, y + 14);
    let x = pad;
    g.font = '12px sans-serif';
    for (const [name, col] of legendOf(svg)) { g.fillStyle = col; g.fillRect(x, y + 24, 10, 10); g.fillStyle = ink; g.fillText(name, x + 15, y + 33); x += g.measureText(name).width + 34; }
    g.strokeStyle = g.fillStyle = ink; g.lineWidth = 2; g.setLineDash([6, 3]); g.beginPath(); g.moveTo(x, y + 29); g.lineTo(x + 24, y + 29); g.stroke(); g.fillText('Expected if fair', x + 30, y + 33);
    g.drawImage(picture, pad, y + head - 4, W, h);
    y += heights[i];
  }
  function legendOf(svg) {
    const box = svg.closest('[data-legend]') || svg.parentElement;
    return JSON.parse(box.dataset.legend || '[]').map(([n, k]) => [n, look.getPropertyValue(k).trim()]);
  }
  const link = document.createElement('a');
  link.href = c.toDataURL('image/png'); link.download = filename; link.click();
}
