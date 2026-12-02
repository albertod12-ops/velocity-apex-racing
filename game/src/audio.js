// audio.js — Synthesised race audio for Apex Foundry (Web Audio, no files).
//
// Engine hum follows RPM, tyres screech while drifting, a metallic scrape
// plays on contact, and the start lights beep. Everything is generated with
// oscillators and filtered noise, so the game loads zero audio assets.

export function createRaceAudio() {
  const audio = {
    ctx: null, master: null, engine: null, engineGain: null, engineOsc2: null,
    noise: null, noiseGain: null, noiseFilter: null,
    muted: false, started: false,
  };

  function ensure() {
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
      // Tyre / wind noise: looped noise buffer through a bandpass.
      const len = ctx.sampleRate;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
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

  audio.setMuted = (m) => {
    audio.muted = m;
    if (audio.master) audio.master.gain.value = m ? 0 : 0.5;
  };

  // Called every frame while racing.
  audio.update = (speed01, drifting, offTrack, boosting) => {
    if (!audio.ctx || audio.muted) return;
    const t = audio.ctx.currentTime;
    const rpm = 55 + speed01 * 165 + (boosting ? 30 : 0);
    audio.engine.frequency.setTargetAtTime(rpm, t, 0.05);
    audio.engineOsc2.frequency.setTargetAtTime(rpm * 0.5, t, 0.05);
    audio.engineGain.gain.setTargetAtTime(0.05 + speed01 * 0.075, t, 0.08);
    const screech = drifting ? 0.11 : offTrack ? 0.05 : 0;
    audio.noiseGain.gain.setTargetAtTime(screech, t, 0.06);
    audio.noiseFilter.frequency.setTargetAtTime(drifting ? 1400 : 500, t, 0.1);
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
