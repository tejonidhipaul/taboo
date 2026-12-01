import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { passageSentences, freshReadingCue, freshReadingFocus, renderPassage } from '../assets/reading.js';
import { formatTimer, updateTimerAlert } from '../assets/common.js';

test('reading sentences preserve custom text and reject empty or oversized passages', () => {
  const text = 'Dr. Morgan checked version 2.1.\n\n“Try again,” she said. It worked!';
  const sentences = passageSentences(text);
  assert.equal(sentences.join(''), text);
  assert.throws(() => passageSentences('  '), /Enter a passage/);
  assert.throws(() => passageSentences('a'.repeat(20001)), /20000/);
});

test('coaching cues expire, reject unknown cues and distinguish repeated sends', () => {
  const cue = { id: 'one', text: 'Slow down', sent_at: new Date(10000).toISOString() };
  assert.equal(freshReadingCue(cue, null, 11000), true);
  assert.equal(freshReadingCue(cue, 'one', 11000), false);
  assert.equal(freshReadingCue({ ...cue, id: 'two' }, 'one', 11000), true);
  assert.equal(freshReadingCue(cue, null, 16000), false);
  assert.equal(freshReadingCue({ ...cue, text: 'Not allowed' }, null, 11000), false);
  assert.equal(freshReadingCue({ ...cue, sent_at: 'invalid' }, null, 11000), false);
});

function engineerHarness({ introductions = false, storage = new Map() } = {}) {
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) {
      const classes = new Set();
      elements.set(id, {
        textContent: '', children: [], dataset: {}, classList: {
          toggle(name, on) { on ? classes.add(name) : classes.delete(name); },
          add(name) { classes.add(name); }, remove(name) { classes.delete(name); }, contains(name) { return classes.has(name); }
        },
        replaceChildren(...children) { this.children = children; },
        setAttribute() {}, addEventListener() {}, focus() { this.focusCount = (this.focusCount || 0) + 1; }
      });
    }
    return elements.get(id);
  }
  const context = vm.createContext({
    document: { getElementById: element, createElement: () => element(Symbol()), createTextNode: text => text, querySelectorAll: () => [], fonts: { ready: Promise.resolve() } },
    window: { addEventListener() {} },
    sessionStorage: {
      getItem(key) { return introductions ? storage.get(key) || null : 'dismissed'; },
      setItem(key, value) { storage.set(key, value); }
    },
    location: { search: '?s=11111111-2222-4333-8444-555555555555' }, URLSearchParams, Date,
    setTimeout() { return 1; }, clearTimeout() {}, celebrate() {}, freshReadingCue, freshReadingFocus, THEME_LABELS: {},
    formatTimer, updateTimerAlert, fitTextToWidth() {},
    setAnimatedVisibility(target, visible, options = {}) {
      target.classList.toggle('is-hidden', !visible);
      if (!visible) options.onHidden?.();
    },
    renderPassage(container, sentences, highlight) { container.children = [...sentences]; container.highlight = highlight; }
  });
  const source = fs.readFileSync(new URL('../assets/engineer.js', import.meta.url), 'utf8')
    .replace(/^import .*;\r?\n/gm, '').replace(/\ninit\(\);\s*$/, '');
  vm.runInContext(source, context);
  return { context, element, storage };
}

