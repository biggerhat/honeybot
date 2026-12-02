const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { open } = require('../lib/db');
const { createTrivia, scoreFor, present } = require('../lib/trivia');

const questions = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'questions.json'), 'utf8'));

function setup() {
	const db = open(':memory:');
	const trivia = createTrivia(db);
	trivia.seed(questions);
	return { db, trivia };
}

test('the bundled question set is well formed', () => {
	assert.ok(questions.length >= 10);
	for (const q of questions) {
		assert.ok(q.choices.length >= 2 && q.choices.length <= 5, q.text);
		assert.ok(q.answer_index >= 0 && q.answer_index < q.choices.length, q.text);
		assert.equal(new Set(q.choices).size, q.choices.length, `duplicate choices: ${q.text}`);
	}
	assert.equal(new Set(questions.map((q) => q.text)).size, questions.length);
});

test('seeding is idempotent and rejects malformed questions', () => {
	const { trivia } = setup();
	assert.equal(trivia.seed(questions), 0);
	assert.throws(() => trivia.seed([{ text: 'x', choices: ['a', 'b'], answer_index: 5 }]), /Bad answer_index/);
	assert.throws(() => trivia.seed([{ text: 'y', choices: ['only'], answer_index: 0 }]), /Bad choices/);
});

test('a server cycles through every question before any repeats', () => {
	const { trivia } = setup();
	const ids = Array.from({ length: questions.length }, () => trivia.ask('g').question.id);
	assert.equal(new Set(ids).size, questions.length);
});

test('category filter and unknown category', () => {
	const { trivia } = setup();
	assert.equal(trivia.ask('g', 'factions').question.category, 'factions');
	assert.equal(trivia.ask('g', 'no such category'), null);
	assert.ok(trivia.categories().includes('fate deck'));
});

test('only the first answer per person counts; stats and leaderboard follow', () => {
	const { trivia } = setup();
	const { askedId } = trivia.ask('g', 'factions');
	assert.equal(trivia.record(askedId, 'u1', true, 15), true);
	assert.equal(trivia.record(askedId, 'u1', false, 0), false);
	trivia.record(askedId, 'u2', false, 0);

	assert.deepEqual(
		{ ...trivia.stats('g', 'u1') },
		{ answered: 1, correct: 1, points: 15, accuracy: 1, bestCategory: 'factions' },
	);
	assert.equal(trivia.stats('g', 'u2').accuracy, 0);
	assert.equal(trivia.stats('other-guild', 'u1').answered, 0);
	assert.deepEqual(trivia.leaderboard('g').map((r) => r.user_id), ['u1', 'u2']);
});

test('scoring rewards difficulty and speed', () => {
	assert.equal(scoreFor(1, 0, 30000), 15);
	assert.equal(scoreFor(1, 30000, 30000), 10);
	assert.equal(scoreFor(3, 15000, 30000), 33);
	assert.ok(scoreFor(2, 5000, 30000) > scoreFor(2, 25000, 30000));
});

test('presenting a question shuffles choices but tracks the right answer', () => {
	const q = { text: 'Q', choices: ['a', 'b', 'c', 'd'], answer_index: 2 };
	for (let i = 0; i < 25; i++) {
		const p = present(q);
		assert.equal(p.choices[p.correctIndex], 'c');
		assert.deepEqual([...p.choices].sort(), ['a', 'b', 'c', 'd']);
	}
});
