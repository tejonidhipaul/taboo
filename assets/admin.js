import { BUILT_IN_CARDS, THEME_LABELS, DIFFICULTY_LABELS, forbiddenCount, eligibleCards } from './cards.js?v=2026112705';
import { createSupabaseClient, randomToken, formatTimer, csvEscape, downloadText, parseCsv, safeFilePart, setAnimatedVisibility, celebrate, updateTimerAlert, connectSessionPresence, trackServiceConnection } from './common.js?v=2026120103';
import { READING_PASSAGES } from './reading-passages.js?v=2026113003';
import { READING_RATINGS, passageSentences, renderPassage } from './reading.js?v=2026120111';

const $ = (id) => document.getElementById(id);
const CUSTOM_KEY = 'say-it-custom-cards-v2';
let supabaseClient;
let activeSession = null;
let adminToken = '';
let mentorCardView = 'hidden';
let timerHandle = null;
let tickBusy = false;
let usedCardIds = new Set();
let refreshHandle = null;
let stopPresence = null;
let refreshBusy = false;
let updateQueue = Promise.resolve();
let renderedSessionId = null;
let renderedCardIndex = null;
let renderedCorrectScore = null;
let readingFeedbackKey = null;
let readingFeedbackSaved = '';
let readingRenderedKey = '';
let passageDraftDirty = false;
let activityGeneration = 0;
let readingBusy = false;
let tabooVisibilityBusy = false;
let sessionPauseBusy = false;
let serviceConnection = null;
let serviceChannel = null;
let serviceStatus = 'reconnecting';

function renderServiceConnection(status) {
  serviceStatus = status;
  const label = { connected: 'Connected', polling: 'Connected · polling fallback', reconnecting: 'Reconnecting', offline: 'Offline' };
  $('mentorServiceConnection').textContent = `Service · ${label[status]}`;
  $('mentorServiceConnection').dataset.state = status;
  $('toggleSessionPause').disabled = sessionPauseBusy || !activeSession || activeSession.status === 'ended'
    || !['connected', 'polling'].includes(status);
}

function feedbackValue() {
  return {
    clarity: $('readingClarity').value, pronunciation: $('readingPronunciation').value,
    pacing: $('readingPacing').value, notes: $('readingNotes').value.trim()
  };
}

async function readingAction(action, payload, expectedRevision = activeSession?.reading_revision || 0) {
  return queueUpdate(async () => {
    if (!activeSession || !adminToken) throw new Error('The session is no longer available.');
    try {
      activeSession = await rpc('admin_reading_action', {
        p_session_id: activeSession.id, p_admin_token: adminToken,
        p_expected_revision: expectedRevision, p_action: action, p_payload: payload
      });
    } catch (error) {
      // Reload the revision after conflicts without replacing locally edited feedback.
      try {
        activeSession = await rpc('admin_get_game_session', { p_session_id: activeSession.id, p_admin_token: adminToken });
        renderSession({ preserveEdits: true });
      } catch (refreshError) {
        $('connectionStatus').textContent = `Refresh failed: ${refreshError.message}`;
      }
      throw error;
    }
    renderSession({ preserveEdits: true });
    return activeSession;
  });
}

async function saveReadingFeedback() {
  if (!readingFeedbackKey || !activeSession?.reading_state?.id) return;
  const feedback = feedbackValue();
  if (JSON.stringify(feedback) === readingFeedbackSaved) return;
  if (readingFeedbackKey !== `${activeSession.id}:${activeSession.reading_state.id}`) {
    throw new Error('The passage changed in another tab. Copy your unsaved feedback, then load the current passage feedback.');
  }
  await readingAction('feedback', feedback);
  readingFeedbackSaved = JSON.stringify(feedback);
  $('readingFeedbackStatus').textContent = 'Reading feedback saved privately.';
}

async function saveSessionNotes({ preserveStaleReading = false } = {}) {
  if (!preserveStaleReading || !readingFeedbackKey
    || readingFeedbackKey === `${activeSession.id}:${activeSession.reading_state?.id}`) await saveReadingFeedback();
  const notes = $('mentorNotes').value.trim();
  if (notes !== (activeSession.review?.notes || '')) {
    await patchSession({ review: { ...(activeSession.review || {}), notes } }, { quiet: true });
  }
}

