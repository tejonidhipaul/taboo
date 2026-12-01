import { THEME_LABELS } from './cards.js?v=2026112705';
import { createSupabaseClient, fitTextToWidth, formatTimer, setAnimatedVisibility, celebrate, updateTimerAlert, connectSessionPresence, trackServiceConnection } from './common.js?v=2026120103';
import { renderPassage, freshReadingCue, freshReadingFocus } from './reading.js?v=2026120111';

const $ = (id) => document.getElementById(id);
const sessionId = new URLSearchParams(location.search).get('s');
let supabaseClient;
let pollHandle;
let stopPresence = null;
let fetching = false;
let lastState = null;
let lastCardIndex = null;
let timerVisible = false;
let timerObservedAt = 0;
let timerConnected = false;
let submittingAction = false;
let waitingCardIndex = null;
let celebratedCardIndex = null;
let readingRenderKey = '';
let readingPassageVisible = null;
let readingVisibilityRevision = 0;
let lastReadingFocusId = null;
let pendingReadingFocus = null;
let lastCueId = null;
let suppressReadingCue = true;
let cueTimeout = null;
let cueAnimation = null;
let renderedPauseState = null;
let serviceConnection = null;
let serviceStatus = 'reconnecting';
const dismissedIntroductions = new Map();
let introductionActivity = null;
let introductionStorageUnavailable = false;

function introductionKey(state) {
  return `say-it-introduction:${state.id || sessionId}:${state.activity || 'taboo'}`;
}

function reportIntroductionStorageError(error) {
  console.warn('Activity introductions cannot be remembered across reloads.', error);
  introductionStorageUnavailable = true;
  $('introductionStorageWarning').textContent = 'This browser cannot remember introductions across reloads. You may see them again after refreshing.';
}

function needsIntroduction(state) {
  const key = introductionKey(state);
  if (!dismissedIntroductions.has(key)) {
    let dismissed = false;
    if (!introductionStorageUnavailable) {
      try { dismissed = sessionStorage.getItem(key) === 'dismissed'; }
      catch (error) { reportIntroductionStorageError(error); }
    }
    dismissedIntroductions.set(key, dismissed);
  }
  return !dismissedIntroductions.get(key);
}

function showIntroduction(state) {
  const activity = state.activity || 'taboo';
  const entering = introductionActivity !== activity || renderedPauseState === true;
  clearReadingCue();
  pendingReadingFocus = null;
  suppressReadingCue = true;
  $('introductionTitle').textContent = activity === 'reading' ? 'Reading aloud' : 'Taboo';
  $('tabooIntroduction').classList.toggle('is-hidden', activity !== 'taboo');
  $('readingIntroduction').classList.toggle('is-hidden', activity !== 'reading');
  $('engineerGuessed').disabled = true;
  $('engineerTaboo').disabled = true;
  showOnly('engineerIntroduction');
  if (entering) $('introductionTitle').focus({ preventScroll: true });
}

function continueActivity() {
  if (!lastState || lastState.paused || lastState.status === 'ended' || lastState.phase === 'ended'
    || introductionActivity !== (lastState.activity || 'taboo')) return;
  const key = introductionKey(lastState);
  dismissedIntroductions.set(key, true);
  if (!introductionStorageUnavailable) {
    try { sessionStorage.setItem(key, 'dismissed'); }
    catch (error) { reportIntroductionStorageError(error); }
  }
  introductionActivity = null;
  render(lastState);
}

function serviceAvailable() {
  return !serviceConnection || serviceStatus === 'connected' || serviceStatus === 'polling';
}

function renderServiceConnection(status) {
  serviceStatus = status;
  const label = { connected: 'Connected', polling: 'Connected · polling fallback', reconnecting: 'Reconnecting', offline: 'Offline' };
  $('engineerConnection').textContent = label[status];
  $('engineerConnection').dataset.state = status;
  if (!serviceAvailable()) {
    timerConnected = false;
    suppressReadingCue = true;
    clearReadingCue();
    pendingReadingFocus = null;
  }
  const unavailable = !serviceAvailable() || !lastState || lastState.paused || Boolean(introductionActivity)
    || lastState.activity === 'reading' || lastState.current_card?.card_visible === false
    || Boolean(lastState.pending_mentee_action) || submittingAction || waitingCardIndex !== null;
  $('engineerGuessed').disabled = unavailable;
  $('engineerTaboo').disabled = unavailable;
}

