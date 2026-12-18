/*
 * Freestyle: take turns rapping over a beat. A karaoke-style ball bounces on the 4 beats of
 * each bar; beat 4 shows the word to land on, and every two bars rhyme. The listener rates
 * the verse as a percentage. Just for fun: nobody "wins".
 *
 * Data + engine load first: freestyle-rhymes.js, freestyle-tracks.js, freestyle-beats.js.
 * See docs/PLANNING.md §6.11.
 */
(function () {
  'use strict';

  const { h, ui } = GameHub;
  const A = GameHub.assets.freestyle || {};
  const FAMILIES = A.rhymes || [];
  const TRACKS = (A.tracks || [])
    .filter((t) => t && t.src && Number(t.bpm) > 0)
    .map((t) => ({ ...t, bpm: Number(t.bpm), title: t.title || t.src.split('/').pop() }));
  const STYLE_LABELS = (A.beats && A.beats.STYLES) || {};
  const STYLE_IDS = Object.keys(STYLE_LABELS);

  const BPM = { min: 60, max: 160, step: 2, def: 90 };
  const BARS = { min: 8, max: 64, step: 8, def: 16 };
  const INTRO_BARS = 2;        // bars of the beat before the verse starts
  const COUNT_IN = INTRO_BARS * 4;
  const UPCOMING = 3;          // rows shown after the current one
  const RECENT_MAX = 40;       // rhyme families kept out of the next deals
  const DEFAULT_RATING = 75;
  const STYLE_EMOJI = { random: '🎲', 'boom-bap': '🥁', trap: '💎', lofi: '📼' };

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  function newSeed() { return Math.floor(Math.random() * 2147483647) + 1; }

  function freshState(prev) {
    const first = prev ? 1 - prev.first : 0;
    return {
      round: prev ? prev.round + 1 : 1,
      settings: prev ? prev.settings : { bpm: BPM.def, bars: BARS.def, source: 'synth', style: 'random' },
      seed: newSeed(),
      first,
      rapper: first,
      phase: 'gate',            // 'gate' | 'turn' | 'rate' | 'results'
      turns: [null, null],      // turns[i] = player i's verse
      ratings: prev ? prev.ratings : [[], []],
      recent: prev ? prev.recent : [],
    };
  }

  // Which beat this round uses. Deterministic from settings + seed, so both players get the same one.
  function resolveBeat(state) {
    const { settings, seed } = state;
    if (settings.source === 'files' && TRACKS.length) {
      const best = Math.min(...TRACKS.map((t) => Math.abs(t.bpm - settings.bpm)));
      const ties = TRACKS.filter((t) => Math.abs(t.bpm - settings.bpm) === best);
      const track = ties[seed % ties.length];
      return { kind: 'file', track, bpm: track.bpm, title: track.title, credit: track.credit || '' };
    }
    const style = settings.style === 'random' || !STYLE_LABELS[settings.style]
      ? STYLE_IDS[seed % STYLE_IDS.length]
      : settings.style;
    return { kind: 'synth', style, seed, bpm: settings.bpm, title: `${STYLE_LABELS[style].label} beat`, credit: '' };
  }

  function shuffle(list) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // One word per bar; bars 2k and 2k+1 rhyme. Families used recently are avoided.
  function dealWords(state, bars) {
    const used = new Set();
    const words = [];
    for (let c = 0; c < bars / 2; c++) {
      const all = FAMILIES.map((_, i) => i);
      let pool = all.filter((i) => !used.has(i) && !state.recent.includes(i));
      if (!pool.length) pool = all.filter((i) => !used.has(i));
      if (!pool.length) pool = all;
      const fam = pool[Math.floor(Math.random() * pool.length)];
      used.add(fam);
      state.recent.push(fam);
      const [a, b] = shuffle(FAMILIES[fam]);
      words.push(a, b);
    }
    const keep = Math.min(RECENT_MAX, Math.max(0, FAMILIES.length - bars / 2));
    state.recent = state.recent.slice(-keep);
    return words;
  }

  function average(list) {
    return list.length ? Math.round(list.reduce((s, x) => s + x, 0) / list.length) : null;
  }

  function ratingEmoji(v) {
    if (v >= 95) return '🐐';
    if (v >= 85) return '🔥';
    if (v >= 70) return '🎤';
    if (v >= 50) return '👍';
    if (v >= 30) return '😅';
    return '🫠';
  }

  GameHub.register({
    id: 'freestyle',
    title: 'Freestyle',
    emoji: '🎤',
    description: 'Rap over a beat, landing on the rhyme words as the ball bounces. Rate each other’s verses.',

    mount(root, ctx) {
      let state = ctx.storage.get('state', null);
      if (!state || !state.settings || !Array.isArray(state.turns)) state = freshState();
      // A refresh can't resume the audio, so a turn in progress goes back to its gate.
      if (state.phase === 'turn') { state.turns[state.rapper] = null; state.phase = 'gate'; }
      if (state.settings.source === 'files' && !TRACKS.length) state.settings.source = 'synth';

      const engine = A.beats ? A.beats.createEngine() : null;
      let preview = null;       // { player } while the setup preview plays
      let live = null;          // the turn being played (see startTurn)
      let draftRating = DEFAULT_RATING;
      let error = '';

      const save = () => ctx.storage.set('state', state);
      const commit = () => { save(); render(); };
      const locked = () => state.turns.some(Boolean);

      // -----------------------------------------------------------------------
      // Settings
      // -----------------------------------------------------------------------
      function setSetting(key, value) {
        if (locked()) return;
        stopPreview();
        state.settings = { ...state.settings, [key]: value };
        commit();
      }

      function rerollBeat() {
        if (locked()) return;
        const wasPlaying = !!preview;
        stopPreview();
        state.seed = newSeed();
        commit();
        if (wasPlaying) togglePreview();
      }

      function togglePreview() {
        if (preview) { stopPreview(); render(); return; }
        if (!engine) return;
        const token = {};
        preview = token;
        error = '';
        engine.play(resolveBeat(state), { intro: 0, onEnded: () => { if (preview === token) { stopPreview(); render(); } } })
          .then((player) => {
            if (preview !== token) { player.stop(0.05); return; }
            token.player = player;
          })
          .catch((err) => {
            if (preview === token) preview = null;
            error = `Couldn't play the beat: ${err.message || err}`;
            render();
          });
        render();
      }

      function stopPreview() {
        if (preview && preview.player) preview.player.stop();
        preview = null;
      }

      // -----------------------------------------------------------------------
      // Turn
      // -----------------------------------------------------------------------
      function startTurn() {
        if (!engine) return;
        stopPreview();
        error = '';
        const r = state.rapper;
        state.turns[r] = { words: dealWords(state, state.settings.bars), barsDone: 0, stopped: false, rating: null };
        state.phase = 'turn';
        save();

        const beat = resolveBeat(state);
        live = { beat, player: null, bar: null, beatNo: null, raf: 0, centers: [], els: null };
        const token = live;
        renderTurn();
        engine.play(beat, { intro: COUNT_IN, onEnded: () => { if (live === token) finishTurn(true); } })
          .then((player) => {
            if (live !== token) { player.stop(0.05); return; }
            live.player = player;
            live.raf = requestAnimationFrame(frame);
          })
          .catch((err) => {
            if (live !== token) return;
            live = null;
            state.turns[r] = null;
            state.phase = 'gate';
            error = `Couldn't play the beat: ${err.message || err}`;
            commit();
          });
      }

      function finishTurn(stopped) {
        if (!live) return;
        const { player } = live;
        const total = state.settings.bars;
        const beatNo = player ? player.beatAt() : 0;
        cancelAnimationFrame(live.raf);
        if (player) player.stop();
        live = null;
        const t = state.turns[state.rapper];
        t.barsDone = Math.max(0, Math.min(total, Math.floor((beatNo - COUNT_IN) / 4)));
        t.stopped = stopped && t.barsDone < total;
        state.phase = 'rate';
        draftRating = DEFAULT_RATING;
        commit();
      }

      function frame() {
        if (!live || !live.player) return;
        const bars = state.settings.bars;
        const b = live.player.beatAt();
        if (b >= COUNT_IN + bars * 4) { finishTurn(false); return; }

        const bi = Math.floor(b);
        const bar = Math.max(-INTRO_BARS, Math.floor(bi / 4) - INTRO_BARS); // negative = intro
        if (bar !== live.bar) { live.bar = bar; drawLines(); }

        if (bi !== live.beatNo && bi >= 0) {
          live.beatNo = bi;
          const k = bi % 4;
          live.els.blocks.forEach((el, i) => el.classList.toggle('is-hit', i === k));
        }
        moveBall(b);
        live.raf = requestAnimationFrame(frame);
      }

      // Ball: lands on a block on every beat, arcs to the next one, hops back to block 1 after beat 4.
      function moveBall(b) {
        const { ball } = live.els;
        const c = live.centers;
        if (!c.length) return;
        let x;
        let y;
        let squash = 1;
        if (b < 0) {
          x = c[0];
          y = -Math.min(1, -b) * 90;
        } else {
          const bi = Math.floor(b);
          const frac = b - bi;
          const from = bi % 4;
          const to = from === 3 ? 0 : from + 1;
          if (reducedMotion.matches) {
            x = c[from];
            y = 0;
          } else {
            const height = from === 3 ? 92 : 62;
            x = c[from] + (c[to] - c[from]) * frac;
            y = -4 * frac * (1 - frac) * height;
            if (frac < 0.07) squash = 0.75 + frac * 3.5;
            else if (frac > 0.96) squash = 0.9;
          }
        }
        ball.style.transform = `translate(${x}px, ${y}px) translateX(-50%) scale(${2 - squash}, ${squash})`;
      }

      function measureCenters() {
        if (!live || !live.els) return;
        live.centers = live.els.blocks.map((el) => el.offsetLeft + el.offsetWidth / 2);
      }

      function rowNode(barIdx, current) {
        const t = state.turns[state.rapper];
        const bars = state.settings.bars;
        if (barIdx >= bars) {
          return h('div', { class: 'fs-row is-empty' + (current ? ' is-current' : '') },
            h('span', { class: 'fs-row__num' }, barIdx === bars ? '🏁' : ''),
            h('div', { class: 'fs-row__blocks' }, [0, 1, 2, 3].map(() => h('div', { class: 'fs-block' }))));
        }
        if (barIdx < 0) { // intro: the last bar counts down 4 3 2 1
          const last = barIdx === -1;
          return h('div', { class: 'fs-row is-count' + (current ? ' is-current' : '') },
            h('span', { class: 'fs-row__num', title: last ? 'Get ready' : 'Intro' }, last ? '⏳' : '🎧'),
            h('div', { class: 'fs-row__blocks' },
              [0, 1, 2, 3].map((k) => h('div', { class: 'fs-block' }, last ? String(4 - k) : ''))));
        }
        const couplet = Math.floor(barIdx / 2);
        const cls = `fs-row ${couplet % 2 ? 'is-b' : 'is-a'}${current ? ' is-current' : ''}`;
        return h('div', { class: cls },
          h('span', { class: 'fs-row__num' }, barIdx % 2 ? '↳' : String(barIdx + 1)),
          h('div', { class: 'fs-row__blocks' },
            [0, 1, 2, 3].map((k) => k === 3
              ? h('div', { class: 'fs-block fs-block--word' }, t.words[barIdx])
              : h('div', { class: 'fs-block' }))));
      }

      function drawLines() {
        const { bar, els } = live;
        const bars = state.settings.bars;
        const current = rowNode(bar, true);
        const rows = [current];
        for (let i = 1; i <= UPCOMING; i++) rows.push(rowNode(bar + i, false));
        els.lines.replaceChildren(...rows);

        const blocksEl = current.querySelector('.fs-row__blocks');
        blocksEl.append(els.ball);
        els.blocks = Array.from(blocksEl.querySelectorAll('.fs-block'));
        measureCenters();

        const shown = Math.max(0, bar + 1);
        els.barText.textContent = bar < 0 ? 'Intro: get the feel' : `Bar ${shown} / ${bars}`;
        els.progress.style.width = `${(Math.max(0, bar) / bars) * 100}%`;
      }

      function renderTurn() {
        const players = ctx.players;
        const p = players[state.rapper];
        const { beat } = live;
        const els = {
          lines: h('div', { class: 'fs-lines', 'aria-live': 'off' }),
          ball: h('div', { class: 'fs-ball', 'aria-hidden': 'true' }),
          barText: h('span', { class: 'fs-hud__bar' }, 'Intro: get the feel'),
          progress: h('div', { class: 'fs-progress__fill' }),
          blocks: [],
        };
        live.els = els;
        ui.renderInto(root, [
          h('div', { class: `fs-stage card ${p.cssClass}` },
            h('div', { class: 'fs-hud' },
              h('div', { class: 'fs-hud__who' },
                h('span', { class: 'fs-hud__name' }, `🎤 ${p.name}`),
                els.barText),
              h('div', { class: 'fs-hud__beat' },
                h('span', { class: 'pill' }, `${beat.bpm} BPM`),
                h('span', { class: 'fs-hud__title' }, beat.title)),
              h('button', { class: 'btn', onclick: () => finishTurn(true) }, '⏹ Stop')),
            h('div', { class: 'fs-progress' }, els.progress),
            h('div', { class: 'fs-board' }, els.lines),
            h('p', { class: 'fs-hint' }, 'Land the word on beat 4. Every two bars rhyme (same colour).')
          ),
        ]);
        live.bar = -INTRO_BARS;
        drawLines();
        moveBall(-1);
      }

      // -----------------------------------------------------------------------
      // Rating
      // -----------------------------------------------------------------------
      function saveRating(value) {
        const r = state.rapper;
        const t = state.turns[r];
        t.rating = value;
        if (value != null) state.ratings[r] = state.ratings[r].concat(value);
        const other = 1 - r;
        if (!state.turns[other]) {
          state.rapper = other;
          state.phase = 'gate';
        } else {
          state.phase = 'results';
        }
        commit();
      }

      // -----------------------------------------------------------------------
      // Rounds
      // -----------------------------------------------------------------------
      function newRound() {
        if (state.phase !== 'results' && locked() && !confirm('Start a new round? This round’s verses won’t be finished.')) return;
        stopPreview();
        if (live) { cancelAnimationFrame(live.raf); if (live.player) live.player.stop(); live = null; }
        state = freshState(state);
        error = '';
        commit();
      }

      function resetScores() {
        if (!confirm('Clear everyone’s ratings and start again from round 1?')) return;
        state.ratings = [[], []];
        state.round = 1;
        commit();
      }

      // -----------------------------------------------------------------------
      // Views
      // -----------------------------------------------------------------------
      function settingsBar(beat) {
        const s = state.settings;
        if (locked()) {
          return h('div', { class: 'fs-summary' },
            h('span', { class: 'pill' }, `${beat.bpm} BPM`),
            h('span', { class: 'pill' }, `${s.bars} bars`),
            h('span', { class: 'pill' }, beat.kind === 'file' ? `💿 ${beat.title}` : `${STYLE_EMOJI[beat.style] || ''} ${beat.title}`));
        }
        const sources = [
          { id: 'synth', label: '🎛️ Beat machine' },
          { id: 'files', label: `💿 My tracks (${TRACKS.length})`, disabled: !TRACKS.length },
        ];
        const styles = ['random'].concat(STYLE_IDS);
        return h('div', { class: 'settings-bar fs-settings' },
          ui.stepper({
            label: 'BPM', value: s.bpm,
            canMinus: s.bpm > BPM.min, canPlus: s.bpm < BPM.max,
            onMinus: () => setSetting('bpm', Math.max(BPM.min, s.bpm - BPM.step)),
            onPlus: () => setSetting('bpm', Math.min(BPM.max, s.bpm + BPM.step)),
          }),
          ui.stepper({
            label: 'Bars', value: s.bars,
            canMinus: s.bars > BARS.min, canPlus: s.bars < BARS.max,
            onMinus: () => setSetting('bars', Math.max(BARS.min, s.bars - BARS.step)),
            onPlus: () => setSetting('bars', Math.min(BARS.max, s.bars + BARS.step)),
          }),
          h('div', { class: 'fs-choices', role: 'group', 'aria-label': 'Beat source' },
            sources.map((o) => h('button', {
              class: 'btn btn--sm fs-choice' + (s.source === o.id ? ' is-active' : ''),
              'aria-pressed': String(s.source === o.id),
              disabled: o.disabled,
              title: o.disabled ? 'Add tracks in js/games/freestyle-tracks.js' : null,
              onclick: () => setSetting('source', o.id),
            }, o.label))),
          s.source === 'synth' && h('div', { class: 'fs-choices', role: 'group', 'aria-label': 'Beat style' },
            styles.map((id) => h('button', {
              class: 'btn btn--sm fs-choice' + (s.style === id ? ' is-active' : ''),
              'aria-pressed': String(s.style === id),
              onclick: () => setSetting('style', id),
            }, `${STYLE_EMOJI[id] || ''} ${id === 'random' ? 'Random' : STYLE_LABELS[id].label}`))),
          h('div', { class: 'fs-now' },
            h('span', { class: 'fs-now__text' },
              beat.kind === 'file'
                ? [`Closest track: `, h('strong', null, beat.title), ` (${beat.bpm} BPM)`,
                   beat.credit && h('small', null, beat.credit)]
                : ['This round: ', h('strong', null, beat.title), ` at ${beat.bpm} BPM`]),
            h('button', { class: 'btn btn--sm', onclick: togglePreview }, preview ? '⏹ Stop preview' : '▶ Preview'),
            h('button', { class: 'btn btn--sm btn--ghost', onclick: rerollBeat, title: 'Pick another beat' },
              beat.kind === 'file' ? '🎲 Another' : '🎲 New beat'))
        );
      }

      function gateView(players, beat) {
        const p = players[state.rapper];
        const other = players[1 - state.rapper];
        const firstDone = state.turns[1 - state.rapper];
        return ui.gate({
          player: p,
          emoji: '🎤',
          title: `${p.name}, you’re on the mic`,
          text: `${other.name} listens, then rates your verse.`,
          body: [
            h('ul', { class: 'fs-rules' },
              h('li', null, 'The ball bounces on the 4 beats of every bar.'),
              h('li', null, 'Beat 4 shows the word to end the bar on.'),
              h('li', null, 'Every two bars rhyme. Upcoming words show below, so plan ahead.'),
              h('li', null, `The beat plays for ${INTRO_BARS} bars first, so you can feel it and plan your first line. Then ${state.settings.bars} bars.`)),
            firstDone && h('p', { class: 'fs-gate__note' }, `Same beat as ${other.name}, fresh words.`),
          ],
          actionLabel: '▶ Drop the beat',
          onAction: startTurn,
        });
      }

      function rateView(players) {
        const r = state.rapper;
        const p = players[r];
        const rater = players[1 - r];
        const t = state.turns[r];
        const bars = state.settings.bars;
        const value = h('span', { class: 'fs-rate__value' }, `${draftRating}%`);
        const face = h('span', { class: 'fs-rate__face', 'aria-hidden': 'true' }, ratingEmoji(draftRating));
        const setDraft = (v) => {
          draftRating = v;
          value.textContent = `${v}%`;
          face.textContent = ratingEmoji(v);
          slider.value = String(v);
        };
        const slider = h('input', {
          class: 'fs-rate__slider', type: 'range', min: '0', max: '100', step: '1',
          value: String(draftRating), 'aria-label': `Rating for ${p.name}`, 'data-focus-key': 'rating',
          oninput: (e) => setDraft(Number(e.target.value)),
        });
        return h('div', { class: `card fs-rate ${rater.cssClass}` },
          h('h2', { class: 'fs-rate__title' }, `${rater.name}, rate ${p.name}’s verse`),
          h('p', { class: 'fs-rate__sub' },
            t.stopped ? `Stopped after ${t.barsDone} of ${bars} bars` : `${bars} bars at ${resolveBeat(state).bpm} BPM`),
          h('div', { class: 'fs-rate__display' }, face, value),
          slider,
          h('div', { class: 'fs-rate__quick' },
            [25, 50, 75, 90, 100].map((v) => h('button', { class: 'btn btn--sm', onclick: () => setDraft(v) }, `${v}%`))),
          h('div', { class: 'fs-rate__actions' },
            h('button', { class: 'btn btn--primary btn--xl', onclick: () => saveRating(draftRating) }, 'Save rating'),
            h('button', { class: 'btn btn--ghost', onclick: () => saveRating(null) }, 'Skip'))
        );
      }

      function resultsView(players) {
        const order = [state.first, 1 - state.first];
        const vals = order.map((i) => state.turns[i] && state.turns[i].rating);
        const both = vals.every((v) => v != null);
        const top = both && vals[0] !== vals[1] ? order[vals[0] > vals[1] ? 0 : 1] : null;
        return [
          h('div', { class: 'banner fs-banner' },
            h('span', null, top != null ? `🔥 ${players[top].name} had the hotter verse` : '🎤 Round done. Both verses are in!'),
            h('button', { class: 'btn btn--primary', onclick: newRound }, 'Next round')),
          h('div', { class: 'player-columns' },
            order.map((i) => {
              const p = players[i];
              const t = state.turns[i];
              const avg = average(state.ratings[i]);
              return h('section', { class: `player-col ${p.cssClass}` },
                h('header', { class: 'player-col__head' },
                  h('h2', { class: 'player-col__name' }, p.name),
                  avg != null && h('span', { class: 'player-col__sub' }, `avg ${avg}% · ${state.ratings[i].length} verse${state.ratings[i].length === 1 ? '' : 's'}`)),
                h('div', { class: 'fs-result' },
                  t && t.rating != null
                    ? [h('span', { class: 'fs-result__face', 'aria-hidden': 'true' }, ratingEmoji(t.rating)),
                       h('span', { class: 'fs-result__value' }, `${t.rating}%`)]
                    : h('span', { class: 'empty' }, 'Not rated')),
                t && h('p', { class: 'fs-result__sub' },
                  t.stopped ? `Stopped after ${t.barsDone} of ${state.settings.bars} bars` : `${state.settings.bars} bars`),
                t && h('details', { class: 'fs-words' },
                  h('summary', null, 'Their rhyme words'),
                  h('ol', null, t.words.map((w, k) => h('li', { class: Math.floor(k / 2) % 2 ? 'is-b' : 'is-a' }, w)))));
            })),
        ];
      }

      function render() {
        if (state.phase === 'turn' && live) return; // the stage draws itself
        const players = ctx.players;
        const beat = resolveBeat(state);
        const avgs = players.map((_, i) => {
          const a = average(state.ratings[i]);
          return a == null ? '–' : `${a}%`;
        });
        ui.renderInto(root, [
          ui.toolbar({ round: state.round, wins: avgs, players, onNewRound: newRound, onResetScores: resetScores }),
          error && h('div', { class: 'banner fs-error' }, error),
          !engine && h('div', { class: 'banner fs-error' }, 'The beat engine didn’t load.'),
          state.phase === 'gate' && [settingsBar(beat), gateView(players, beat)],
          state.phase === 'rate' && rateView(players),
          state.phase === 'results' && resultsView(players),
        ]);
      }

      const onResize = () => { if (live && live.els) measureCenters(); };
      window.addEventListener('resize', onResize);

      save();
      render();

      return () => {
        window.removeEventListener('resize', onResize);
        stopPreview();
        if (live) {
          cancelAnimationFrame(live.raf);
          if (live.player) live.player.stop(0.05);
          // Back to the gate next time; the verse never finished.
          state.turns[state.rapper] = null;
          state.phase = 'gate';
          save();
          live = null;
        }
        if (engine) setTimeout(() => engine.close(), 500);
      };
    },
  });
})();