test('neutral welcome leads to introductions once per activity and remembers dismissal across reloads', async () => {
  const { context, element, storage } = engineerHarness({ introductions: true });
  const state = {
    id: 'one', engineer_name: 'Alex', status: 'active', phase: 'waiting', activity: 'taboo',
    card_index: 0, current_card: {}, timer_seconds: 30, timer_remaining: 30, timer_running: false
  };
  context.render(state);
  assert.equal(element('engineerWaiting').classList.contains('is-hidden'), false);
  assert.equal(element('waitingGreeting').textContent, 'Welcome, Alex!');
  assert.equal(element('waitingName').textContent, 'Your mentor will start an activity when ready.');
  assert.equal(storage.size, 0);
  const active = { ...state, phase: 'active', card_index: 1, current_card: { target: 'Word', forbidden: [] } };
  context.render(active);
  assert.equal(element('engineerIntroduction').classList.contains('is-hidden'), false);
  assert.equal(element('introductionTitle').textContent, 'Taboo');
  assert.equal(element('engineerGame').classList.contains('is-hidden'), true);
  assert.deepEqual(element('engineerTarget').children, []);
  await context.submitAction('correct');
  context.render(active);
  assert.equal(element('introductionTitle').focusCount, 1, 'Polling must not repeatedly move focus.');
  context.continueActivity();
  assert.equal(element('engineerGame').classList.contains('is-hidden'), false);
  assert.equal(storage.size, 1);
  context.render({ ...active, card_index: 2 });
  assert.equal(element('engineerIntroduction').classList.contains('is-hidden'), true);
  const reading = {
    ...active, activity: 'reading',
    reading: { id: 'p1', title: 'Passage', sentences: ['Read.'] }
  };
  context.render(reading);
  assert.equal(element('introductionTitle').textContent, 'Reading aloud');
  assert.equal(element('engineerReading').classList.contains('is-hidden'), true);
  assert.deepEqual(element('menteePassage').children, []);
  context.continueActivity();
  assert.equal(element('engineerReading').classList.contains('is-hidden'), false);
  assert.equal(storage.size, 2);
  context.render({ ...reading, reading: { ...reading.reading, id: 'p2' } });
  assert.equal(element('engineerIntroduction').classList.contains('is-hidden'), true);
  context.render(active);
  assert.equal(element('engineerGame').classList.contains('is-hidden'), false);
  const reloaded = engineerHarness({ introductions: true, storage });
  reloaded.context.render(reading);
  assert.equal(reloaded.element('engineerReading').classList.contains('is-hidden'), false);
  reloaded.context.render({ ...reading, id: 'another-session' });
  assert.equal(reloaded.element('engineerIntroduction').classList.contains('is-hidden'), false);
});

test('introductions honor latest activity, pause and end without acknowledging stale content', () => {
  const { context, element, storage } = engineerHarness({ introductions: true });
  const active = {
    id: 'one', status: 'active', phase: 'active', activity: 'taboo', card_index: 1,
    current_card: { target: 'First', forbidden: [] }
  };
  context.render(active);
  context.render({ id: 'one', paused: true, status: 'active' });
  context.continueActivity();
  assert.equal(storage.size, 0);
  assert.equal(element('engineerActivityArea').classList.contains('is-hidden'), true);
  const reading = { ...active, activity: 'reading', reading: {} };
  context.render(reading);
  context.continueActivity();
  assert.equal(element('engineerReading').classList.contains('is-hidden'), false);
  assert.equal(storage.size, 1, 'Continue must acknowledge the newest activity only.');
  context.render({ ...active, current_card: { target: 'Latest', forbidden: [] } });
  context.continueActivity();
  assert.equal(element('engineerTarget').children[0].textContent, 'Latest');
  const another = { ...active, id: 'ended-session' };
  context.render(another);
  context.render({ ...another, status: 'ended', phase: 'ended' });
  context.continueActivity();
  assert.equal(element('engineerEnded').classList.contains('is-hidden'), false);
  assert.equal(storage.size, 2);
});

test('unavailable introduction storage is reported and acknowledgment still works for the current page', () => {
  const { context, element } = engineerHarness({ introductions: true });
  let warnings = 0;
  context.console = { warn() { warnings += 1; } };
  context.sessionStorage.getItem = () => { throw new Error('Storage blocked'); };
  const state = { status: 'active', phase: 'active', activity: 'reading', reading: {} };
  context.render(state);
  assert.equal(warnings, 1);
  assert.match(element('introductionStorageWarning').textContent, /cannot remember/);
  context.continueActivity();
  context.render(state);
  assert.equal(element('engineerReading').classList.contains('is-hidden'), false);
  assert.equal(warnings, 1);
});