function renderPauseState(paused) {
  $('engineerActivityArea').inert = paused;
  if (paused) {
    clearReadingCue();
    pendingReadingFocus = null;
    $('engineerGuessed').disabled = true;
    $('engineerTaboo').disabled = true;
  }
  setAnimatedVisibility($('engineerActivityArea'), !paused, {
    immediate: renderedPauseState === null,
    onHidden: () => {
      $('engineerTarget').textContent = '';
      $('engineerForbidden').replaceChildren();
      $('engineerClueText').textContent = '';
      $('menteeReadingTitle').textContent = '';
      $('menteePassage').replaceChildren();
      $('menteeReadingCue').textContent = '';
      readingRenderKey = '';
    }
  });
  renderedPauseState = paused;
}

function clearReadingCue() {
  clearTimeout(cueTimeout);
  cueAnimation?.cancel();
  cueAnimation = null;
  $('menteeReadingCue').classList.remove('is-visible');
}

function renderReadingVisibility(visible, immediate) {
  if (!immediate && readingPassageVisible === visible) return;
  readingPassageVisible = visible;
  const revision = ++readingVisibilityRevision;
  const outgoing = $(visible ? 'menteeReadingWaiting' : 'menteeReadingContent');
  const incoming = $(visible ? 'menteeReadingContent' : 'menteeReadingWaiting');
  setAnimatedVisibility(outgoing, false, {
    immediate: immediate || outgoing.classList.contains('is-hidden'),
    onHidden: () => {
      if (revision !== readingVisibilityRevision) return;
      if (!visible) {
        $('menteeReadingTitle').textContent = '';
        $('menteePassage').replaceChildren();
      }
      setAnimatedVisibility(incoming, true, { immediate });
      applyReadingFocus();
    }
  });
}

function applyReadingFocus() {
  if (!pendingReadingFocus) return;
  if (!serviceAvailable() || lastState?.paused || introductionActivity
    || lastState?.activity !== 'reading' || lastState.status === 'ended'
    || !freshReadingFocus(pendingReadingFocus, null, lastState.reading)) {
    pendingReadingFocus = null;
    return;
  }
  if ($('engineerReading').classList.contains('is-hidden')
    || $('menteeReadingContent').classList.contains('is-hidden')) return;
  const sentence = $('menteePassage').querySelector('.is-highlighted');
  pendingReadingFocus = null;
  if (!sentence) {
    console.warn('Cannot center the highlighted reading sentence: it is not rendered.');
    return;
  }
  sentence.scrollIntoView({
    block: 'center', inline: 'nearest',
    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
  });
}

function renderReading(state) {
  const passage = state.reading || {};
  const key = `${passage.id || ''}:${passage.highlight}`;
  const passageVisible = Boolean(passage.id);
  const immediate = readingRenderKey === '';
  if (passage.focus?.id !== lastReadingFocusId) {
    pendingReadingFocus = !suppressReadingCue && freshReadingFocus(passage.focus, lastReadingFocusId, passage)
      ? passage.focus : null;
    if (passage.focus?.id) lastReadingFocusId = passage.focus.id;
  }
  if (pendingReadingFocus?.id !== passage.focus?.id) pendingReadingFocus = null;
  if (passageVisible && readingRenderKey !== key) {
    $('menteeReadingTitle').textContent = passage.title;
    renderPassage($('menteePassage'), passage.sentences || [], passage.highlight);
  }
  renderReadingVisibility(passageVisible, immediate);
  readingRenderKey = key;
  const cue = passage.cue;
  if (!passage.id) {
    clearReadingCue();
    $('menteeReadingCue').textContent = '';
  } else if (suppressReadingCue) {
    clearReadingCue();
  } else if (freshReadingCue(cue, lastCueId)) {
    clearReadingCue();
    const element = $('menteeReadingCue');
    element.textContent = cue.text;
    element.classList.add('is-visible');
    if (typeof element.animate === 'function' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      cueAnimation = element.animate([
        { transform: 'scale(1)', boxShadow: '0 0 0 0 rgba(126, 158, 52, 0)' },
        { transform: 'scale(1.025)', boxShadow: '0 0 0 6px rgba(126, 158, 52, 0.18)' },
        { transform: 'scale(1)', boxShadow: '0 0 0 0 rgba(126, 158, 52, 0)' }
      ], { duration: 1400, iterations: 2, easing: 'ease-in-out' });
    }
    cueTimeout = setTimeout(clearReadingCue, Math.max(0, 6000 - (Date.now() - Date.parse(cue.sent_at))));
  }
  if (cue?.id) lastCueId = cue.id;
  suppressReadingCue = false;
  showOnly('engineerReading');
  applyReadingFocus();
}

