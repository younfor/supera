// SuperA · Flight lines. Original instrumental, 20 bars of 4/4 at 120 BPM.
// node score.cjs path.wav  —  offline, deterministic, no samples or plug-ins.
const { writeFileSync } = require('node:fs');

if (!process.argv[2]) {
  console.error('Usage: node score.cjs path.wav');
  process.exit(1);
}

const rate = 48000;
const beat = 60 / 120;
const length = 20 * 4 * beat * rate;
const track = () => new Float32Array(length);
const left = track(), right = track(), room = track(), echo = track(), drum = track();
const duck = track().fill(1);
const start = beats => Math.round(beats * beat * rate);
const tau = Math.PI * 2;
const { sin, exp, min, max } = Math;
let seed = 1729;
function noise() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2147483648 - 1;
}
function hz(name) {
  const [, note, flat, octave] = name.match(/^([A-G])(b?)(\d)$/);
  const key = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[note] - (flat ? 1 : 0);
  return 440 * 2 ** ((key + 12 * (Number(octave) + 1) - 69) / 12);
}

// The score is in quarter notes. Envelopes and room times use seconds.
function voice(at, seconds, gain, pan, send, delay, sample) {
  const first = start(at);
  const count = min(length - first, Math.ceil(seconds * rate));
  const l = gain * Math.sqrt(1 - pan), r = gain * Math.sqrt(1 + pan);
  for (let j = 0; j < count; j++) {
    const i = first + j, x = sample(j / rate);
    left[i] += l * x;
    right[i] += r * x;
    room[i] += send * gain * x;
    echo[i] += delay * gain * x;
  }
}

// A rounded electric piano with a short, slightly inharmonic tine attack.
function key(at, note, beats, gain, pan, lead = false) {
  const w = hz(note) * tau, hold = beats * beat;
  const decay = lead ? 2.5 : 1.6;
  voice(at, hold + 1.1, gain, pan, .34, lead ? .22 : .015, t => {
    const p = t * w;
    const attack = 1 - exp(-t * (lead ? 300 : 145));
    const release = exp(-t * decay - max(0, t - hold) * 8);
    const tine = exp(-t * 8) * sin(2.006 * p);
    return attack * release * (
      sin(p + (lead ? .56 : .26) * tine) + .24 * sin(p * .997) +
      .2 * sin(2 * p) + .09 * exp(-t * 13) * sin(3.98 * p)
    );
  });
}

// Each side breathes independently. The interval between the two oscillators
// narrows as the chord settles, leaving the middle clear for the piano.
function air(at, note, beats, gain, pan) {
  const w = hz(note) * tau, hold = beats * beat;
  voice(at, hold + 2.1, gain, pan, .46, 0, t => {
    const p = w * t, shift = .75 * sin(t * 3 + pan) + .56 * (1 - exp(-t * 5));
    const env = (1 - exp(-t * 4)) * exp(-max(t - hold, 0) * 3.2);
    return env * (sin(p + shift) + .44 * sin(p * 1.003 - shift) + .24 * sin(2 * p - shift));
  });
}

function bass(at, note, beats, gain) {
  const w = tau * hz(note), hold = beats * beat;
  voice(at, hold + .26, gain, 0, 0, 0, t => {
    const p = w * t + .24 * (1 - exp(-t * 55));
    const env = (1 - exp(-t * 85)) * exp(-t * 1.3 - max(0, t - hold) * 24);
    return env * (sin(p) + .33 * sin(2 * p) + .18 * sin(3 * p) * exp(-t * 5));
  });
}

function kick(at, gain) {
  const first = start(at);
  for (let n = 0; n < rate * .48 && first + n < length; n++) {
    const t = n / rate, i = first + n;
    const p = tau * (49 * t + 1.9 * (1 - exp(-55 * t)));
    const env = (1 - exp(-t * 480)) * exp(-t * 14);
    drum[i] += gain * env * (sin(p) + .1 * sin(2 * p));
    duck[i] = min(duck[i], 1 - .19 * env);
  }
}
function shaker(at, gain, pan) {
  let low = 0, high = 0;
  voice(at, .17, gain, pan, .23, 0, t => {
    const x = noise();
    low += .32 * (x - low);
    high += .71 * (x - high);
    return (high - low) * (1 - exp(-t * 210)) * exp(-t * 33);
  });
}
function knock(at, gain) {
  let tone = 0;
  voice(at, .22, gain, -.12, .45, .06, t => {
    tone += .42 * (noise() - tone);
    const tap = sin(tau * 356 * t) + .68 * sin(tau * 527 * t);
    return (1 - exp(-t * 800)) * (tone * exp(-t * 25) + .4 * tap * exp(-t * 48));
  });
}

// Narrow bands of filtered air travel between the speakers as the windows move.
function sweep(at, beats, gain, direction = 1) {
  const seconds = beats * beat;
  for (const side of [-1, 1]) {
    let a = 0, b = 0;
    voice(at, seconds, gain, side * direction * .85, .45, .08, t => {
      const u = t / seconds, env = sin(Math.PI * u) ** 2;
      const focus = .018 + .21 * u ** 3;
      a += focus * (noise() - a);
      b += .28 * focus * (a - b);
      return (a - b) * env * (1 + side * (u - .5) * 1.6);
    });
  }
}

