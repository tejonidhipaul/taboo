import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { READING_PASSAGES } from '../assets/reading-passages.js';

// Hashes and whitespace-delimited word counts are derived from the supplied workbook.
const expected = [
  {
    title: 'My Working Day', level: 'BEGINNER', difficulty: 'Very Easy', words: 378,
    hash: '3aacbd33a5b26df2f4e3acb1806502e0efb860351184baf4371978d1e8d1eb48',
    focus: ['V/W: wake, wallet, very, while, work', 'TH: teeth, the, mother, something', 'Final consonants: desk, check, first, worked', 'Word stress: computer, important, attention'],
    challengeWords: ['usually', 'colleagues', 'identification', 'applications', 'motorcycle']
  },
  {
    title: 'A Busy Day at the Office', level: 'BEGINNER', difficulty: 'Easy', words: 397,
    hash: '2d79a7936c7e13d7f16c472a1c7862ebb14155f29cd496d713d86878641820a7',
    focus: ['S/SH: several, screenshot, situation, shared', 'V/W: version, while, reviewed', 'Past-tense endings: assigned, checked, requested, completed', 'Consonant clusters: installation, explained, confused'],
    challengeWords: ['investigation', 'documentation', 'procedure', 'successfully', 'requirements']
  },
  {
    title: 'Helping a Customer', level: 'ELEMENTARY', difficulty: 'Easy to Moderate', words: 397,
    hash: '255ca6d30901be04f9e3d75f381e402753e3855a4b9a0715dd31f6dedd4a62da',
    focus: ['R/L: correctly, relevant, resolution, clearly', 'TH: that, the, whether, through', 'Consonant clusters: stopped, displayed, instructions', 'Word stress: application, unexpectedly, successfully'],
    challengeWords: ['unexpectedly', 'troubleshooting', 'resolution', 'assistance', 'functioning']
  },
  {
    title: 'Explaining a Technical Problem', level: 'ELEMENTARY', difficulty: 'Moderate', words: 394,
    hash: '323f20ebf0525ec84cc09b29d42cc6a690e227c2faeaeda977d3b9eed4d7ec2c',
    focus: ['V/W: whenever, available, reviewing, worse', 'R/L: resources, processor, gradually, clearly', 'Consonant clusters: processor, requirements, explained', 'Word stress: unnecessary, performance, additional'],
    challengeWords: ['insufficient', 'processor', 'resources', 'terminology', 'consistently']
  },
  {
    title: 'Handling a Difficult Customer', level: 'INTERMEDIATE', difficulty: 'Moderate to Challenging', words: 428,
    hash: '7146ba8869d0c9f0322a02135c16488ff34f1b390e8320d6ecac901793d7fa17',
    focus: ['F/V: frustrated, failures, provide, inconvenience', 'TH: these, that, whether, further', 'Consonant clusters: screenshots, structured, specific', 'Word stress: investigation, configuration, uncertainty'],
    challengeWords: ['acknowledged', 'uncertainty', 'interruptions', 'underlying', 'expectations']
  },
  {
    title: 'Investigating an Unexpected Error', level: 'INTERMEDIATE', difficulty: 'Intermediate', words: 397,
    hash: '432c29fba26616579c60d1c143e50dd3b8c67f16da7381764406a93766793a59',
    focus: ['V/W: reviewing, environment, workaround', 'R/L: resources, relevant, clarify, resolution', 'Consonant clusters: processing, suspected, configuration', 'Word stress: simultaneously, inconsistency, documentation'],
    challengeWords: ['simultaneously', 'inconsistency', 'configuration', 'reproduce', 'systematic']
  },
  {
    title: 'Communicating During a Critical Incident', level: 'UPPER INTERMEDIATE', difficulty: 'Challenging', words: 411,
    hash: 'cbe10cd2399987f0f6c08d6da184f606ec50aa4e13076914436e21cf2e89b010',
    focus: ['TH: throughout, whether, although', 'Complex clusters: infrastructure, disruption, interconnected', 'Word stress: authentication, connectivity, verification', 'Sentence rhythm: maintaining clarity during long explanations'],
    challengeWords: ['intermittent', 'infrastructure', 'authentication', 'dependencies', 'preventive']
  },
  {
    title: 'Explaining a Complex Software Issue', level: 'UPPER INTERMEDIATE', difficulty: 'Advanced', words: 426,
    hash: '2ad3a9d6c473d0090bd8d1beb7fe825a3127065d85957eb50458f78944806614',
    focus: ['Multisyllable words: authentication, interconnected, configuration', 'Consonant combinations: incorrectly, credentials, concurrently', 'Word stress: inconsistencies, mechanism, terminology', 'Fluency: explaining complex technical concepts naturally'],
    challengeWords: ['inconsistencies', 'interconnected', 'authentication', 'concurrently', 'preliminary']
  },
  {
    title: 'Presenting Technical Findings to Stakeholders', level: 'ADVANCED', difficulty: 'Very Challenging', words: 426,
    hash: '8af8d2c1d315ed70afdf29b0ad7570cd33c507d77d5278b513ec5b2b8aac0118',
    focus: ['Complex clusters: infrastructure, structured, stakeholders', 'Word stress: reliability, correlation, utilization', 'V/W/F: verified, reviewed, preventive', 'Pacing: maintaining a professional presentation rhythm'],
    challengeWords: ['reliability', 'correlation', 'utilization', 'methodology', 'systematically']
  },
  {
    title: 'Managing a High-Priority Technical Escalation', level: 'ADVANCED', difficulty: 'Expert', words: 419,
    hash: '0e4f1e5af61ff6ef7f48922b869e5f7e870a6ca9d1abf86ff42a5bcd5835b55c',
    focus: ['Complex vocabulary: asynchronous, discrepancies, vulnerabilities', 'Consonant clusters: cross-functional, infrastructure, transparency', 'Word stress: unpredictably, systematically, architecture', 'Advanced fluency: maintaining natural rhythm through complex sentences'],
    challengeWords: ['asynchronous', 'discrepancies', 'vulnerabilities', 'hypotheses', 'sophisticated']
  }
];

test('imported passages preserve source content, order, and pronunciation guidance', () => {
  assert.equal(READING_PASSAGES.length, expected.length);
  for (const [index, passage] of READING_PASSAGES.entries()) {
    const source = expected[index];
    assert.deepEqual(Object.keys(passage).sort(), ['challengeWords', 'difficulty', 'focus', 'id', 'level', 'text', 'title']);
    assert.equal(passage.id, `reading-${index + 1}`);
    assert.equal(passage.title, source.title);
    assert.equal(passage.level, source.level);
    assert.equal(passage.difficulty, source.difficulty);
    assert.deepEqual(passage.focus, source.focus);
    assert.deepEqual(passage.challengeWords, source.challengeWords);
    const normalizedText = passage.text.trim().replace(/\s+/g, ' ');
    assert.equal(createHash('sha256').update(normalizedText).digest('hex'), source.hash, passage.id);
    assert.equal(normalizedText.split(/\s+/).length, source.words, passage.id);
    assert.doesNotMatch(JSON.stringify(passage), /L1 SUPPORT ENGINEER \| PRONUNCIATION PRACTICE|Pronunciation Reading Workbook|Mentor notes:|READING TIME:|[\uf0b7\u2022]|_{3,}/i);
  }
});