function showOnly(panel) {
  introductionActivity = panel === 'engineerIntroduction' ? lastState.activity || 'taboo' : null;
  ['engineerLoading', 'engineerError', 'engineerWaiting', 'engineerIntroduction', 'engineerGame', 'engineerReading', 'engineerEnded'].forEach((id) => $(id).classList.toggle('is-hidden', id !== panel));
  renderPauseState(false);
}

function setCardText(element, text) {
  element.replaceChildren(...text.split(/(\s+)/).filter(Boolean).map((part) => {
    if (/^\s+$/.test(part)) return document.createTextNode(part);
    return Object.assign(document.createElement('span'), { className: 'card-word', textContent: part });
  }));
}

function fitCardWords() {
  if ($('engineerGame').classList.contains('is-hidden')) return;
  document.querySelectorAll('#engineerCard .card-word').forEach(fitTextToWidth);
}

function renderTimer() {
  if (!lastState || lastState.paused || introductionActivity || lastState.phase !== 'active' || lastState.activity === 'reading') return;
  const timerCell = $('engineerTimerCell');
  if (Number(lastState.timer_seconds) === 0) {
    $('engineerTimer').textContent = 'Untimed';
    updateTimerAlert(timerCell, 0, 0, false);
    return;
  }
  const elapsed = lastState.timer_running && timerConnected
    ? Math.floor(Math.max(0, Date.now() - timerObservedAt) / 1000)
    : 0;
  const remaining = Math.max(0, Number(lastState.timer_remaining) - elapsed);
  $('engineerTimer').textContent = formatTimer(remaining);
  if (remaining <= 5) timerCell.classList.remove('timer-pulse');
  updateTimerAlert(timerCell, lastState.timer_seconds, remaining, lastState.timer_running && timerConnected);
}