test('reading renderer shows passages without a Taboo card and does not replay initial cues', () => {
  const { context, element } = engineerHarness();
  const state = {
    status: 'active', phase: 'waiting', activity: 'reading', card_index: 0,
    reading: { id: 'p1', title: 'Read this', sentences: ['First. ', 'Second.'], highlight: 1,
      cue: { id: 'c1', text: 'Slow down', sent_at: new Date().toISOString() } }
  };
  context.render(state);
  assert.equal(element('engineerReading').classList.contains('is-hidden'), false);
  assert.equal(element('menteeReadingTitle').textContent, 'Read this');
  assert.deepEqual(element('menteePassage').children, state.reading.sentences);
  assert.equal(element('menteeReadingCue').classList.contains('is-visible'), false);
  context.render({ ...state, reading: { ...state.reading, cue: { ...state.reading.cue, id: 'c2' } } });
  assert.equal(element('menteeReadingCue').textContent, 'Slow down');
  assert.equal(element('menteeReadingCue').classList.contains('is-visible'), true);
  context.render({ ...state, reading: {} });
  assert.deepEqual(element('menteePassage').children, []);
  assert.equal(element('menteeReadingCue').classList.contains('is-visible'), false);
});

test('reading focus requests must be fresh and match the current passage and highlighted sentence', () => {
  const passage = { id: 'p1', highlight: 0, sentences: ['Read.'] };
  const focus = { id: 'f1', passage_id: 'p1', index: 0, sent_at: new Date(10000).toISOString() };
  assert.equal(freshReadingFocus(focus, null, passage, 11000), true);
  assert.equal(freshReadingFocus(focus, 'f1', passage, 11000), false);
  assert.equal(freshReadingFocus(focus, null, passage, 20000), false);
  assert.equal(freshReadingFocus(focus, null, { ...passage, id: 'p2' }, 11000), false);
  assert.equal(freshReadingFocus(focus, null, { ...passage, highlight: null }, 11000), false);
  assert.equal(freshReadingFocus({ ...focus, index: -1 }, null, { ...passage, highlight: -1 }, 11000), false);
});

test('only new mentor focus requests scroll, without replay on initial load, polling or recovery', () => {
  const { context, element } = engineerHarness();
  const scrolls = [];
  let reducedMotion = false;
  context.window.matchMedia = () => ({ matches: reducedMotion });
  element('menteePassage').querySelector = () => ({ scrollIntoView: options => scrolls.push(options) });
  const focus = { id: 'old', passage_id: 'p1', index: 0, sent_at: new Date().toISOString() };
  const state = { status: 'active', phase: 'waiting', activity: 'reading',
    reading: { id: 'p1', title: 'Read', sentences: ['Read.'], highlight: 0, focus } };
  context.render(state);
  assert.equal(scrolls.length, 0);
  const update = id => ({ ...state, reading: { ...state.reading, focus: { ...focus, id } } });
  context.render(update('first'));
  context.render(update('first'));
  assert.equal(scrolls.length, 1);
  assert.equal(scrolls[0].block, 'center');
  assert.equal(scrolls[0].behavior, 'smooth');
  reducedMotion = true;
  context.render(update('second'));
  assert.equal(scrolls.length, 2);
  assert.equal(scrolls[1].behavior, 'instant');
  vm.runInContext('serviceConnection = {};', context);
  context.renderServiceConnection('offline');
  context.renderServiceConnection('polling');
  context.render(update('missed'));
  context.render(update('missed'));
  assert.equal(scrolls.length, 2);
  context.render(update('after-recovery'));
  assert.equal(scrolls.length, 3);
  context.render({ ...state, reading: { ...state.reading, highlight: null, focus: null } });
  assert.equal(scrolls.length, 3);
});

