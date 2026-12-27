// The sounds are made here instead of being loaded. Nothing starts before the player has touched something.
let context = null, output = null, noise = null, volume = 0.8;

export function setVolume(v) {
  volume = v;
  if (output) output.gain.value = v * v;
}

export function wake() {
  if (!volume) return;
  if (!context) {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    context = new Audio();
    output = context.createGain();
    output.connect(context.destination);
    setVolume(volume);
    noise = context.createBuffer(1, context.sampleRate, context.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (context.state === 'suspended') context.resume().catch(() => {}); // the page may be left before
}

export function rest() { if (context && context.state === 'running') context.suspend(); }

function envelope(at, length, level) {
  const g = context.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.linearRampToValueAtTime(level, at + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, at + length);
  g.connect(output);
  return g;
}

function tone(type, from, to, delay, length, level) {
  const at = context.currentTime + delay, o = context.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(from, at);
  if (to !== from) o.frequency.exponentialRampToValueAtTime(to, at + length);
  o.connect(envelope(at, length, level));
  o.start(at);
  o.stop(at + length);
}

function hiss(filter, from, to, delay, length, level) {
  const at = context.currentTime + delay, s = context.createBufferSource(), f = context.createBiquadFilter();
  s.buffer = noise;
  f.type = filter;
  f.frequency.setValueAtTime(from, at);
  f.frequency.exponentialRampToValueAtTime(to, at + length);
  s.connect(f);
  f.connect(envelope(at, length, level));
  s.start(at);
  s.stop(at + length);
}

const SOUNDS = {
  diamond() { tone('sine', 1047, 1047, 0, 0.12, 0.16); tone('sine', 1568, 1568, 0.07, 0.28, 0.16); tone('sine', 3136, 3136, 0.07, 0.15, 0.04); },
  pop() { tone('sine', 520, 180, 0, 0.06, 0.25); },
  blackhole() { tone('sawtooth', 420, 45, 0, 0.45, 0.12); hiss('lowpass', 1800, 120, 0, 0.45, 0.25); },
  boom() { hiss('lowpass', 1400, 60, 0, 0.7, 0.9); tone('sine', 130, 35, 0, 0.5, 0.6); },
  death() { [392, 330, 262, 175].forEach((f, n) => tone('triangle', f, f * 0.94, n * 0.11, 0.2, 0.32)); },
  kill() { tone('square', 700, 90, 0, 0.18, 0.1); hiss('highpass', 900, 3000, 0.02, 0.12, 0.2); },
  complete() { [523, 659, 784, 1047, 1319].forEach((f, n) => { tone('triangle', f, f, n * 0.09, n === 4 ? 0.6 : 0.2, 0.28); tone('sine', f * 2, f * 2, n * 0.09, 0.15, 0.06); }); },
};

let last = {};
export function play(name) {
  if (!context || !volume || context.state !== 'running' || !SOUNDS[name]) return;
  if (context.currentTime - (last[name] || -1) < 0.03) return; // many at once would only be louder
  last[name] = context.currentTime;
  SOUNDS[name]();
}