function render(state) {
  if (state.paused && state.status !== 'ended') {
    lastState = state;
    timerConnected = false;
    suppressReadingCue = true;
    renderPauseState(true);
    return;
  }
  const waiting = state.activity !== 'reading' && (state.phase !== 'active'
    || (!state.current_card?.target && state.current_card?.card_visible !== false));
  const introductionRequired = state.status !== 'ended' && state.phase !== 'ended' && !waiting && needsIntroduction(state);
  const activityChanged = Boolean(lastState && lastState.activity !== state.activity);
  if (activityChanged) {
    waitingCardIndex = null;
    $('engineerActionStatus').textContent = '';
    clearReadingCue();
    readingRenderKey = '';
    pendingReadingFocus = null;
  }
  if (!introductionRequired && !introductionActivity && lastState && lastState.id === state.id && Number(state.score_correct) > Number(lastState.score_correct)
      && celebratedCardIndex !== Number(lastState.card_index)) {
    celebrate($('engineerActions'));
    celebratedCardIndex = Number(lastState.card_index);
  }
  lastState = state;
  timerObservedAt = Date.now();
  timerConnected = serviceAvailable();
  const cardIndex = Number(state.card_index || 0);
  const firstCard = lastCardIndex === null;
  const cardChanged = !firstCard && cardIndex !== lastCardIndex;
  if (lastCardIndex !== null && cardIndex !== lastCardIndex) {
    waitingCardIndex = null;
    $('engineerActionStatus').textContent = '';
  }
  if (lastCardIndex !== null && cardIndex > 0 && cardIndex !== lastCardIndex) {
    const cardElement = $('engineerCard');
    cardElement.classList.remove('card-flip');
    void cardElement.offsetWidth;
    cardElement.classList.add('card-flip');
  }
  lastCardIndex = cardIndex;
  if (state.status === 'ended' || state.phase === 'ended') { clearReadingCue(); showOnly('engineerEnded'); return; }
  if (introductionRequired) { showIntroduction(state); return; }
  if (state.activity === 'reading') { renderReading(state); return; }
  suppressReadingCue = false;
  const card = state.current_card || {};
  const cardVisible = card.card_visible !== false;
  if (state.phase !== 'active' || (!card.target && cardVisible)) {
    const name = state.engineer_name?.trim();
    $('waitingGreeting').textContent = name ? `Welcome, ${name}!` : 'Welcome!';
    $('waitingName').textContent = 'Your mentor will start an activity when ready.';
    showOnly('engineerWaiting');
    return;
  }
  $('engineerTheme').textContent = THEME_LABELS[state.mode] || state.mode;
  if (cardVisible) {
    setCardText($('engineerTarget'), card.target);
    $('engineerForbidden').replaceChildren(...(card.forbidden || []).map((entry) => {
      const element = document.createElement('span');
      setCardText(element, entry);
      return element;
    }));
  }
  const visibilityOptions = { immediate: firstCard || cardChanged };
  setAnimatedVisibility($('engineerCard'), cardVisible, {
    ...visibilityOptions,
    onHidden: () => {
      $('engineerTarget').textContent = '';
      $('engineerForbidden').replaceChildren();
      $('engineerClueText').textContent = '';
    }
  });
  setAnimatedVisibility($('engineerActions'), cardVisible, visibilityOptions);
  setAnimatedVisibility($('engineerHiddenCard'), !cardVisible, visibilityOptions);
  if (card.clue) $('engineerClueText').textContent = card.clue;
  setAnimatedVisibility($('engineerClue'), Boolean(card.clue), {
    immediate: firstCard || cardChanged,
    expand: true,
    onHidden: () => { $('engineerClueText').textContent = ''; }
  });
  $('engineerRound').textContent = state.card_index || 1;
  const showTimer = card.timer_visible === true;
  const timerCell = $('engineerTimerCell');
  setAnimatedVisibility(timerCell, showTimer);
  if (showTimer && !timerVisible) {
    timerCell.classList.remove('timer-pulse');
    void timerCell.offsetWidth;
    timerCell.classList.add('timer-pulse');
  }
  timerVisible = showTimer;
  renderTimer();
  $('engineerScore').textContent = state.score_correct || 0;
  const pending = Boolean(state.pending_mentee_action) || waitingCardIndex === cardIndex;
  $('engineerGuessed').disabled = !serviceAvailable() || !cardVisible || submittingAction || pending;
  $('engineerTaboo').disabled = !serviceAvailable() || !cardVisible || submittingAction || pending;
  if (pending) $('engineerActionStatus').textContent = 'Recorded. Waiting for the mentor console to show the next card…';
  showOnly('engineerGame');
  fitCardWords();
}