test('passage text remains available during fade-out and is cleared when it finishes', () => {
  const { context, element } = engineerHarness();
  const state = { reading: { id: 'p1', title: 'Read this', sentences: ['First.'] } };
  context.renderReading(state);
  let finishHide;
  context.setAnimatedVisibility = (target, visible, options = {}) => {
    if (target === element('menteeReadingContent') && !visible) finishHide = options.onHidden;
  };
  context.renderReading({ reading: {} });
  assert.equal(element('menteeReadingTitle').textContent, 'Read this');
  assert.deepEqual(element('menteePassage').children, ['First.']);
  finishHide();
  assert.equal(element('menteeReadingTitle').textContent, '');
  assert.deepEqual(element('menteePassage').children, []);
  context.renderReading(state);
  assert.equal(element('menteeReadingTitle').textContent, 'Read this');
  assert.deepEqual(element('menteePassage').children, ['First.']);
});

test('reading show and hide wait for the outgoing text to disappear before revealing its replacement', () => {
  const { context, element } = engineerHarness();
  const state = { reading: { id: 'p1', title: 'Read this', sentences: ['First.'] } };
  context.renderReading({ reading: {} });
  const calls = [];
  context.setAnimatedVisibility = (target, visible, options = {}) => {
    if (target === element('engineerActivityArea')) return;
    calls.push({ target, visible, finish() {
      target.classList.toggle('is-hidden', !visible);
      if (!visible) options.onHidden?.();
    } });
    if (visible) target.classList.remove('is-hidden');
  };
  context.renderReading(state);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].target, element('menteeReadingWaiting'));
  assert.equal(calls[0].visible, false);
  assert.equal(element('menteeReadingContent').classList.contains('is-hidden'), true);
  context.renderReading(state);
  assert.equal(calls.length, 1, 'Polling must not restart the outgoing fade.');
  calls[0].finish();
  assert.equal(calls[1].target, element('menteeReadingContent'));
  assert.equal(calls[1].visible, true);
  assert.equal(element('menteeReadingWaiting').classList.contains('is-hidden'), true);
  context.renderReading({ reading: {} });
  assert.equal(calls.length, 3);
  assert.equal(element('menteeReadingWaiting').classList.contains('is-hidden'), true);
  assert.equal(element('menteeReadingTitle').textContent, 'Read this');
  calls[2].finish();
  assert.equal(calls[3].target, element('menteeReadingWaiting'));
  assert.equal(calls[3].visible, true);
  assert.equal(element('menteeReadingTitle').textContent, '');
  assert.equal(element('menteeReadingContent').classList.contains('is-hidden'), true);
});

test('reversing a reading hide ignores its stale completion and preserves the latest passage', () => {
  const { context, element } = engineerHarness();
  const state = { reading: { id: 'p1', title: 'Read this', sentences: ['First.'] } };
  context.renderReading(state);
  let finishHide;
  const shown = [];
  context.setAnimatedVisibility = (target, visible, options = {}) => {
    if (target === element('engineerActivityArea')) return;
    if (visible) {
      shown.push(target);
      target.classList.remove('is-hidden');
    } else if (options.immediate) {
      target.classList.add('is-hidden');
      options.onHidden?.();
    } else {
      finishHide = options.onHidden;
    }
  };
  context.renderReading({ reading: {} });
  const staleCompletion = finishHide;
  context.renderReading({ reading: { ...state.reading, id: 'p2', title: 'Latest passage', sentences: ['Latest.'] } });
  staleCompletion();
  assert.deepEqual(shown, [element('menteeReadingContent')]);
  assert.equal(element('menteeReadingTitle').textContent, 'Latest passage');
  assert.deepEqual(element('menteePassage').children, ['Latest.']);
  assert.equal(element('menteeReadingWaiting').classList.contains('is-hidden'), true);
});

