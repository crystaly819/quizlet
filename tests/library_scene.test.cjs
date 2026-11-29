const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

function openScene({ saved = null, reduced = false, blocked = false, absent = false, native = false, denied = false } = {}) {
  const store = new Map([['quizlet-focus-timer-state-v1', 'existing timer state']]);
  if (saved) store.set('quizlet-library-motion-v1', saved);
  function element() {
    const classes = new Set();
    const el = {
      dataset: {}, attributes: {}, focus() { el.focused = true; },
      addEventListener: (_event, fn) => { el.click = fn; },
      setAttribute: (name, value) => { el.attributes[name] = value; },
      removeAttribute: (name) => { delete el.attributes[name]; },
      classList: { add: (name) => classes.add(name), remove: (name) => classes.delete(name), contains: (name) => classes.has(name) },
    };
    return el;
  }
  const scene = element();
  const button = element();
  const expand = element();
  const close = element();
  const handlers = {};
  const document = {
    body: { style: { overflow: 'auto' } }, fullscreenElement: null,
    querySelector: (selector) => absent ? null : ({ '[data-library-scene]': scene, '[data-library-motion-toggle]': button, '[data-library-expand]': expand, '[data-library-close]': close })[selector],
    addEventListener: (name, fn) => { handlers[name] = fn; },
    async exitFullscreen() { document.fullscreenElement = null; handlers.fullscreenchange?.(); },
  };
  if (native) scene.requestFullscreen = async () => {
    if (denied) throw new Error('Fullscreen denied');
    document.fullscreenElement = scene;
    handlers.fullscreenchange?.();
  };
  const media = { matches: reduced, addEventListener: (_event, fn) => { media.change = fn; } };
  const context = vm.createContext({
    document,
    window: {
      matchMedia: () => media,
      scrollY: 140, scrollTo: () => {},
      localStorage: {
        getItem(key) { if (blocked) throw new Error('Storage blocked'); return store.get(key); },
        setItem(key, value) { if (blocked) throw new Error('Storage blocked'); store.set(key, value); },
      },
    },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'app', 'static', 'library-scene.js'), 'utf8'), context);
  return { store, scene, button, media, expand, close, document, handlers };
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

test('scene-only view locks background scrolling, focuses close, and leaves timer state unchanged', async () => {
  const page = openScene();
  await page.expand.click();
  assert.equal(page.scene.classList.contains('is-expanded'), true);
  assert.equal(page.scene.attributes['aria-modal'], 'true');
  assert.equal(page.document.body.style.overflow, 'hidden');
  assert.equal(page.close.focused, true);
  assert.equal(page.store.get('quizlet-focus-timer-state-v1'), 'existing timer state');
  page.close.click();
  assert.equal(page.scene.classList.contains('is-expanded'), false);
  assert.equal(page.document.body.style.overflow, 'auto');
  assert.equal(page.expand.focused, true);
  assert.equal(page.scene.attributes['aria-modal'], undefined);
});

test('Escape closes the in-page scene view when native fullscreen is unavailable', async () => {
  const page = openScene();
  await page.expand.click();
  page.handlers.keydown({ key: 'Escape', preventDefault() {} });
  assert.equal(page.scene.classList.contains('is-expanded'), false);
});

test('native fullscreen escape restores the normal scene view', async () => {
  const page = openScene({ native: true });
  await page.expand.click();
  assert.equal(page.document.fullscreenElement, page.scene);
  await page.document.exitFullscreen();
  assert.equal(page.scene.classList.contains('is-expanded'), false);
  assert.equal(page.document.body.style.overflow, 'auto');
});

test('denied native fullscreen still shows an accessible scene-only view', async () => {
  const page = openScene({ native: true, denied: true });
  await page.expand.click();
  assert.equal(page.scene.classList.contains('is-expanded'), true);
  assert.equal(page.scene.attributes.role, 'dialog');
  page.close.click();
  assert.equal(page.document.body.style.overflow, 'auto');
});

test('keyboard navigation stays on the close control in scene-only mode', async () => {
  const page = openScene();
  await page.expand.click();
  let trapped = false;
  page.handlers.keydown({ key: 'Tab', preventDefault() { trapped = true; } });
  assert.equal(trapped, true);
  assert.equal(page.close.focused, true);
});