function renderReadingSession() {
  const reading = activeSession.activity === 'reading';
  const ended = activeSession.status === 'ended';
  $('activitySelect').value = reading ? 'reading' : 'taboo';
  $('activitySelect').disabled = ended || readingBusy;
  $('mentorReading').classList.toggle('is-hidden', !reading);
  $('tabooControls').classList.toggle('is-hidden', reading);
  $('tabooScore').classList.toggle('is-hidden', reading);
  if (!reading) return;
  const state = activeSession.reading_state || {};
  const key = `${activeSession.id}:${state.id || ''}`;
  const feedbackConflict = readingFeedbackKey && readingFeedbackKey !== key
    && JSON.stringify(feedbackValue()) !== readingFeedbackSaved;
  $('loadReadingFeedback').classList.toggle('is-hidden', !feedbackConflict);
  if (feedbackConflict) {
    $('readingFeedbackStatus').textContent = 'The passage changed in another tab. Your unsaved feedback is kept below. Copy it before loading current feedback.';
  } else if (readingFeedbackKey !== key) {
    const feedback = activeSession.review?.reading?.[state.id] || {};
    for (const [field, id] of [['clarity', 'readingClarity'], ['pronunciation', 'readingPronunciation'], ['pacing', 'readingPacing'], ['notes', 'readingNotes']]) {
      $(id).value = feedback[field] || '';
    }
    readingFeedbackKey = state.id ? key : null;
    readingFeedbackSaved = JSON.stringify(feedbackValue());
    $('readingFeedbackStatus').textContent = '';
  }
  const renderKey = `${key}:${state.highlight}:${ended}`;
  if (renderKey !== readingRenderedKey) {
    $('mentorPassageTitle').textContent = state.title || 'No passage selected';
    renderPassage($('mentorPassage'), state.sentences || [], state.highlight,
      ended ? null : index => runReadingAction(() => readingAction('highlight', { index })));
    const source = READING_PASSAGES.find(passage => passage.id === state.source_id);
    $('readingFocus').replaceChildren(...(source?.focus || []).map(text => Object.assign(document.createElement('li'), { textContent: text })));
    $('readingChallengeWords').textContent = source ? `Challenge words: ${source.challengeWords.join(', ')}` : 'Custom passage: use your own coaching notes.';
    readingRenderedKey = renderKey;
  }
  $('readingVisibility').textContent = activeSession.paused ? 'Session paused · prepared privately'
    : state.visible && !ended ? 'Visible to mentee' : 'Hidden from mentee';
  $('togglePassage').textContent = state.visible ? 'Hide passage' : 'Show passage';
  $('togglePassage').setAttribute('aria-pressed', String(Boolean(state.visible)));
  $('togglePassage').setAttribute('aria-label', state.visible ? 'Hide passage from mentee' : 'Show passage to mentee');
  $('togglePassage').disabled = !state.id || ended || readingBusy;
  $('clearHighlight').disabled = !state.id || ended || readingBusy;
  $('focusReadingSentence').disabled = !state.visible || !Number.isInteger(state.highlight)
    || ended || readingBusy || activeSession.paused;
  $('selectPassage').disabled = ended || readingBusy;
  $('saveReadingFeedback').disabled = !state.id || readingBusy;
  document.querySelectorAll('#readingCues button').forEach(button => { button.disabled = !state.visible || ended || readingBusy || activeSession.paused; });
  document.querySelectorAll('#mentorPassage button').forEach(button => { button.disabled = ended || readingBusy; });
}

async function runReadingAction(work) {
  if (readingBusy) return;
  readingBusy = true;
  renderReadingSession();
  $('readingActionStatus').textContent = 'Saving…';
  try {
    await work();
    $('readingActionStatus').textContent = activeSession.paused ? 'Saved · prepared privately' : 'Saved · mentee screen updated';
  } catch (error) {
    $('readingActionStatus').textContent = error.message || 'Reading update failed. Please try again.';
    toast(error.message || 'Reading update failed.');
  } finally {
    readingBusy = false;
    renderReadingSession();
  }
}

function initReadingControls() {
  for (const passage of READING_PASSAGES) {
    $('passageSelect').append(Object.assign(document.createElement('option'), {
      value: passage.id, textContent: `${passage.title} · ${passage.level}`
    }));
  }
  for (const id of ['readingClarity', 'readingPronunciation', 'readingPacing']) {
    $(id).replaceChildren(...READING_RATINGS.map(([value, textContent]) => Object.assign(document.createElement('option'), { value, textContent })));
    $(id).addEventListener('change', () => { $('readingFeedbackStatus').textContent = 'Unsaved feedback'; });
  }
  $('readingNotes').addEventListener('input', () => { $('readingFeedbackStatus').textContent = 'Unsaved feedback'; });
  $('passageSelect').addEventListener('change', () => {
    if (passageDraftDirty && !confirm('Replace the unused passage draft?')) {
      $('passageSelect').value = '';
      return;
    }
    const passage = READING_PASSAGES.find(item => item.id === $('passageSelect').value);
    $('readingTitle').value = passage?.title || '';
    $('readingText').value = passage?.text || '';
    $('passageDetails').textContent = passage ? `${passage.level} · ${passage.difficulty} · ${passage.text.trim().split(/\s+/).length} words` : 'Custom passage · current session only';
    passageDraftDirty = true;
  });
  for (const id of ['readingTitle', 'readingText']) $(id).addEventListener('input', () => {
    passageDraftDirty = true;
    $('passageSelect').value = '';
    $('passageDetails').textContent = 'Custom passage · current session only';
  });
  $('activitySelect').addEventListener('change', () => {
    const activity = $('activitySelect').value;
    runReadingAction(async () => {
      await saveSessionNotes({ preserveStaleReading: activity === 'reading' });
      if (activeSession.activity !== 'reading' && activeSession.pending_mentee_action) await drawCard();
      activityGeneration += 1;
      stopLocalTimer();
      try {
        await readingAction('switch', { activity });
      } finally {
        if (activeSession?.timer_running && activeSession.activity !== 'reading') startLocalTimer();
      }
    });
  });
  $('selectPassage').addEventListener('click', () => runReadingAction(async () => {
    const title = $('readingTitle').value.trim();
    const text = $('readingText').value;
    if (!title || title.length > 160) throw new Error('Enter a passage title between 1 and 160 characters.');
    const sentences = passageSentences(text);
    await saveReadingFeedback();
    await readingAction('select', { title, text, sentences, source_id: $('passageSelect').value || null });
    passageDraftDirty = false;
  }));
  $('togglePassage').addEventListener('click', () => runReadingAction(() => readingAction('visibility', { visible: !activeSession.reading_state?.visible })));
  $('clearHighlight').addEventListener('click', () => runReadingAction(() => readingAction('highlight', { index: null })));
  $('focusReadingSentence').addEventListener('click', () => runReadingAction(() => readingAction('focus', {})));
  $('saveReadingFeedback').addEventListener('click', () => runReadingAction(saveReadingFeedback));
  $('loadReadingFeedback').addEventListener('click', () => {
    if (!confirm('Discard the displayed unsaved feedback and load feedback for the current passage?')) return;
    readingFeedbackKey = null;
    renderReadingSession();
  });
  $('readingCues').addEventListener('click', event => {
    const button = event.target.closest('button[data-cue]');
    if (button) runReadingAction(async () => {
      await readingAction('cue', { cue: button.dataset.cue });
      toast(`Cue sent: ${button.dataset.cue}`);
    });
  });
  window.addEventListener('beforeunload', event => {
    if (passageDraftDirty || (readingFeedbackKey && JSON.stringify(feedbackValue()) !== readingFeedbackSaved)
      || (activeSession && $('mentorNotes').value.trim() !== (activeSession.review?.notes || ''))) {
      event.preventDefault();
      event.returnValue = '';
    }
  });
}

