// Landing sounds, made in the browser so no audio files are needed.
const rand = (a, b) => a + Math.random() * (b - a);
let audio, on = false;                                                 // one AudioContext for the whole visit
export function clink(object, strength) {
  if (!audio || !on) return;
  const t = audio.currentTime, out = audio.createGain();
  out.gain.value = Math.min(1, strength) * .32;
  out.connect(audio.destination);
  if (object === 'coin') {
    [2380, 3910, 5270, 7460, 9120].forEach((f, i) => {
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = f * rand(.99, 1.01);
      g.gain.setValueAtTime(.5 / (i + 1), t);
      g.gain.exponentialRampToValueAtTime(.0001, t + 1.1 / (i * .5 + 1));
      o.connect(g).connect(out); o.start(t); o.stop(t + 1.2);
    });
  }
  const n = audio.createBufferSource(), b = audio.createBuffer(1, 4800, audio.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (object === 'coin' ? 220 : 620));
  const f = audio.createBiquadFilter();
  f.type = 'bandpass'; f.frequency.value = object === 'coin' ? 3200 : 620; f.Q.value = .8;
  n.buffer = b; n.connect(f).connect(out); n.start(t);
}

export function soundOn(wanted) {                                      // browsers allow sound only after a click
  on = wanted;
  if (on && !audio) audio = new AudioContext();
  if (on) audio.resume(); else audio?.suspend();
}
