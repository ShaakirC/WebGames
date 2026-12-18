/*
 * Freestyle: your own instrumentals (data file, loads before freestyle.js).
 *
 * The game always has its built-in beat machine. Tracks listed here add a "My tracks" beat
 * source: each round the game picks the track whose BPM is closest to the chosen BPM
 * (a random one of them if several are equally close) and plays it at its own speed.
 *
 * 1. Put the audio file in audio/freestyle/ (mp3, m4a, ogg or wav).
 * 2. Add an entry below:
 *      title   shown in the game
 *      src     path relative to index.html
 *      bpm     the track's tempo (use your DAW or any online "tap tempo" tool)
 *      offset  seconds from the start of the file to the downbeat where bar 1 of the verse
 *              should start. If that's at least one bar in (4 × 60 / bpm seconds), the track
 *              itself plays the 4-beat count-in; otherwise the count-in is cut short.
 *      credit  optional: producer and licence, shown under the title
 * 3. If the file is shorter than offset + the chosen bars, the turn ends when the track does.
 *
 * Only add audio you have the rights to use (and, if the repo is public, to redistribute).
 */
(function () {
  'use strict';

  const A = GameHub.assets.freestyle = GameHub.assets.freestyle || {};
  A.tracks = [
    // { title: 'Late Night Cypher', src: 'audio/freestyle/late-night-cypher.mp3', bpm: 90, offset: 2.67,
    //   credit: 'Prod. Someone · CC BY 4.0' },
  ];
})();