async function submitAction(action) {
  if (!serviceAvailable() || !lastState || lastState.paused || introductionActivity || lastState.activity === 'reading' || lastState.current_card?.card_visible === false
    || submittingAction || waitingCardIndex !== null || lastState.pending_mentee_action) return;
  const cardIndex = Number(lastState.card_index);
  submittingAction = true;
  $('engineerGuessed').disabled = true;
  $('engineerTaboo').disabled = true;
  $('engineerActionStatus').textContent = 'Recording your result…';
  try {
    const { error } = await supabaseClient.rpc('submit_mentee_action', {
      p_session_id: sessionId, p_card_index: cardIndex, p_action: action
    });
    if (error) throw error;
    if (Number(lastState.card_index) === cardIndex) {
      if (action === 'correct' && celebratedCardIndex !== cardIndex) {
        celebrate($('engineerActions'));
        celebratedCardIndex = cardIndex;
      }
      waitingCardIndex = cardIndex;
      $('engineerActionStatus').textContent = 'Recorded. Waiting for the mentor console to show the next card…';
    }
    await fetchState();
  } catch (error) {
    $('engineerActionStatus').textContent = error.message || 'Could not record the result. Check your connection and try again.';
    await fetchState();
  } finally {
    submittingAction = false;
    if (serviceAvailable() && !lastState?.paused && !introductionActivity && lastState?.phase === 'active' && lastState.activity !== 'reading' && lastState.current_card?.card_visible !== false
      && !lastState.pending_mentee_action && waitingCardIndex === null) {
      $('engineerGuessed').disabled = false;
      $('engineerTaboo').disabled = false;
    }
  }
}

async function fetchState() {
  if (fetching || !supabaseClient) return;
  fetching = true;
  try {
    const { data, error } = await supabaseClient.rpc('get_public_session_state', { p_session_id: sessionId });
    if (error) throw error;
    if (!data) throw new Error('This session does not exist.');
    serviceConnection?.succeeded();
    render(data);
    if (!stopPresence) {
      stopPresence = connectSessionPresence(supabaseClient, sessionId, 'mentee', () => {}, (error) => {
        console.error(error);
      });
    }
  } catch (error) {
    serviceConnection?.failed();
    timerConnected = false;
    suppressReadingCue = true;
    clearReadingCue();
    renderTimer();
    if (!lastState) {
      $('engineerErrorTitle').textContent = 'Unable to join';
      $('engineerErrorText').textContent = error.message || 'Check the session link with your mentor.';
      showOnly('engineerError');
    }
    if (!serviceConnection) $('engineerConnection').textContent = 'Reconnecting…';
  } finally { fetching = false; }
}

async function init() {
  if (!sessionId || !/^[0-9a-f-]{36}$/i.test(sessionId)) {
    $('engineerErrorTitle').textContent = 'Invalid session link';
    $('engineerErrorText').textContent = 'Ask your mentor to share the complete engineer link again.';
    showOnly('engineerError');
    return;
  }
  try {
    supabaseClient = await createSupabaseClient();
    serviceConnection = trackServiceConnection(renderServiceConnection, () => { void fetchState(); });
    await fetchState();
    supabaseClient.channel(`session:${sessionId}`)
      .on('broadcast', { event: 'session_changed' }, fetchState)
      .subscribe((status) => {
        if (status !== 'SUBSCRIBED') { suppressReadingCue = true; clearReadingCue(); }
        serviceConnection.realtime(status);
      });
    const poll = async () => {
      await fetchState();
      const interval = lastState?.timer_running && lastState.current_card?.timer_visible ? 1000 : 3000;
      pollHandle = setTimeout(poll, interval);
    };
    pollHandle = setTimeout(poll, lastState?.timer_running && lastState.current_card?.timer_visible ? 1000 : 3000);
    const timerHandle = setInterval(renderTimer, 250);
    window.addEventListener('beforeunload', () => {
      clearTimeout(pollHandle);
      clearInterval(timerHandle);
      if (stopPresence) void stopPresence();
      serviceConnection?.dispose();
    });
  } catch (error) {
    $('engineerErrorTitle').textContent = 'Unable to connect';
    $('engineerErrorText').textContent = error.message || 'Check the link and try again.';
    showOnly('engineerError');
    serviceConnection?.failed();
    if (!serviceConnection) $('engineerConnection').textContent = 'Reconnecting';
  }
}

window.addEventListener('resize', fitCardWords);
$('engineerTimerCell').addEventListener('animationend', (event) => {
  if (event.animationName === 'timer-pulse') $('engineerTimerCell').classList.remove('timer-pulse');
});
$('engineerGuessed').addEventListener('click', () => submitAction('correct'));
$('engineerTaboo').addEventListener('click', () => submitAction('taboo'));
$('continueActivity').addEventListener('click', continueActivity);
document.fonts.ready.then(fitCardWords);
init();