test('fresh cues pulse gently, restart on repeats and cancel when hidden or reduced motion is enabled', () => {
  const { context, element } = engineerHarness();
  let reducedMotion = false;
  const animations = [];
  context.window.matchMedia = () => ({ matches: reducedMotion });
  element('menteeReadingCue').animate = (frames, options) => {
    const animation = { frames, options, cancelled: false, cancel() { this.cancelled = true; } };
    animations.push(animation);
    return animation;
  };
  const state = {
    status: 'active', phase: 'active', activity: 'reading',
    reading: { id: 'p1', title: 'Read', sentences: ['Read.'] }
  };
  context.render(state);
  const cue = { id: 'c1', text: 'Slow down', sent_at: new Date().toISOString() };
  context.render({ ...state, reading: { ...state.reading, cue } });
  assert.equal(animations.length, 1);
  assert.equal(animations[0].options.iterations, 2);
  assert.ok(animations[0].options.duration >= 1000);
  assert.ok(parseFloat(animations[0].frames[1].transform.slice(6)) <= 1.03);
  context.render({ ...state, reading: { ...state.reading, cue } });
  assert.equal(animations.length, 1, 'Polling must not replay the pulse.');
  context.render({ ...state, reading: { ...state.reading, cue: { ...cue, id: 'c2' } } });
  assert.equal(animations.length, 2);
  assert.equal(animations[0].cancelled, true);
  context.render({ ...state, paused: true });
  assert.equal(animations[1].cancelled, true);
  reducedMotion = true;
  context.render(state);
  context.render({ ...state, reading: { ...state.reading, cue: { ...cue, id: 'c3' } } });
  assert.equal(animations.length, 2);
  assert.equal(element('menteeReadingCue').classList.contains('is-visible'), true);
});

test('hidden Taboo cards retain the game and timer but block mentee actions until shown', async () => {
  const { context, element } = engineerHarness();
  const state = {
    status: 'active', phase: 'active', activity: 'taboo', card_index: 1,
    timer_seconds: 90, timer_remaining: 45, timer_running: false,
    current_card: { card_visible: false, timer_visible: true }
  };
  context.render(state);
  assert.equal(element('engineerGame').classList.contains('is-hidden'), false);
  assert.equal(element('engineerHiddenCard').classList.contains('is-hidden'), false);
  assert.equal(element('engineerCard').classList.contains('is-hidden'), true);
  assert.equal(element('engineerActions').classList.contains('is-hidden'), true);
  assert.equal(element('engineerTimerCell').classList.contains('is-hidden'), false);
  assert.equal(element('engineerTimer').textContent, '00:45');
  assert.equal(element('engineerGuessed').disabled, true);
  await context.submitAction('correct');
  context.render({ ...state, current_card: { target: 'Word', forbidden: ['First'], timer_visible: true, card_visible: true } });
  assert.equal(element('engineerHiddenCard').classList.contains('is-hidden'), true);
  assert.equal(element('engineerCard').classList.contains('is-hidden'), false);
  assert.equal(element('engineerActions').classList.contains('is-hidden'), false);
  assert.equal(element('engineerGuessed').disabled, false);
  context.render(state);
  assert.equal(element('engineerTarget').textContent, '');
  assert.deepEqual(element('engineerForbidden').children, []);
});

test('session pause blanks all activity and blocks actions until prepared content resumes', async () => {
  const { context, element } = engineerHarness();
  const taboo = {
    status: 'active', phase: 'active', activity: 'taboo', card_index: 1,
    timer_seconds: 90, timer_remaining: 24, timer_running: true,
    current_card: { target: 'Word', forbidden: ['First'], timer_visible: true }
  };
  context.render(taboo);
  const paused = { id: 'one', status: 'active', phase: 'active', paused: true, pause_revision: 1 };
  context.render(paused);
  assert.equal(element('engineerActivityArea').inert, true);
  assert.equal(element('engineerActivityArea').classList.contains('is-hidden'), true);
  assert.equal(element('engineerTarget').textContent, '');
  assert.deepEqual(element('engineerForbidden').children, []);
  assert.equal(element('engineerGuessed').disabled, true);
  await context.submitAction('correct');
  context.renderTimer();
  assert.equal(element('engineerTimer').textContent, '00:24');
  context.render({ ...paused, pause_revision: 1, updated_at: 'private preparation' });
  assert.equal(element('engineerActivityArea').classList.contains('is-hidden'), true);
  const reading = {
    ...taboo, paused: false, activity: 'reading', timer_running: false,
    reading: { id: 'prepared', title: 'Prepared privately', sentences: ['New text.'], highlight: 0,
      cue: { id: 'old', text: 'Slow down', sent_at: new Date().toISOString() } }
  };
  context.render(reading);
  assert.equal(element('engineerActivityArea').inert, false);
  assert.equal(element('engineerActivityArea').classList.contains('is-hidden'), false);
  assert.equal(element('engineerReading').classList.contains('is-hidden'), false);
  assert.equal(element('menteeReadingTitle').textContent, 'Prepared privately');
  assert.deepEqual(element('menteePassage').children, ['New text.']);
  assert.equal(element('menteeReadingCue').classList.contains('is-visible'), false);
  context.render(paused);
  assert.equal(element('menteeReadingTitle').textContent, '');
  assert.deepEqual(element('menteePassage').children, []);
});

