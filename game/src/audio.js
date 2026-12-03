// audio.js — Synthesised race audio for Apex Foundry v3 (Web Audio, no files).
//
// Engine hum follows RPM, tyres screech while drifting, a metallic scrape
// plays on contact, and the start lights beep. v3 adds a light procedural
// soundtrack: a filtered bassline plus a rhythmic pulse at ~128 BPM, kept
// low under the engine and ducked at the start and the finish. Everything
// is generated with oscillators and filtered noise, so the game loads zero
// audio assets. The noise buffer is filled by a seeded LCG (deterministic),
// and the whole module can be switched off for screenshot mode (?shot=),
// where headless runs must stay at zero console errors.

export function createRaceAudio() {
  const audio = {
    ctx: null, master: null, engine: null, engineGain: null, engineOsc2: null,
    noise: null, noiseGain: null, noiseFilter: null,
    musicGain: null, musicNext: 0, musicStep: 0,
    muted: false, started: false, enabled: true,
  };

  // 128 BPM, 8th-note steps, two bars: A1 / C2 / G1 / E2 / D2 walk.
  const BPM = 128;
  const STEP_DUR = 60 / BPM / 2;
  const BASSLINE = [55, 0, 55, 0, 65.41, 0, 49, 0, 55, 0, 55, 0, 82.41, 0, 73.42, 0];

  function ensure() {
    if (!audio.enabled) return false;
    if (audio.ctx) {
      if (audio.ctx.state === 'suspended') audio.ctx.resume().catch(() => {});
      return true;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      const ctx = new AC();
      audio.ctx = ctx;
      audio.master = ctx.createGain();
      audio.master.gain.value = 0.5;
      audio.master.connect(ctx.destination);
      // Music bus: quiet, ducked at start/finish.
      audio.musicGain = ctx.createGain();
      audio.musicGain.gain.value = 0.5;
      audio.musicGain.connect(audio.master);
      audio.musicNext = ctx.currentTime + 0.1;
      audio.musicStep = 0;
      // Engine: two detuned saws through a lowpass.
      audio.engineGain = ctx.createGain();
      audio.engineGain.gain.value = 0;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 900;
      audio.engine = ctx.createOscillator();
      audio.engine.type = 'sawtooth';
      audio.engine.frequency.value = 70;
      audio.engineOsc2 = ctx.createOscillator();
      audio.engineOsc2.type = 'square';
      audio.engineOsc2.frequency.value = 35;
      const g2 = ctx.createGain();
      g2.gain.value = 0.4;
      audio.engine.connect(filter);
      audio.engineOsc2.connect(g2);
      g2.connect(filter);
      filter.connect(audio.engineGain);
      audio.engineGain.connect(audio.master);
      audio.engine.start();
      audio.engineOsc2.start();
      // Tyre / wind noise: looped noise buffer through a bandpass. The
      // buffer is filled by a seeded LCG so it is identical every run.
      const len = ctx.sampleRate;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      let s = 1234567;
      for (let i = 0; i < len; i++) {
        s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
        data[i] = s / 1073741824 - 1;
      }
      audio.noise = ctx.createBufferSource();
      audio.noise.buffer = buf;
      audio.noise.loop = true;
      audio.noiseFilter = ctx.createBiquadFilter();
      audio.noiseFilter.type = 'bandpass';
      audio.noiseFilter.frequency.value = 800;
      audio.noiseFilter.Q.value = 1.2;
      audio.noiseGain = ctx.createGain();
      audio.noiseGain.gain.value = 0;
      audio.noise.connect(audio.noiseFilter);
      audio.noiseFilter.connect(audio.noiseGain);
      audio.noiseGain.connect(audio.master);
      audio.noise.start();
      audio.started = true;
      return true;
    } catch {
      return false;
    }
  }

  audio.unlock = () => ensure();

  // Screenshot mode (?shot=) disables audio entirely: no AudioContext, no
  // scheduled notes, zero chance of a headless console error.
  audio.setEnabled = (on) => { audio.enabled = !!on; };

  audio.setMuted = (m) => {
    audio.muted = m;
    if (audio.master) audio.master.gain.value = m ? 0 : 0.5;
  };

  // One scheduled bass note + beat pulse, both quiet.
  function scheduleMusicStep(ctx, step, when) {
    const freq = BASSLINE[step % BASSLINE.length];
    if (freq) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = freq;
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 320;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.055, when);
      g.gain.exponentialRampToValueAtTime(0.001, when + STEP_DUR * 0.95);
      osc.connect(f); f.connect(g); g.connect(audio.musicGain);
      osc.start(when);
      osc.stop(when + STEP_DUR);
    }
    if (step % 2 === 0) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = 1250;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.02, when);
      g.gain.exponentialRampToValueAtTime(0.001, when + 0.05);
      osc.connect(g); g.connect(audio.musicGain);
      osc.start(when);
      osc.stop(when + 0.06);
    }
  }

  // Called every frame while racing. `phase` is 'countdown' | 'racing' |
  // 'finished' and ducks the music at the start and the finish.
  audio.update = (speed01, drifting, offTrack, boosting, phase) => {
    if (!audio.ctx || audio.muted || !audio.enabled) return;
    const ctx = audio.ctx;
    const t = ctx.currentTime;
    const rpm = 55 + speed01 * 165 + (boosting ? 30 : 0);
    audio.engine.frequency.setTargetAtTime(rpm, t, 0.05);
    audio.engineOsc2.frequency.setTargetAtTime(rpm * 0.5, t, 0.05);
    audio.engineGain.gain.setTargetAtTime(0.05 + speed01 * 0.075, t, 0.08);
    const screech = drifting ? 0.11 : offTrack ? 0.05 : 0;
    audio.noiseGain.gain.setTargetAtTime(screech, t, 0.06);
    audio.noiseFilter.frequency.setTargetAtTime(drifting ? 1400 : 500, t, 0.1);
    // Music scheduler: keep ~0.15 s of notes queued ahead.
    const duck = phase === 'countdown' || phase === 'finished' ? 0.22 : 0.5;
    audio.musicGain.gain.setTargetAtTime(duck, t, 0.2);
    while (audio.musicNext < t + 0.15) {
      try {
        scheduleMusicStep(ctx, audio.musicStep, Math.max(audio.musicNext, t));
      } catch { /* a failed note never breaks the race */ }
      audio.musicNext += STEP_DUR;
      audio.musicStep++;
    }
  };

  audio.beep = (freq, dur = 0.12, vol = 0.2) => {
    if (!ensure() || audio.muted) return;
    const ctx = audio.ctx;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    g.gain.setValueAtTime(vol, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
    osc.connect(g);
    g.connect(audio.master);
    osc.start();
    osc.stop(ctx.currentTime + dur);
  };

  audio.scrape = () => {
    if (!ensure() || audio.muted) return;
    const ctx = audio.ctx;
    const dur = 0.18;
    const src = ctx.createBufferSource();
    src.buffer = audio.noise.buffer;
    const f = ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = 2400;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.25, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
    src.connect(f); f.connect(g); g.connect(audio.master);
    src.start();
    src.stop(ctx.currentTime + dur);
  };

  audio.fanfare = () => {
    if (!ensure() || audio.muted) return;
    [523, 659, 784, 1046].forEach((f, i) => {
      setTimeout(() => audio.beep(f, 0.22, 0.22), i * 130);
    });
  };

  return audio;
}
