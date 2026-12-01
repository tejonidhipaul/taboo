export const READING_CUES = ['Slow down', 'Pause at punctuation', 'Good pace'];
export const READING_RATINGS = [
  ['', 'Not assessed'], ['needs-practice', 'Needs practice'],
  ['developing', 'Developing'], ['clear', 'Clear and consistent']
];

export function passageSentences(text) {
  if (!text.trim() || text.length > 20000) throw new Error('Enter a passage between 1 and 20000 characters.');
  const sentences = typeof Intl.Segmenter === 'function'
    ? [...new Intl.Segmenter('en', { granularity: 'sentence' }).segment(text)].map(part => part.segment)
    : text.match(/[^.!?]+[.!?]+(?:["']?\s*)|[^.!?]+$|[.!?]+/g) || [text];
  if (sentences.length > 2000) throw new Error('Use a passage with no more than 2000 sentences.');
  return sentences;
}

export function renderPassage(container, sentences, highlighted, onSelect) {
  container.replaceChildren(...sentences.flatMap((text, index) => {
    const leading = text.match(/^\s*/)[0];
    const trailing = text.slice(leading.length).match(/\s*$/)[0];
    const content = text.slice(leading.length, text.length - trailing.length);
    if (!content) return [document.createTextNode(text)];
    const element = document.createElement(onSelect ? 'button' : 'span');
    element.textContent = content;
    element.className = 'reading-sentence';
    element.classList.toggle('is-highlighted', index === highlighted);
    if (onSelect) {
      element.type = 'button';
      element.setAttribute('aria-pressed', String(index === highlighted));
      element.addEventListener('click', () => onSelect(index));
    }
    return [
      ...(leading ? [document.createTextNode(leading)] : []),
      element,
      ...(trailing ? [document.createTextNode(trailing)] : [])
    ];
  }));
}

export function freshReadingCue(cue, seenId, now = Date.now()) {
  const age = now - Date.parse(cue?.sent_at);
  return Boolean(cue?.id && cue.id !== seenId && READING_CUES.includes(cue.text)
    && Number.isFinite(age) && age >= -1000 && age < 6000);
}

export function freshReadingFocus(focus, seenId, passage, now = Date.now()) {
  const age = now - Date.parse(focus?.sent_at);
  return Boolean(focus?.id && passage?.id && focus.id !== seenId && focus.passage_id === passage.id
    && Number.isInteger(focus.index) && focus.index >= 0 && focus.index === passage.highlight
    && focus.index < passage.sentences?.length
    && Number.isFinite(age) && age >= -1000 && age < 10000);
}
