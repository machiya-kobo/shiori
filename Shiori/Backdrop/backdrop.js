// The apps' background (Shiori/BackdropView.swift): the app calls shioriBackdrop.show(state) with
// {scene, words, rain, still}: a scene's id (or '' for none: your picture under the rain), the signs' words, the
// rain, and still (one frame: the app isn't active, Low Power Mode, Reduce Motion). bg.js asks matchMedia for reduced
// motion as a scene or the rain starts, so `still` answers it there. Loaded before bg.js.
//
// bg.js draws on this page's own thread here, not in its OffscreenCanvas worker: in a WKWebView the worker's canvas
// drew (a snapshot showed the scene) but never reached the screen (iOS 27 simulator). The worker is there to keep a
// browser page's own scrolling smooth; here the page does nothing else, and its thread is the web content process's,
// never the app's, whose scrolling is native.
(function () {
  'use strict';
  window.Worker = undefined;
  let still = false;
  const real = window.matchMedia.bind(window);
  window.matchMedia = (query) => {
    if (!/prefers-reduced-motion:\s*reduce/.test(query)) return real(query);
    const answer = real(query);
    return { matches: still || answer.matches, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} };
  };
  const none = { scene: '', words: '', rain: false, still: false };
  let shown = { ...none };
  window.shioriBackdrop = {
    show(state) {
      const bg = window.annaiBg;
      if (!bg || !state) return false;
      const scene = typeof state.scene === 'string' && bg.scenes.includes(state.scene) ? state.scene : '';
      const words = Array.isArray(state.words) ? state.words.map(String) : [];
      const next = { scene, words: JSON.stringify(words), rain: state.rain === true, still: state.still === true };
      still = next.still;
      const restart = next.scene !== shown.scene || next.words !== shown.words || next.still !== shown.still;
      if (restart) {
        if (scene) bg.start(scene, words);
        else bg.stop();
      }
      // Again after a new scene, so the drops splash on its street and move (or not) as it does.
      if (restart || next.rain !== shown.rain) bg.rain(next.rain);
      shown = next;
      return true;
    },
    stop() {
      if (window.annaiBg) {
        window.annaiBg.stop();
        window.annaiBg.rain(false);
      }
      shown = { ...none };
    },
  };
})();