function showOnly(panel) {
  ['loadingPanel', 'authPanel', 'setupPanel', 'livePanel'].forEach((id) => $(id).classList.toggle('is-hidden', id !== panel));
}

function toast(message) {
  $('toast').textContent = message;
  $('toast').classList.add('show');
  clearTimeout(toast.timeout);
  toast.timeout = setTimeout(() => $('toast').classList.remove('show'), 2600);
}

function setBusy(button, busy, busyText) {
  if (!button.dataset.label) button.dataset.label = button.textContent;
  button.disabled = busy;
  button.textContent = busy ? busyText : button.dataset.label;
}

function customCards() {
  try {
    const parsed = JSON.parse(localStorage.getItem(CUSTOM_KEY) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

function isOneOrTwoWords(value) {
  return value.trim().split(/\s+/).filter(Boolean).length <= 2;
}

function saveCustomCards(cards) {
  localStorage.setItem(CUSTOM_KEY, JSON.stringify(cards));
  renderCustomCount();
}

function allCards() { return [...BUILT_IN_CARDS, ...customCards()]; }

function renderCustomCount() {
  const count = customCards().length;
  $('customCount').textContent = `${count} custom card${count === 1 ? '' : 's'}`;
}

function cleanCard(card, difficulty) {
  return {
    id: card.id,
    target: card.target,
    theme: card.theme,
    category: card.category || 'Custom card',
    level: card.level || difficulty,
    forbidden: card.forbidden.slice(0, forbiddenCount(difficulty)),
    explanation: card.explanation,
    hint: card.hint || card.explanation
  };
}

function chooseCard(theme, difficulty) {
  let pool = eligibleCards(allCards(), theme);
  if (!pool.length) throw new Error('No cards are available for this theme.');
  let available = pool.filter((card) => !usedCardIds.has(card.id));
  if (!available.length) { usedCardIds.clear(); available = pool; }
  const card = available[Math.floor(Math.random() * available.length)];
  usedCardIds.add(card.id);
  return cleanCard(card, difficulty);
}

async function rpc(name, parameters) {
  let result;
  try { result = await supabaseClient.rpc(name, parameters); }
  catch (error) { serviceConnection?.failed(); throw error; }
  if (result.error) {
    if (/fetch|network|offline|timeout|load failed|connection/i.test(result.error.message || '')) serviceConnection?.failed();
    throw result.error;
  }
  serviceConnection?.succeeded();
  return result.data;
}

function queueUpdate(work) {
  const result = updateQueue.then(work);
  updateQueue = result.catch(() => {});
  return result;
}

async function patchSession(patch, { quiet = false, cardIndex = typeof patch === 'function' || 'current_card' in patch || 'timer_remaining' in patch || ('timer_running' in patch && !('status' in patch)) ? activeSession?.card_index : null, pauseRevision = activeSession?.pause_revision || 0 } = {}) {
  try {
    const updated = await queueUpdate(async () => {
      if (!activeSession || !adminToken) throw new Error('The session is no longer available.');
      if (cardIndex !== null && activeSession.card_index !== cardIndex) throw new Error('The card changed before this update was applied.');
      const changes = typeof patch === 'function' ? patch(activeSession) : patch;
      if (!changes) return null;
      activeSession = await rpc('admin_patch_game_session', {
        p_session_id: activeSession.id,
        p_admin_token: adminToken,
        p_patch: { ...changes, _pause_revision: pauseRevision, ...(cardIndex !== null ? { _card_index: cardIndex } : {}) }
      });
      renderSession({ preserveEdits: true });
      return activeSession;
    });
    if (!quiet && updated) $('connectionStatus').textContent = activeSession.paused ? 'Saved · prepared privately' : 'Saved · engineer screen updated';
    return updated;
  } catch (error) {
    $('connectionStatus').textContent = 'Update failed';
    throw error;
  }
}

function sessionTokenKey(id) { return `say-it-admin-token-${id}`; }

async function loadSession(id) {
  adminToken = localStorage.getItem(sessionTokenKey(id)) || '';
  if (!adminToken) throw new Error('This browser does not have the control key for that session. Create a new session here.');
  activeSession = await rpc('admin_get_game_session', { p_session_id: id, p_admin_token: adminToken });
  const currentId = activeSession.current_card?.id;
  if (currentId) usedCardIds.add(currentId);
  mentorCardView = 'hidden';
  showOnly('livePanel');
  renderSession();
  if (activeSession.timer_running && !activeSession.paused) startLocalTimer();
  startSessionRefresh();
}

function engineerLink() {
  return `${location.origin}${location.pathname.replace(/admin\.html$/, '')}engineer.html?s=${encodeURIComponent(activeSession.id)}`;
}

function renderEngineerLink() {
  if (!activeSession) return;
  $('engineerLinkInput').value = engineerLink();
}

async function copyEngineerLink() {
  renderEngineerLink();
  const input = $('engineerLinkInput');
  input.focus();
  input.select();
  try {
    await navigator.clipboard.writeText(input.value);
    toast('Engineer link copied.');
    return;
  } catch {}
  try {
    if (document.execCommand('copy')) {
      toast('Engineer link copied.');
      return;
    }
  } catch {}
  toast('Link selected. Press Ctrl+C to copy it.');
}

function renderSession({ preserveEdits = false } = {}) {
  if (!activeSession) return;
  const sameSession = renderedSessionId === activeSession.id;
  const sameCard = sameSession && renderedCardIndex === activeSession.card_index;
  if (sameSession && !activeSession.paused && activeSession.score_correct > renderedCorrectScore) celebrate($('mentorActions'));
  if (!sameCard) mentorCardView = 'hidden';
  renderedSessionId = activeSession.id;
  renderedCardIndex = activeSession.card_index;
  renderedCorrectScore = activeSession.score_correct;
  renderEngineerLink();
  $('liveTitle').textContent = `${activeSession.engineer_name || 'Engineer'} · ${THEME_LABELS[activeSession.mode] || activeSession.mode}`;
  if (!preserveEdits) {
    $('liveMode').value = activeSession.mode;
    $('liveDifficulty').value = activeSession.difficulty;
  }
  $('timerDisplay').textContent = activeSession.timer_seconds === 0 ? '∞' : formatTimer(activeSession.timer_remaining);
  updateTimerAlert($('timerDisplay'), activeSession.timer_seconds, Number(activeSession.timer_remaining), activeSession.timer_running && activeSession.phase === 'active' && activeSession.status === 'active');
  $('scoreCorrect').textContent = activeSession.score_correct;
  $('scoreSkip').textContent = activeSession.score_skip;
  $('scoreTaboo').textContent = activeSession.score_taboo;
  const attempts = activeSession.score_correct + activeSession.score_skip + activeSession.score_taboo;
  $('successRate').textContent = `${attempts ? Math.round((activeSession.score_correct / attempts) * 100) : 0}%`;
  if (!preserveEdits) $('mentorNotes').value = activeSession.review?.notes || '';

  const selectedNotes = new Set(activeSession.observations || []);
  document.querySelectorAll('#observationChips button').forEach((button) => button.classList.toggle('active', selectedNotes.has(button.dataset.note)));

  const card = activeSession.current_card || {};
  const hasCard = Boolean(card.target);
  const waiting = activeSession.phase === 'waiting' && activeSession.status !== 'ended';
  const ended = activeSession.status === 'ended';
  const reading = activeSession.activity === 'reading';
  const canPlay = hasCard && !waiting && !ended && !reading;
  const menteeCardVisible = card.card_visible !== false;
  $('tabooVisibility').textContent = activeSession.paused ? 'Session paused · prepared privately'
    : canPlay && menteeCardVisible ? 'Visible to mentee' : 'Hidden from mentee';
  $('toggleMenteeCard').textContent = menteeCardVisible ? 'Hide Taboo card' : 'Show Taboo card';
  $('toggleMenteeCard').setAttribute('aria-pressed', String(menteeCardVisible));
  $('toggleMenteeCard').setAttribute('aria-label', menteeCardVisible ? 'Hide Taboo card from mentee' : 'Show Taboo card to mentee');
  $('toggleMenteeCard').disabled = !canPlay || tabooVisibilityBusy;
  $('mentorCardHelp').textContent = activeSession.paused ? 'The session is paused. You can prepare this card privately before resuming.'
    : menteeCardVisible
    ? 'The engineer can see the card. Reveal it only when you need to check or coach.'
    : 'The card is hidden from the mentee. You can still reveal it here to check or coach.';
  $('mentorWaitingCard').classList.toggle('is-hidden', !waiting);
  $('startSession').classList.toggle('is-hidden', !waiting || reading);
  $('startSession').disabled = !waiting || reading;
  $('launchStatus').textContent = ended ? 'Session ended' : activeSession.paused ? 'Session paused'
    : reading ? 'Reading aloud' : waiting ? `Waiting for ${activeSession.engineer_name || 'the engineer'}` : 'Session in progress';
  $('toggleWords').disabled = !canPlay;
  $('toggleForbidden').disabled = !canPlay;
  $('toggleClue').disabled = !canPlay;
  $('correctCard').disabled = !canPlay || activeSession.paused;
  $('skipCard').disabled = !canPlay || activeSession.paused;
  $('tabooCard').disabled = !canPlay || activeSession.paused;
  $('nextCard').disabled = !canPlay;
  const showingCard = mentorCardView !== 'hidden' && hasCard;
  const showingFullCard = mentorCardView === 'full';
  $('cardCategory').classList.toggle('is-hidden', !showingFullCard);
  $('cardTarget').classList.toggle('is-hidden', !showingFullCard);
  $('modelBox').classList.toggle('is-hidden', !showingFullCard);
  setAnimatedVisibility($('hiddenCard'), !waiting && !showingCard, { immediate: !sameCard || waiting || ended });
  setAnimatedVisibility($('revealedCard'), !waiting && showingCard, { immediate: !sameCard || waiting || ended });
  $('toggleWords').textContent = showingFullCard ? 'Hide words' : 'View words';
  $('toggleWords').setAttribute('aria-pressed', String(showingFullCard));
  $('toggleForbidden').textContent = mentorCardView === 'forbidden' ? 'Hide forbidden words' : 'View forbidden words';
  $('toggleForbidden').setAttribute('aria-pressed', String(mentorCardView === 'forbidden'));
  const clueShown = card.clue_shown === true;
  const engineerTimerVisible = card.timer_visible === true;
  $('toggleClue').textContent = clueShown ? 'Hide clue' : 'Show clue';
  $('toggleClue').setAttribute('aria-pressed', String(clueShown));
  $('toggleClue').disabled = !canPlay || !(card.hint || card.explanation);
  $('toggleEngineerTimer').textContent = engineerTimerVisible ? 'Hide timer' : 'Show timer';
  $('toggleEngineerTimer').setAttribute('aria-pressed', String(engineerTimerVisible));
  $('toggleEngineerTimer').disabled = !canPlay;
  if (hasCard) {
    $('cardCategory').textContent = `${card.category} · ${DIFFICULTY_LABELS[activeSession.difficulty]}`;
    $('cardTarget').textContent = card.target;
    $('forbiddenWords').replaceChildren(...card.forbidden.map((word) => Object.assign(document.createElement('span'), { textContent: word })));
    $('modelExplanation').textContent = card.explanation || 'Ask the engineer to explain the purpose, context and next step clearly.';
  }
  $('connectionStatus').textContent = activeSession.status === 'ended' ? 'Session ended' : 'Changes save automatically';
  $('endSession').disabled = ended;
  $('sessionPauseStatus').classList.toggle('is-hidden', !activeSession.paused || ended);
  $('toggleSessionPause').textContent = activeSession.paused ? 'Resume session' : 'Pause session';
  $('toggleSessionPause').setAttribute('aria-pressed', String(Boolean(activeSession.paused)));
  $('toggleSessionPause').disabled = ended || sessionPauseBusy
    || (serviceConnection && !['connected', 'polling'].includes(serviceStatus));
  $('newSession').classList.toggle('is-hidden', !ended);
  $('applyChallenge').disabled = ended || waiting || reading;
  $('startTimer').disabled = !canPlay || activeSession.paused;
  $('pauseTimer').disabled = !canPlay || activeSession.paused;
  $('timerHelp').textContent = activeSession.paused
    ? 'Sets the prepared timer duration without starting it. Resume restarts only a timer that was running before Pause.'
    : 'Starts the timer and shows it to the engineer. While running, adds time.';
  $('resetTimer').disabled = !canPlay;
  $('customTimerSeconds').disabled = !canPlay;
  $('useCustomTimer').disabled = !canPlay;
  $('timer30').disabled = !canPlay;
  $('timer20').disabled = !canPlay;
  $('timer10').disabled = !canPlay;
  renderReadingSession();
}

async function drawCard(overrides = {}, outcome = null, expectedIndex = activeSession?.card_index, pauseRevision = activeSession?.pause_revision || 0) {
  await queueUpdate(async () => {
    if (!activeSession || !adminToken) throw new Error('The session is no longer available.');
    if (activeSession.activity === 'reading') throw new Error('Switch to Taboo before showing a card.');
    if (activeSession.paused && outcome) throw new Error('Resume the session before scoring.');
    if ((activeSession.pause_revision || 0) !== pauseRevision) throw new Error('The pause state changed. Please try again.');
    if (activeSession.card_index !== expectedIndex) throw new Error('The card has already changed.');
    const mode = overrides.mode || activeSession.mode;
    const difficulty = overrides.difficulty || activeSession.difficulty;
    const card = {
      ...chooseCard(mode, difficulty),
      clue_shown: false,
      card_visible: true,
      timer_visible: activeSession.current_card?.timer_visible === true
    };
    activeSession = await rpc('admin_advance_game_session', {
      p_session_id: activeSession.id,
      p_admin_token: adminToken,
      p_card_index: expectedIndex,
      p_next_card: { ...card, _pause_revision: pauseRevision },
      p_outcome: outcome,
      p_mode: mode,
      p_difficulty: difficulty
    });
    mentorCardView = 'hidden';
    stopLocalTimer();
    renderSession({ preserveEdits: true });
    if (activeSession.timer_running && !activeSession.paused) startLocalTimer();
  });
}

async function scoreAndAdvance(kind) {
  await drawCard({}, kind);
}

async function toggleMenteeCard() {
  if (tabooVisibilityBusy) return;
  const sessionId = activeSession?.id;
  const cardIndex = activeSession?.card_index;
  tabooVisibilityBusy = true;
  renderSession({ preserveEdits: true });
  try {
    await queueUpdate(async () => {
      if (!activeSession || activeSession.id !== sessionId || activeSession.card_index !== cardIndex) {
        throw new Error('The card changed. Please try again.');
      }
      activeSession = await rpc('admin_set_taboo_visibility', {
        p_session_id: sessionId, p_admin_token: adminToken, p_card_index: cardIndex,
        p_visible: activeSession.current_card?.card_visible === false
      });
      renderSession({ preserveEdits: true });
    });
  } finally {
    tabooVisibilityBusy = false;
    renderSession({ preserveEdits: true });
  }
}

async function toggleSessionPause() {
  if (sessionPauseBusy || !activeSession) return;
  const sessionId = activeSession.id;
  const revision = activeSession.pause_revision || 0;
  const paused = !activeSession.paused;
  sessionPauseBusy = true;
  activityGeneration += 1;
  stopLocalTimer();
  renderSession({ preserveEdits: true });
  try {
    await queueUpdate(async () => {
      if (!activeSession || activeSession.id !== sessionId) throw new Error('The session changed.');
      activeSession = await rpc('admin_set_session_paused', {
        p_session_id: sessionId, p_admin_token: adminToken,
        p_expected_pause_revision: revision, p_paused: paused
      });
    });
  } catch (error) {
    if (activeSession?.id === sessionId) {
      try { activeSession = await rpc('admin_get_game_session', { p_session_id: sessionId, p_admin_token: adminToken }); }
      catch (refreshError) { $('connectionStatus').textContent = `Refresh failed: ${refreshError.message}`; }
    }
    throw error;
  } finally {
    sessionPauseBusy = false;
    renderSession({ preserveEdits: true });
    if (activeSession?.timer_running && !activeSession.paused && activeSession.activity !== 'reading') startLocalTimer();
  }
}

function onUpdate(id, handler) {
  $(id).addEventListener('click', (event) => {
    handler(event).catch((error) => {
      $('connectionStatus').textContent = 'Update failed';
      toast(error.message || 'The session could not be updated.');
    });
  });
}

function stopSessionRefresh() {
  if (refreshHandle) clearInterval(refreshHandle);
  refreshHandle = null;
  serviceConnection?.dispose();
  serviceConnection = null;
  if (serviceChannel) {
    const channel = serviceChannel;
    serviceChannel = null;
    void supabaseClient.removeChannel(channel).then(result => {
      if (result !== 'ok') console.error('Could not close the service connection channel.');
    }).catch(error => console.error(error));
  }
  if (stopPresence) {
    void stopPresence();
    stopPresence = null;
  }
}

function startSessionRefresh() {
  stopSessionRefresh();
  const sessionId = activeSession.id;
  const tracker = trackServiceConnection(renderServiceConnection, () => { void refresh(); });
  serviceConnection = tracker;
  serviceChannel = supabaseClient.channel(`session:${sessionId}`)
    .on('broadcast', { event: 'session_changed' }, () => { void refresh(); })
    .subscribe(status => { tracker.realtime(status); });
  const badge = $('menteeConnection');
  badge.textContent = 'Mentee · checking connection…';
  badge.classList.remove('is-connected');
  stopPresence = connectSessionPresence(supabaseClient, sessionId, 'mentor', (status) => {
    badge.textContent = status === 'connected' ? 'Mentee · Connected'
      : status === 'waiting' ? 'Mentee · Not connected' : 'Mentee · Connection status unavailable';
    badge.classList.toggle('is-connected', status === 'connected');
  }, (error) => {
    console.error(error);
    badge.textContent = 'Mentee · Connection status unavailable';
    badge.classList.remove('is-connected');
  });
  async function refresh() {
    if (refreshBusy || !activeSession || activeSession.id !== sessionId) return;
    refreshBusy = true;
    try {
      await queueUpdate(async () => {
        if (!activeSession || activeSession.id !== sessionId) return;
        const data = await rpc('admin_get_game_session', { p_session_id: sessionId, p_admin_token: adminToken });
        if (!activeSession || activeSession.id !== sessionId) return;
        if (data.updated_at !== activeSession.updated_at) {
          const pauseChanged = data.pause_revision !== activeSession.pause_revision;
          activeSession = data;
          if (pauseChanged) { activityGeneration += 1; stopLocalTimer(); }
          renderSession({ preserveEdits: true });
        }
        if (activeSession.timer_running && !activeSession.paused && !timerHandle && activeSession.activity !== 'reading') startLocalTimer();
      });
      if (activeSession?.id === sessionId && activeSession.activity !== 'reading' && activeSession.pending_mentee_action) {
        await drawCard({}, null, activeSession.card_index);
      }
    } catch (error) {
      $('connectionStatus').textContent = `Session update failed: ${error.message || 'Check your connection.'}`;
    } finally { refreshBusy = false; }
  }
  refreshHandle = setInterval(refresh, 2000);
  refresh();
}

function stopLocalTimer() {
  if (timerHandle) clearInterval(timerHandle);
  timerHandle = null;
  tickBusy = false;
}

function startLocalTimer() {
  stopLocalTimer();
  timerHandle = setInterval(async () => {
    if (tickBusy || !activeSession?.timer_running || activeSession.paused || activeSession.activity === 'reading') return;
    const cardIndex = activeSession.card_index;
    const sessionId = activeSession.id;
    const generation = activityGeneration;
    const pauseRevision = activeSession.pause_revision || 0;
    tickBusy = true;
    try {
      const updated = await patchSession((session) => {
        if (session.id !== sessionId || session.card_index !== cardIndex || !session.timer_running
          || session.paused || session.activity === 'reading' || generation !== activityGeneration) return null;
        const remaining = Math.max(0, Number(session.timer_remaining) - 1);
        return { timer_remaining: remaining, timer_running: remaining > 0 };
      }, { quiet: true, cardIndex: null, pauseRevision });
      if (updated && updated.timer_remaining === 0 && activeSession?.card_index === cardIndex && !activeSession.timer_running) {
        stopLocalTimer();
        toast('Time is up.');
      }
    } catch (error) {
      stopLocalTimer();
      toast(error.message || 'Timer update failed. Check your connection.');
    }
    finally { tickBusy = false; }
  }, 1000);
}

async function useTimerSeconds(seconds) {
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 2147483647) {
    throw new Error('Enter a whole number of seconds between 1 and 2147483647.');
  }
  const updated = await patchSession((session) => {
    const remaining = session.timer_running ? Number(session.timer_remaining) + seconds : seconds;
    if (remaining > 2147483647) throw new Error('The total timer duration is too large.');
    return {
      timer_seconds: session.timer_running ? session.timer_seconds : seconds,
      timer_remaining: remaining,
      timer_running: !session.paused,
      current_card: { ...session.current_card, timer_visible: true }
    };
  });
  if (updated?.timer_running && !timerHandle) startLocalTimer();
}

async function createLiveSession(event) {
  event.preventDefault();
  const button = $('createSession');
  setBusy(button, true, 'Creating…');
  $('setupError').textContent = '';
  try {
    adminToken = randomToken();
    activeSession = await rpc('create_game_session', {
      p_admin_token: adminToken,
      p_difficulty: $('difficulty').value,
      p_engineer_name: $('engineerName').value.trim(),
      p_mode: $('mode').value,
      p_timer_seconds: Number($('timerSeconds').value)
    });
    if (!activeSession?.id) throw new Error('The session was created without an ID. Re-run the current Supabase upgrade script, then try again.');
    localStorage.setItem(sessionTokenKey(activeSession.id), adminToken);
    history.replaceState({}, '', `admin.html?s=${activeSession.id}`);
    showOnly('livePanel');
    mentorCardView = 'hidden';
    renderSession();
    startSessionRefresh();
    toast('Session created. Share the link, then start when the engineer is ready.');
  } catch (error) {
    $('setupError').textContent = error.message || 'Could not create the session.';
    activeSession = null;
    adminToken = '';
  } finally { setBusy(button, false, 'Creating…'); }
}

async function beginNewSession() {
  if (!activeSession || activeSession.status !== 'ended') throw new Error('End the current session before creating a new one.');
  if (passageDraftDirty && !confirm('Discard the unused passage draft and create a new session?')) return;
  await saveReadingFeedback();
  const notes = $('mentorNotes').value.trim();
  if (notes !== (activeSession.review?.notes || '')) {
    await patchSession({ review: { ...(activeSession.review || {}), notes } }, { quiet: true });
  }
  stopLocalTimer();
  stopSessionRefresh();
  activeSession = null;
  adminToken = '';
  mentorCardView = 'hidden';
  usedCardIds.clear();
  readingFeedbackKey = null;
  readingRenderedKey = '';
  passageDraftDirty = false;
  $('readingTitle').value = '';
  $('readingText').value = '';
  $('passageSelect').value = '';
  $('sessionForm').reset();
  $('setupError').textContent = '';
  history.replaceState({}, '', 'admin.html');
  showOnly('setupPanel');
  $('engineerName').focus();
}

function escapeCsvRows(rows) { return rows.map((row) => row.map(csvEscape).join(',')).join('\n'); }

function exportSummary() {
  const rows = [
    ['Say It! mentoring summary'],
    ['Engineer', activeSession.engineer_name],
    ['Session ID', activeSession.id],
    ['Created', activeSession.created_at],
    ['Theme', THEME_LABELS[activeSession.mode]],
    ['Difficulty', DIFFICULTY_LABELS[activeSession.difficulty]],
    ['Correct', activeSession.score_correct],
    ['Skipped', activeSession.score_skip],
    ['Taboo', activeSession.score_taboo],
    ['Observations', (activeSession.observations || []).join('; ')],
    ['Mentor notes', activeSession.review?.notes || '']
  ];
  for (const feedback of Object.values(activeSession.review?.reading || {})) {
    rows.push([], ['Reading passage', feedback.title],
      ['Clarity', feedback.clarity || 'Not assessed'],
      ['Pronunciation', feedback.pronunciation || 'Not assessed'],
      ['Pacing', feedback.pacing || 'Not assessed'], ['Reading notes', feedback.notes || '']);
  }
  downloadText(`say-it-${safeFilePart(activeSession.engineer_name)}-${new Date().toISOString().slice(0, 10)}.csv`, `\ufeff${escapeCsvRows(rows)}`, 'text/csv;charset=utf-8');
}

function addCustomCard(event) {
  event.preventDefault();
  const target = $('customTarget').value.trim();
  const forbidden = $('customForbidden').value.split(',').map((word) => word.trim()).filter(Boolean);
  if (forbidden.length < 4 || forbidden.length > 6) { $('customStatus').textContent = 'Enter between 4 and 6 forbidden words.'; return; }
  if (!target || !isOneOrTwoWords(target) || forbidden.some((word) => !isOneOrTwoWords(word))) { $('customStatus').textContent = 'Enter a target and keep it and every forbidden entry to one or two words.'; return; }
  const explanation = $('customExplanation').value.trim();
  const hint = $('customHint').value.trim();
  if (!explanation) { $('customStatus').textContent = 'Enter a model explanation.'; return; }
  const cards = customCards();
  cards.push({
    id: `custom-${crypto.randomUUID()}`,
    target,
    theme: $('customTheme').value,
    category: 'Custom card',
    level: 'intermediate',
    forbidden,
    explanation,
    hint
  });
  saveCustomCards(cards);
  $('customCardForm').reset();
  $('customStatus').textContent = 'Custom card added.';
}

function exportCustomCards() {
  const rows = [['target', 'theme', 'forbidden_words', 'explanation', 'hint'], ...customCards().map((card) => [card.target, card.theme, card.forbidden.join(';'), card.explanation, card.hint || ''])];
  downloadText('say-it-custom-cards.csv', `\ufeff${escapeCsvRows(rows)}`, 'text/csv;charset=utf-8');
}

async function importCustomCards(event) {
  const file = event.target.files[0];
  if (!file) return;
  try {
    const rows = parseCsv(await file.text());
    const body = rows[0]?.[0]?.toLowerCase() === 'target' ? rows.slice(1) : rows;
    const imported = body.map((row) => {
      const forbidden = String(row[2] || '').split(/[;|]/).map((word) => word.trim()).filter(Boolean).slice(0, 6);
      if (!row[0]?.trim() || !isOneOrTwoWords(row[0]) || forbidden.some((word) => !isOneOrTwoWords(word)) || !['everyday', 'technical', 'customer'].includes(row[1]?.trim()) || forbidden.length < 4 || !row[3]?.trim()) return null;
      return { id: `custom-${crypto.randomUUID()}`, target: row[0].trim(), theme: row[1].trim(), category: 'Custom card', level: 'intermediate', forbidden, explanation: row[3].trim(), hint: row[4]?.trim() || '' };
    }).filter(Boolean);
    saveCustomCards([...customCards(), ...imported]);
    $('customStatus').textContent = `${imported.length} card${imported.length === 1 ? '' : 's'} imported.`;
  } catch (error) { $('customStatus').textContent = error.message || 'Could not import this CSV.'; }
  event.target.value = '';
}

async function handleSignedIn(user) {
  $('accountEmail').textContent = user.email || 'Mentor';
  $('accountBar').classList.remove('is-hidden');
  const id = new URLSearchParams(location.search).get('s');
  if (id) {
    try { await loadSession(id); }
    catch (error) { toast(error.message); history.replaceState({}, '', 'admin.html'); showOnly('setupPanel'); }
  } else showOnly('setupPanel');
}

function handleSignedOut() {
  stopLocalTimer();
  stopSessionRefresh();
  activeSession = null;
  adminToken = '';
  $('accountBar').classList.add('is-hidden');
  showOnly('authPanel');
}

function wireEvents() {
  $('signInForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    $('authError').textContent = '';
    setBusy($('signInButton'), true, 'Signing in…');
    const { error } = await supabaseClient.auth.signInWithPassword({ email: $('email').value.trim(), password: $('password').value });
    if (error) $('authError').textContent = error.message;
    setBusy($('signInButton'), false, 'Signing in…');
  });
  $('signOut').addEventListener('click', async () => { await supabaseClient.auth.signOut(); history.replaceState({}, '', 'admin.html'); });
  $('sessionForm').addEventListener('submit', createLiveSession);
  onUpdate('newSession', beginNewSession);
  onUpdate('toggleMenteeCard', toggleMenteeCard);
  onUpdate('toggleSessionPause', toggleSessionPause);
  $('toggleWords').addEventListener('click', () => { mentorCardView = mentorCardView === 'full' ? 'hidden' : 'full'; renderSession({ preserveEdits: true }); });
  $('toggleForbidden').addEventListener('click', () => { mentorCardView = mentorCardView === 'forbidden' ? 'hidden' : 'forbidden'; renderSession({ preserveEdits: true }); });
  onUpdate('toggleClue', () => patchSession((session) => ({ current_card: { ...session.current_card, clue_shown: session.current_card.clue_shown !== true } })));
  onUpdate('toggleEngineerTimer', () => patchSession((session) => ({ current_card: { ...session.current_card, timer_visible: session.current_card.timer_visible !== true } })));
  onUpdate('nextCard', () => drawCard());
  onUpdate('correctCard', () => scoreAndAdvance('correct'));
  onUpdate('skipCard', () => scoreAndAdvance('skip'));
  onUpdate('tabooCard', () => scoreAndAdvance('taboo'));
  onUpdate('applyChallenge', () => drawCard({ mode: $('liveMode').value, difficulty: $('liveDifficulty').value }));
  $('engineerLinkInput').addEventListener('click', (event) => event.target.select());
  $('copyLink').addEventListener('click', copyEngineerLink);
  $('startSession').addEventListener('click', async () => {
    const button = $('startSession');
    setBusy(button, true, 'Starting…');
    try {
      await drawCard();
      toast(activeSession.paused ? 'First card prepared privately. Resume when ready.' : 'Session started. The first card is now visible to the engineer.');
    } catch (error) {
      toast(error.message || 'The session could not be started.');
    } finally {
      setBusy(button, false, 'Starting…');
    }
  });
  onUpdate('startTimer', async () => {
    const updated = await patchSession((session) => {
      if (session.timer_seconds === 0) throw new Error('Choose a timer duration first.');
      if (session.paused) throw new Error('Resume the session before starting the timer.');
      return { timer_running: true, timer_remaining: session.timer_remaining > 0 ? session.timer_remaining : session.timer_seconds };
    });
    if (updated?.timer_running && !timerHandle) startLocalTimer();
  });
  onUpdate('pauseTimer', async () => { stopLocalTimer(); await patchSession({ timer_running: false }); });
  onUpdate('resetTimer', async () => { stopLocalTimer(); await patchSession((session) => ({ timer_running: false, timer_remaining: session.timer_seconds })); });
  onUpdate('useCustomTimer', () => useTimerSeconds(Number($('customTimerSeconds').value)));
  onUpdate('timer30', () => useTimerSeconds(30));
  onUpdate('timer20', () => useTimerSeconds(20));
  onUpdate('timer10', () => useTimerSeconds(10));
  onUpdate('endSession', async () => {
    if (!confirm('End this live session? The engineer will see a completion screen.')) return;
    await saveSessionNotes();
    stopLocalTimer();
    await patchSession({ status: 'ended', phase: 'ended', timer_running: false });
    stopSessionRefresh();
    toast('Session ended. You can still export the summary.');
  });
  onUpdate('observationChips', async (event) => {
    const button = event.target.closest('button[data-note]');
    if (!button) return;
    const notes = new Set(activeSession.observations || []);
    notes.has(button.dataset.note) ? notes.delete(button.dataset.note) : notes.add(button.dataset.note);
    await patchSession({ observations: [...notes] }, { quiet: true });
  });
  onUpdate('saveNotes', async () => {
    await saveSessionNotes();
    $('saveStatus').textContent = 'Saved';
    setTimeout(() => { $('saveStatus').textContent = ''; }, 1800);
  });
  $('exportSummary').addEventListener('click', exportSummary);
  $('customCardForm').addEventListener('submit', addCustomCard);
  $('exportCards').addEventListener('click', exportCustomCards);
  $('importCsv').addEventListener('change', importCustomCards);
  $('clearCards').addEventListener('click', () => {
    if (confirm('Delete every custom card stored in this browser?')) { saveCustomCards([]); $('customStatus').textContent = 'Custom cards cleared.'; }
  });
}

async function init() {
  initReadingControls();
  wireEvents();
  renderCustomCount();
  try {
    supabaseClient = await createSupabaseClient();
    supabaseClient.auth.onAuthStateChange((_event, authSession) => {
      setTimeout(() => authSession?.user ? handleSignedIn(authSession.user) : handleSignedOut(), 0);
    });
    const { data, error } = await supabaseClient.auth.getSession();
    if (error) throw error;
    if (data.session?.user) await handleSignedIn(data.session.user);
    else handleSignedOut();
  } catch (error) {
    showOnly('authPanel');
    $('authError').textContent = error.message || 'The mentor console could not connect.';
    $('signInButton').disabled = true;
  }
}

init();
