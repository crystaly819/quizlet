const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

function openScene({ saved = null, reduced = false, blocked = false, absent = false } = {}) {
  const store = new Map([['quizlet-focus-timer-state-v1', 'existing timer state']]);
  if (saved) store.set('quizlet-library-motion-v1', saved);
  const scene = { dataset: {} };
  const button = { attributes: {}, addEventListener: (_event, fn) => { button.click = fn; }, setAttribute: (name, value) => { button.attributes[name] = value; } };
  const media = { matches: reduced, addEventListener: (_event, fn) => { media.change = fn; } };
  const context = vm.createContext({
    document: { querySelector: (selector) => absent ? null : selector === '[data-library-scene]' ? scene : button },
    window: {
      matchMedia: () => media,
      localStorage: {
        getItem(key) { if (blocked) throw new Error('Storage blocked'); return store.get(key); },
        setItem(key, value) { if (blocked) throw new Error('Storage blocked'); store.set(key, value); },
      },
    },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'app', 'static', 'library-scene.js'), 'utf8'), context);
  return { store, scene, button, media };
}

test('movement can be paused and resumed without changing timer state', () => {
  const { scene, button, store } = openScene();
  assert.equal(scene.dataset.motion, 'on');
  assert.equal(button.attributes['aria-pressed'], 'true');
  button.click();
  assert.equal(scene.dataset.motion, 'off');
  assert.equal(store.get('quizlet-library-motion-v1'), 'off');
  assert.match(button.textContent, /켜기/);
  button.click();
  assert.equal(scene.dataset.motion, 'on');
  assert.equal(store.get('quizlet-focus-timer-state-v1'), 'existing timer state');
});

test('a saved pause preference survives a reload', () => {
  const { scene, button } = openScene({ saved: 'off' });
  assert.equal(scene.dataset.motion, 'off');
  assert.equal(button.attributes['aria-pressed'], 'false');
});

test('system reduced motion overrides autoplay and reacts to preference changes', () => {
  const { scene, button, media } = openScene({ reduced: true });
  assert.equal(scene.dataset.motion, 'off');
  assert.equal(button.disabled, true);
  button.click();
  assert.equal(scene.dataset.motion, 'off');
  media.matches = false;
  media.change();
  assert.equal(scene.dataset.motion, 'on');
  assert.equal(button.disabled, false);
});

test('the controls remain usable when storage is unavailable', () => {
  const { scene, button } = openScene({ blocked: true });
  button.click();
  assert.equal(scene.dataset.motion, 'off');
});

test('loading the script on a page without the scene is harmless', () => {
  assert.doesNotThrow(() => openScene({ absent: true }));
});
