/*
 * Freestyle: beat engine (loads before freestyle.js, sets GameHub.assets.freestyle.beats).
 *
 *   const engine = beats.createEngine();
 *   engine.play(beat, { intro, onEnded }) -> Promise<player>   call it inside a click handler
 *       intro        beats of the beat to play before the verse's bar 1 (0 = none). For a synth beat these
 *                    are ordinary bars of the groove, timed so the verse starts on the first chord.
 *   player.beatAt()   beats since playback started (intro included); negative just before the start
 *   player.stop()     fade out and release
 *   engine.close()    stop everything and close the AudioContext
 *
 * A `beat` is one of:
 *   { kind: 'synth', style: 'boom-bap' | 'trap' | 'lofi', bpm, seed }   built in, any tempo
 *   { kind: 'file', track: { src, bpm, offset }, bpm }                  a file from freestyle-tracks.js
 *
 * Synth beats are drawn with the Web Audio API (no samples) and scheduled a little ahead of
 * time from a 25ms timer, the usual "look-ahead scheduler". The seed picks the drum pattern
 * variant, key and chord progression, so both players in a round hear the same beat.
 * File tracks play through a plain <audio> element, which also works from file://
 * (fetch + decodeAudioData doesn't). Their clock is the element's currentTime.
 */
(function () {
  'use strict';

  const A = GameHub.assets.freestyle = GameHub.assets.freestyle || {};

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const pick = (rand, list) => list[Math.floor(rand() * list.length)];
  const freq = (midi) => 440 * Math.pow(2, (midi - 69) / 12);
  const steps = (list) => new Set(list);
  const every = (n, from = 0) => Array.from({ length: 32 }, (_, i) => i).filter((i) => i % n === from % n);

  // ---------------------------------------------------------------------------
  // Musical material
  // ---------------------------------------------------------------------------
  const QUALITY = { m7: [0, 3, 7, 10], maj7: [0, 4, 7, 11], dom7: [0, 4, 7, 10], m9: [0, 3, 7, 10, 14] };

  // One chord per bar, as [semitones above the key root, quality], in a minor key.
  const PROGRESSIONS = [
    [[0, 'm7'], [8, 'maj7'], [3, 'maj7'], [10, 'dom7']],
    [[0, 'm9'], [5, 'm7'], [8, 'maj7'], [7, 'm7']],
    [[0, 'm7'], [10, 'dom7'], [8, 'maj7'], [10, 'dom7']],
    [[0, 'm9'], [0, 'm9'], [5, 'm7'], [5, 'm7']],
    [[0, 'm7'], [3, 'maj7'], [5, 'm7'], [8, 'maj7']],
  ];
  const KEY_ROOTS = [33, 34, 36, 38, 40, 41, 43]; // A1 … G2 (bass register)

  // Drum patterns: step numbers in a 2-bar loop of 32 sixteenths. Each list of lists is a
  // set of variants; the round's seed picks one of each.
  const STYLES = {
    'boom-bap': {
      label: 'Boom bap',
      swing: 0.14,
      kick: [[0, 8, 10, 16, 23, 26], [0, 3, 10, 16, 22, 26, 29], [0, 7, 8, 16, 23, 25]],
      snare: [[4, 12, 20, 28]],
      ghost: [[], [15, 30], [11, 27]],
      hat: [every(2), every(2).concat([7, 23])],
      open: [[], [14, 30]],
      snareSound: 'snare',
      bass: 'follow',
      keys: { timbre: 'piano', hits: [[0, 16], [0, 6, 16, 22], [0, 10, 16, 26]] },
    },
    trap: {
      label: 'Trap',
      swing: 0,
      kick: [[0, 7, 10, 16, 19, 26], [0, 6, 11, 16, 22, 24, 27], [0, 3, 10, 16, 18, 26]],
      snare: [[8, 24]],
      ghost: [[], [31]],
      hat: [every(1), every(2).concat([13, 15, 29, 31])],
      rolls: [[14, 15, 30], [6, 22, 30, 31], [28, 29, 30, 31]],
      open: [[]],
      snareSound: 'clap',
      bass: '808',
      keys: { timbre: 'pad', hits: [[0, 16]] },
    },
    lofi: {
      label: 'Lo-fi',
      swing: 0.22,
      kick: [[0, 7, 10, 16, 26], [0, 10, 16, 19, 26], [0, 9, 16, 24, 26]],
      snare: [[4, 12, 20, 28]],
      ghost: [[], [30]],
      hat: [every(2), every(2).concat([11, 27])],
      open: [[]],
      snareSound: 'soft',
      bass: 'follow',
      keys: { timbre: 'rhodes', hits: [[0, 16], [0, 14, 16, 30], [0, 16, 22]] },
      crackle: true,
      bassVel: 0.8,
    },
  };

  // ---------------------------------------------------------------------------
  // Voices: each schedules one sound at time t into `out`
  // ---------------------------------------------------------------------------
  function env(ctx, gainNode, t, peak, attack, decay) {
    const g = gainNode.gain;
    g.setValueAtTime(0.0001, t);
    g.exponentialRampToValueAtTime(peak, t + attack);
    g.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }

  function makeVoices(ctx, noiseBuf) {
    function noise(t, dur) {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      src.start(t, Math.random() * 0.5);
      src.stop(t + dur);
      return src;
    }

    return {
      kick(out, t, vel = 1) {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'sine';
        o.frequency.setValueAtTime(150, t);
        o.frequency.exponentialRampToValueAtTime(44, t + 0.11);
        env(ctx, g, t, 0.95 * vel, 0.003, 0.42);
        o.connect(g).connect(out);
        o.start(t); o.stop(t + 0.5);
      },

      snare(out, t, vel = 1, kind = 'snare') {
        const n = noise(t, 0.3);
        const f = ctx.createBiquadFilter();
        const g = ctx.createGain();
        if (kind === 'clap') {
          f.type = 'bandpass'; f.frequency.value = 1400; f.Q.value = 0.9;
          // three quick bursts, then the tail
          const gg = g.gain;
          gg.setValueAtTime(0.0001, t);
          [0, 0.012, 0.024].forEach((d) => {
            gg.setValueAtTime(0.75 * vel, t + d);
            gg.exponentialRampToValueAtTime(0.12 * vel, t + d + 0.01);
          });
          gg.exponentialRampToValueAtTime(0.0001, t + 0.22);
        } else {
          f.type = 'highpass'; f.frequency.value = kind === 'soft' ? 900 : 1300;
          env(ctx, g, t, (kind === 'soft' ? 0.32 : 0.55) * vel, 0.002, kind === 'soft' ? 0.14 : 0.18);
          // body
          const o = ctx.createOscillator();
          const og = ctx.createGain();
          o.type = 'triangle';
          o.frequency.setValueAtTime(200, t);
          o.frequency.exponentialRampToValueAtTime(150, t + 0.08);
          env(ctx, og, t, 0.4 * vel, 0.002, 0.09);
          o.connect(og).connect(out);
          o.start(t); o.stop(t + 0.15);
        }
        if (kind === 'soft') {
          const lp = ctx.createBiquadFilter();
          lp.type = 'lowpass'; lp.frequency.value = 4500;
          n.connect(f).connect(lp).connect(g).connect(out);
        } else {
          n.connect(f).connect(g).connect(out);
        }
      },

      hat(out, t, vel = 1, open = false) {
        const n = noise(t, open ? 0.35 : 0.08);
        const f = ctx.createBiquadFilter();
        const g = ctx.createGain();
        f.type = 'highpass'; f.frequency.value = 7200;
        env(ctx, g, t, 0.22 * vel, 0.001, open ? 0.26 : 0.045);
        n.connect(f).connect(g).connect(out);
      },

      bass(out, t, midi, dur, vel = 1) {
        const o = ctx.createOscillator();
        const f = ctx.createBiquadFilter();
        const g = ctx.createGain();
        o.type = 'triangle';
        o.frequency.value = freq(midi + 12);
        f.type = 'lowpass'; f.frequency.value = 420;
        const gg = g.gain;
        gg.setValueAtTime(0.0001, t);
        gg.exponentialRampToValueAtTime(0.5 * vel, t + 0.01);
        gg.setTargetAtTime(0.0001, t + dur * 0.7, dur * 0.15);
        o.connect(f).connect(g).connect(out);
        o.start(t); o.stop(t + dur + 0.3);
      },

      sub808(out, t, midi, dur, glideFrom) {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        const sh = ctx.createWaveShaper();
        sh.curve = SATURATE;
        o.type = 'sine';
        if (glideFrom != null) {
          o.frequency.setValueAtTime(freq(glideFrom), t);
          o.frequency.exponentialRampToValueAtTime(freq(midi), t + 0.08);
        } else {
          o.frequency.setValueAtTime(freq(midi), t);
        }
        const gg = g.gain;
        gg.setValueAtTime(0.0001, t);
        gg.exponentialRampToValueAtTime(0.7, t + 0.005);
        gg.setTargetAtTime(0.0001, t + Math.max(0.05, dur - 0.08), 0.06);
        o.connect(sh).connect(g).connect(out);
        o.start(t); o.stop(t + dur + 0.4);
      },

      chord(out, t, notes, dur, timbre) {
        const f = ctx.createBiquadFilter();
        const g = ctx.createGain();
        f.type = 'lowpass';
        f.frequency.value = timbre === 'pad' ? 1100 : timbre === 'rhodes' ? 1600 : 2600;
        f.connect(g).connect(out);
        const gg = g.gain;
        if (timbre === 'pad') {
          gg.setValueAtTime(0.0001, t);
          gg.exponentialRampToValueAtTime(0.16, t + 0.25);
          gg.setTargetAtTime(0.0001, t + dur - 0.05, 0.12);
        } else {
          const decay = timbre === 'rhodes' ? Math.min(2.6, dur + 0.6) : Math.min(1.8, dur + 0.4);
          gg.setValueAtTime(0.0001, t);
          gg.exponentialRampToValueAtTime(timbre === 'rhodes' ? 0.24 : 0.2, t + 0.008);
          gg.exponentialRampToValueAtTime(0.0001, t + decay);
        }
        const stopAt = t + dur + 3;
        notes.forEach((m) => {
          const hz = freq(m);
          const layers = timbre === 'pad'
            ? [['sawtooth', hz, -7, 0.3], ['sawtooth', hz, 7, 0.3]]
            : timbre === 'rhodes'
              ? [['sine', hz, 0, 0.5], ['sine', hz, 5, 0.3], ['sine', hz * 2, 0, 0.12]]
              : [['triangle', hz, 0, 0.45], ['sine', hz * 2, 0, 0.12]];
          layers.forEach(([type, f0, detune, level]) => {
            const o = ctx.createOscillator();
            const lg = ctx.createGain();
            o.type = type;
            o.frequency.value = f0;
            o.detune.value = detune;
            lg.gain.value = level / notes.length;
            o.connect(lg).connect(f);
            o.start(t); o.stop(stopAt);
          });
        });
      },
    };
  }

  const SATURATE = (function () {
    const n = 1024;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      curve[i] = Math.tanh(x * 1.8);
    }
    return curve;
  })();

  // ---------------------------------------------------------------------------
  // Synth player
  // ---------------------------------------------------------------------------
  function createSynthPlayer(ctx, master, noiseBuf, beat, opts) {
    const style = STYLES[beat.style] || STYLES['boom-bap'];
    const rand = mulberry32(beat.seed || 1);
    const kick = steps(pick(rand, style.kick));
    const snare = steps(pick(rand, style.snare));
    const ghost = steps(pick(rand, style.ghost));
    const hat = steps(pick(rand, style.hat));
    const open = steps(pick(rand, style.open));
    const rolls = steps(style.rolls ? pick(rand, style.rolls) : []);
    const keyHits = steps(pick(rand, style.keys.hits));
    const root = pick(rand, KEY_ROOTS);
    const prog = pick(rand, PROGRESSIONS);
    const kickList = Array.from(kick).sort((a, b) => a - b);

    const voices = makeVoices(ctx, noiseBuf);
    const out = ctx.createGain();
    out.connect(master);

    const spb = 60 / beat.bpm;
    const step = spb / 4;
    const introSteps = (opts.intro || 0) * 4;
    const t0 = ctx.currentTime + 0.12;
    let n = 0;
    let crackle = null;

    function chordNotes(bar) {
      const [off, q] = prog[bar % prog.length];
      const base = root + 24 + off; // two octaves above the bass
      return QUALITY[q].map((i) => {
        let m = base + i;
        while (m > 71) m -= 12;
        return m;
      }).sort((a, b) => a - b);
    }

    function stepsToNextKick(s32) {
      const next = kickList.find((k) => k > s32);
      return (next == null ? 32 + kickList[0] : next) - s32;
    }

    let last808 = null;
    function schedule(i, t) {
      // s < 0 during the intro: the loop wraps, so the intro plays the end of the progression
      // and the verse's bar 1 lands on the first chord.
      const s = i - introSteps;
      const s32 = ((s % 32) + 32) % 32;
      const bar = ((Math.floor(s / 16) % prog.length) + prog.length) % prog.length;
      const tt = s32 % 2 === 1 ? t + style.swing * step : t;

      if (kick.has(s32)) {
        voices.kick(out, t, s32 % 16 === 0 ? 1 : 0.85);
        const bassMidi = root + prog[bar % prog.length][0] % 12;
        const len = Math.min(stepsToNextKick(s32), 8) * step;
        if (style.bass === '808') {
          const up = (s32 === 10 || s32 === 26) && rand() < 0.5;
          const midi = bassMidi + (up ? 12 : 0);
          voices.sub808(out, t, midi, len, last808 != null && last808 !== midi ? last808 : null);
          last808 = midi;
        } else {
          voices.bass(out, t, bassMidi, Math.min(len, 3 * step) + 0.05, style.bassVel || 1);
        }
      }
      if (snare.has(s32)) voices.snare(out, t, 1, style.snareSound);
      if (ghost.has(s32)) voices.snare(out, tt, 0.3, style.snareSound === 'clap' ? 'snare' : style.snareSound);
      if (rolls.has(s32)) {
        for (let k = 0; k < 3; k++) voices.hat(out, t + (k * step) / 3, 0.55 + 0.15 * k);
      } else if (open.has(s32)) {
        voices.hat(out, tt, 0.9, true);
      } else if (hat.has(s32)) {
        const accent = s32 % 4 === 0 ? 1 : s32 % 2 === 0 ? 0.75 : 0.5;
        voices.hat(out, tt, accent * (0.85 + rand() * 0.3));
      }
      if (keyHits.has(s32)) {
        const ordered = Array.from(keyHits).sort((a, b) => a - b);
        const next = ordered.find((k) => k > s32);
        const len = ((next == null ? 32 : next) - s32) * step;
        voices.chord(out, tt, chordNotes(bar), len, style.keys.timbre);
      }
    }

    function tick() {
      const horizon = ctx.currentTime + 0.2;
      while (t0 + n * step < horizon) {
        schedule(n, t0 + n * step);
        n++;
      }
    }

    if (style.crackle) {
      const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) {
        d[i] = (Math.random() * 2 - 1) * 0.012 + (Math.random() < 0.0006 ? (Math.random() * 2 - 1) * 0.5 : 0);
      }
      crackle = ctx.createBufferSource();
      crackle.buffer = buf;
      crackle.loop = true;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 5000;
      crackle.connect(lp).connect(out);
      crackle.start(t0);
    }

    tick();
    const timer = setInterval(tick, 25);
    let stopped = false;

    return {
      beatAt() {
        const latency = ctx.outputLatency || ctx.baseLatency || 0;
        return (ctx.currentTime - latency - t0) / spb;
      },
      stop(fade = 0.25) {
        if (stopped) return;
        stopped = true;
        clearInterval(timer);
        out.gain.setTargetAtTime(0.0001, ctx.currentTime, fade / 3);
        setTimeout(() => {
          try { if (crackle) crackle.stop(); } catch (e) { /* already stopped */ }
          out.disconnect();
        }, fade * 1000 + 400);
      },
    };
  }

  // ---------------------------------------------------------------------------
  // File player (<audio> element)
  // ---------------------------------------------------------------------------
  function createFilePlayer(beat, opts) {
    const tr = beat.track;
    const spb = 60 / tr.bpm;
    const offset = Number(tr.offset) || 0;
    const intro = opts.intro || 0;
    const lead = intro * spb;
    const startAt = Math.max(0, offset - lead);
    const audio = new Audio();
    audio.preload = 'auto';
    audio.src = tr.src;
    try { audio.currentTime = startAt; } catch (e) { /* set again once metadata is in */ }
    audio.addEventListener('loadedmetadata', () => {
      if (audio.currentTime < startAt - 0.05) audio.currentTime = startAt;
    }, { once: true });

    let stopped = false;
    audio.addEventListener('ended', () => { if (!stopped && opts.onEnded) opts.onEnded(); });

    // currentTime only updates every few ms in some browsers; interpolate between updates.
    let lastMedia = -1;
    let lastPerf = 0;
    function mediaTime() {
      const m = audio.currentTime;
      const p = performance.now();
      if (audio.paused) return m;
      if (m !== lastMedia) { lastMedia = m; lastPerf = p; }
      return lastMedia + ((p - lastPerf) / 1000) * audio.playbackRate;
    }

    const player = {
      beatAt: () => (mediaTime() - offset) / spb + intro,
      stop(fade = 0.3) {
        if (stopped) return;
        stopped = true;
        const v0 = audio.volume;
        const t0 = performance.now();
        const id = setInterval(() => {
          const k = Math.min(1, (performance.now() - t0) / (fade * 1000));
          audio.volume = v0 * (1 - k);
          if (k >= 1) { clearInterval(id); audio.pause(); audio.removeAttribute('src'); audio.load(); }
        }, 30);
      },
    };

    return new Promise((resolve, reject) => {
      audio.addEventListener('error', () => reject(new Error(`Couldn't load ${tr.src}`)), { once: true });
      audio.play().then(() => resolve(player), reject);
    });
  }

  // ---------------------------------------------------------------------------
  // Engine: one AudioContext per game mount, created on the first play (a user gesture)
  // ---------------------------------------------------------------------------
  function createEngine() {
    let ctx = null;
    let master = null;
    let noiseBuf = null;

    function ensureContext() {
      if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) throw new Error('This browser has no Web Audio support.');
        ctx = new AC({ latencyHint: 'interactive' });
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -14;
        comp.ratio.value = 4;
        master = ctx.createGain();
        master.gain.value = 0.85;
        master.connect(comp).connect(ctx.destination);
        noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
        const d = noiseBuf.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      }
      return ctx.state === 'suspended' ? ctx.resume() : Promise.resolve();
    }

    return {
      play(beat, opts = {}) {
        if (beat.kind === 'file') return createFilePlayer(beat, opts);
        let resumed;
        try { resumed = ensureContext(); } catch (e) { return Promise.reject(e); }
        return resumed.then(() => createSynthPlayer(ctx, master, noiseBuf, beat, opts));
      },
      close() {
        if (ctx) { ctx.close().catch(() => {}); ctx = null; }
      },
    };
  }

  A.beats = {
    STYLES: Object.fromEntries(Object.entries(STYLES).map(([id, s]) => [id, { label: s.label }])),
    createEngine,
  };
})();