// Chord changes are placed independently of the downbeat for the 7 s landing.
//    beat, duration, bass note, keyboard voicing, strength
const harmony = [
  [ 0, 4, 'Eb2', 'G3 Bb3 D4 F4',     .74],  // The mark takes shape
  [ 4, 4, 'F2',  'A3 C4 D4 G4',      .83],
  [ 8, 4, 'D2',  'F3 A3 C4 F4',      .92],  // Composer
  [12, 2, 'C2',  'G3 Bb3 D4 Eb4',    .72],
  [14, 2, 'Bb1', 'F3 A3 C4 D4',     1.08],  // Routed
  [16, 4, 'A1',  'F3 A3 C4 D4',      .83],
  [20, 4, 'G1',  'F3 Bb3 D4 A4',    1.02],  // Follow
  [24, 4, 'Eb2', 'G3 Bb3 D4 F4',     .92],
  [28, 4, 'C2',  'G3 Bb3 D4 Eb4',   1.03],  // Overview
  [32, 4, 'D2',  'F3 A3 C4 F4',      .95],
  [36, 4, 'F1',  'G3 Bb3 C4 F4',    1.02],
  [40, 4, 'G1',  'F3 Bb3 D4 A4',     .82],  // Terminal
  [44, 4, 'F1',  'F3 A3 C4 D4',      .74],
  [48, 4, 'Eb2', 'G3 Bb3 D4 F4',     .88],
  [52, 4, 'D2',  'F3 Bb3 C4 F4',     .94],  // Approval and outputs
  [56, 4, 'C2',  'G3 Bb3 D4 Eb4',    .91],
  [60, 4, 'D2',  'F3 A3 C4 F4',     1.04],  // Devices
  [64, 4, 'Eb2', 'G3 Bb3 D4 F4',    1.06],
  [68, 4, 'F1',  'G3 A3 C4 F4',      .86],  // Fold in
  [72, 5, 'Bb1', 'F3 Bb3 C4 D4 G4', 1.04],  // End title
];
for (const [at, beats, root, notes, strength] of harmony) {
  const dark = at >= 40 && at < 52;
  const chord = notes.split(' ');
  const roll = at < 8 || at >= 68 ? .085 : .024;
  chord.forEach((note, i) => {
    const pan = [-.69, .49, -.29, .72, -.54][i];
    air(at, note, beats - .55, (dark ? .012 : .024) * strength, -pan);
    key(at + i * roll, note, beats * .72, .066 * strength, pan);
  });
  bass(at, root, at < 8 || at >= 68 ? 3.5 : 1.27, .205 * strength);
  if (beats === 4 && at >= 8 && at < 68) {
    bass(at + (dark ? 1.5 : 2), root, 1.08, .144 * strength);
    if (dark || at === 28 || at === 60) bass(at + 3, root, .55, .11);
    const answer = at % 8 ? [2, 1] : [1, 3];
    key(at + 1.51, chord[answer[0]], .66, .06, .37);
    key(at + (dark ? 2.75 : 2.52), chord[answer[1]], .8, .05, -.37);
  }
}

// One small motif changes register, rests and instrumentation across the film.
// Each phrase is anchored to an edit, with offsets in beats, not seconds.
function phrase(at, notes, gain = 1) {
  notes.forEach(([offset, name, strength, hold = 1.5], i) => {
    key(at + offset, name, hold, .132 * gain * strength, i % 2 ? .22 : -.18, true);
  });
}
phrase(0,  [[.08,'F4',.84], [1.5,'Bb4',.92], [2.5,'D5',.89], [3.53,'C5',.5]]);
phrase(4,  [[.5,'A4',.78], [2.5,'G4',.56], [3.25,'F4',.47]]);
phrase(8,  [[.5,'A4',.82], [1.54,'C5',.68], [3,'G4',.6]]);
phrase(12, [[1,'G4',.55,.4], [1.36,'Bb4',.64,.5], [1.7,'C5',.6,.4], [2,'D5',1.08,2]]);
phrase(16, [[.5,'C5',.79], [2,'A4',.67], [3.55,'F4',.49]]);
phrase(20, [[0,'Bb4',.93], [1.51,'D5',.81], [3,'A4',.76], [3.53,'G4',.5]]);
phrase(24, [[0,'F4',.66], [1.52,'Bb4',.86], [2.54,'D5',.78]]);
phrase(28, [[0,'Eb5',.91], [2,'D5',.59], [2.55,'C5',.71], [3.5,'Bb4',.56]]);
phrase(32, [[.52,'A4',.89], [2.55,'C5',.82], [3,'D5',.56]]);
phrase(36, [[0,'G4',.82], [1.55,'C5',.64], [2.5,'A4',.68]]);
phrase(40, [[0,'D4',.93], [1.5,'G4',.59], [3,'Bb4',.62]], .86);
phrase(44, [[0,'A4',.76], [2.53,'F4',.68]], .84);
phrase(48, [[.51,'G4',.69], [1.52,'Bb4',.76], [3,'C5',.62]]);
phrase(52, [[0,'D5',.99], [1.53,'F4',.64], [2.52,'Bb4',.82]]);
phrase(56, [[0,'G4',.86], [1,'C5',.73], [2.52,'D5',.63], [3,'Eb5',.67]]);
phrase(60, [[0,'F5',.86], [1.5,'D5',.78], [2.5,'C5',.74], [3.56,'A4',.54]]);
phrase(64, [[0,'Bb4',.94], [1.51,'D5',.83], [2.5,'F5',.82]]);
phrase(68, [[0,'C5',.83], [1,'A4',.58], [2,'G4',.72]]);
phrase(72, [[0,'F4',.85], [.75,'Bb4',.89], [1.5,'D5',.97,2.5]]);