test('offline status survives renders and outcomes remain disabled until a successful refresh', () => {
  const { context, element } = engineerHarness();
  vm.runInContext('serviceConnection = {};', context);
  const state = {
    status: 'active', phase: 'active', activity: 'taboo', card_index: 1,
    timer_seconds: 0, current_card: { target: 'Word', forbidden: ['First'] }
  };
  context.renderServiceConnection('offline');
  context.render(state);
  assert.equal(element('engineerConnection').textContent, 'Offline');
  assert.equal(element('engineerGuessed').disabled, true);
  context.renderServiceConnection('reconnecting');
  context.render(state);
  assert.equal(element('engineerGuessed').disabled, true);
  context.renderServiceConnection('polling');
  context.render(state);
  assert.equal(element('engineerGuessed').disabled, false);
});

test('sentence rendering uses text nodes and exposes keyboard buttons only on mentor view', () => {
  const priorDocument = globalThis.document;
  globalThis.document = {
    createTextNode(text) { return { textContent: text }; },
    createElement(tag) {
      return { tag, classList: { toggle() {} }, setAttribute() {},
        addEventListener(_name, listener) { this.click = listener; } };
    }
  };
  try {
    const container = { replaceChildren(...children) { this.children = children; } };
    let selected;
    renderPassage(container, ['<img src=x onerror=alert(1)>'], null, index => { selected = index; });
    assert.equal(container.children[0].tag, 'button');
    assert.equal(container.children[0].textContent, '<img src=x onerror=alert(1)>');
    container.children[0].click();
    assert.equal(selected, 0);
    renderPassage(container, ['Read.'], 0);
    assert.equal(container.children[0].tag, 'span');
    assert.equal(container.children[0].click, undefined);
    renderPassage(container, ['First.\n\n', 'Second. '], null, () => {});
    assert.equal(container.children.map(node => node.textContent).join(''), 'First.\n\nSecond. ');
    assert.equal(container.children[1].textContent, '\n\n');
  } finally { globalThis.document = priorDocument; }
});

test('a rejected activity switch restarts the running Taboo timer', async () => {
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      value: '', handlers: {}, append() {}, replaceChildren() {},
      addEventListener(name, handler) { this.handlers[name] = handler; }
    });
    return elements.get(id);
  }
  const context = vm.createContext({
    document: { getElementById: element }, window: { addEventListener() {} },
    READING_PASSAGES: [], READING_RATINGS: [], stops: 0, starts: 0, running: null
  });
  const source = fs.readFileSync(new URL('../assets/admin.js', import.meta.url), 'utf8')
    .replace(/^import .*;\r?\n/gm, '').replace(/\ninit\(\);\s*$/, '');
  vm.runInContext(`${source}
    activeSession = { timer_running: true, activity: 'taboo' };
    saveSessionNotes = async () => {};
    stopLocalTimer = () => { stops++; };
    startLocalTimer = () => { starts++; };
    readingAction = async () => { throw new Error('Pending result'); };
    runReadingAction = work => { running = work(); };
    initReadingControls();
  `, context);
  element('activitySelect').value = 'reading';
  element('activitySelect').handlers.change();
  await assert.rejects(context.running, /Pending result/);
  assert.equal(context.stops, 1);
  assert.equal(context.starts, 1);
});