// Soft half-time groove. The typing and terminal passages get shorter gaps.
for (let at = 8; at < 68; at += 4) {
  const dark = at >= 40 && at < 52;
  const gain = at < 20 ? .68 : dark ? 1 : .86;
  kick(at, .29 * gain);
  if (at === 12) continue;
  if (dark || at % 8 === 4) kick(at + 1.5, .18 * gain);
  if (at % 8 === 0) kick(at + 3, .19 * gain);
  knock(at + 2.014, .205 * gain);
  for (let i = 0; i < 4; i++) {
    shaker(at + i + .53, (i % 2 ? .106 : .082) * gain, i % 2 ? .46 : -.42);
    if (dark || (i === 3 && at % 8)) shaker(at + i + .764, .047 * gain, -.27);
  }
}
kick(14, .31);
kick(68, .2);
kick(72, .24);
sweep(0, 5, .093);
sweep(12.81, 1.55, .225);
sweep(18.7, 1.79, .14, -1);
sweep(26.2, 2.6, .12);
sweep(38.7, 1.7, .165, -1);
sweep(50.49, 2.35, .106);
sweep(58.28, 2.42, .13);
sweep(66.9, 1.86, .1, -1);
sweep(69.25, 3.48, .165);

// Dotted-eighth reflections alternate between sides and feed the room.
for (const [time, gain, pan] of [[.75,1,-.52], [1.5,.56,.64], [2.25,.28,-.6]]) {
  const d = start(time);
  for (let i = d; i < length; i++) {
    const x = echo[i - d] * gain;
    left[i] += x * (1 - pan);
    right[i] += x * (1 + pan);
    room[i] += x * .5;
  }
}

// Four unequal, damped delay lines with orthogonal feedback. Sum and difference
// taps let the tails spread out while keeping the fundamental in the centre.
const delays = [1499, 2017, 2593, 3163].map(n => new Float32Array(n));
let a = 0, b = 0, c = 0, d = 0;
for (let i = 0; i < length; i++) {
  const [A, B, C, D] = delays;
  const ia = i % A.length, ib = i % B.length, ic = i % C.length, id = i % D.length;
  a += .42 * (A[ia] - a);
  b += .42 * (B[ib] - b);
  c += .42 * (C[ic] - c);
  d += .42 * (D[id] - d);
  const x = room[i] * .5;
  A[ia] = x + .407 * (a + b + c + d);
  B[ib] = x + .407 * (a - b + c - d);
  C[ic] = -x + .407 * (a + b - c - d);
  D[id] = x + .407 * (a - b - c + d);
  left[i] += .48 * (a + b + c + d);
  right[i] += .48 * (a - b - c + d);
}

// Remove subsonics, round transients, then leave headroom for the AAC encode.
let peak = 0;
for (const channel of [left, right]) {
  let low = 0;
  for (let i = 0; i < length; i++) {
    const x = channel[i] * duck[i] + drum[i];
    low += .0026 * (x - low);
    const fade = min(1, i / (.01 * rate), (length - 1 - i) / (1.65 * rate));
    channel[i] = Math.tanh((x - low) * 1.5) * fade ** 2;
    peak = max(peak, Math.abs(channel[i]));
  }
}

const wav = Buffer.alloc(44 + length * 4);
wav.write('RIFF', 0);
wav.writeUInt32LE(wav.length - 8, 4);
wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(2, 22);
wav.writeUInt32LE(rate, 24);
wav.writeUInt32LE(rate * 4, 28);
wav.writeUInt16LE(4, 32);
wav.writeUInt16LE(16, 34);
wav.write('data', 36);
wav.writeUInt32LE(length * 4, 40);
const level = 32767 * .78 / peak;
for (let i = 0; i < length; i++) {
  wav.writeInt16LE(Math.round(left[i] * level), 44 + i * 4);
  wav.writeInt16LE(Math.round(right[i] * level), 46 + i * 4);
}
writeFileSync(process.argv[2], wav);
