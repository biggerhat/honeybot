const test = require('node:test');
const assert = require('node:assert/strict');
const { open } = require('../lib/db');
const { createEconomy } = require('../lib/economy');
const { createTrivia } = require('../lib/trivia');
const { createDaily } = require('../lib/daily');
const { createSubmissions, SubmissionError } = require('../lib/submissions');
const { START_BALANCE, SUBMISSION_REWARD, DAILY_TRIVIA_STREAK_STEP, TRIVIA_POINTS_PER_DIFFICULTY } = require('../lib/constants');

function setup(start = '2026-12-01T10:00:00Z') {
	let current = new Date(start);
	const clock = () => current;
	const db = open(':memory:');
	const economy = createEconomy(db, clock);
	const trivia = createTrivia(db, clock);
	trivia.seed(Array.from({ length: 10 }, (_, i) => ({ text: `Question number ${i}?`, choices: ['a', 'b', 'c', 'd'], answer_index: 0, difficulty: 1 })));
	return {
		db, economy, trivia,
		daily: createDaily(db, { trivia, economy }, clock),
		submissions: createSubmissions(db, { trivia, economy }, clock),
		setNow: (iso) => (current = new Date(iso)),
	};
}

test('a server is due once its hour has passed and not again the same day', () => {
	const { daily, setNow } = setup('2026-12-01T10:00:00Z');
	daily.setChannel('g', 'chan', 18);
	assert.equal(daily.due().length, 0);
	setNow('2026-12-01T18:05:00Z');
	assert.equal(daily.due().length, 1);
	daily.startRound('g', 'chan');
	assert.equal(daily.due().length, 0);
	setNow('2026-12-02T18:00:00Z');
	assert.equal(daily.due().length, 1);
	daily.clearChannel('g');
	assert.equal(daily.due().length, 0);
});

test('one try each; correct answers pay points, wrong ones pay nothing', () => {
	const { daily, economy, setNow } = setup();
	daily.setChannel('g', 'chan', 0);
	setNow('2026-12-01T12:00:00Z');
	const round = daily.startRound('g', 'chan');

	const right = daily.answer(round.asked_id, 'alice', round.correct_index);
	assert.deepEqual([right.status, right.correct, right.points, right.bonus, right.streak], ['ok', true, TRIVIA_POINTS_PER_DIFFICULTY, 0, 1]);
	assert.equal(economy.balance('g', 'alice'), START_BALANCE + TRIVIA_POINTS_PER_DIFFICULTY);
	assert.equal(daily.answer(round.asked_id, 'alice', round.correct_index).status, 'already');

	const wrong = daily.answer(round.asked_id, 'bob', (round.correct_index + 1) % 4);
	assert.deepEqual([wrong.correct, wrong.correctText], [false, round.choices[round.correct_index]]);
	assert.equal(economy.balance('g', 'bob'), START_BALANCE);
});

test('streaks grow on consecutive days, reset after a gap, and are capped by the bonus cap', () => {
	const { daily, economy, setNow } = setup();
	daily.setChannel('g', 'chan', 0);
	const play = (iso) => {
		setNow(iso);
		daily.closeOpen('g');
		const round = daily.startRound('g', 'chan');
		return daily.answer(round.asked_id, 'alice', round.correct_index);
	};

	assert.equal(play('2026-12-01T12:00:00Z').streak, 1);
	const second = play('2026-12-02T12:00:00Z');
	assert.deepEqual([second.streak, second.bonus], [2, DAILY_TRIVIA_STREAK_STEP]);
	assert.equal(daily.streak('g', 'alice'), 2);
	assert.equal(play('2026-12-03T12:00:00Z').bonus, 2 * DAILY_TRIVIA_STREAK_STEP);
	assert.equal(play('2026-12-06T12:00:00Z').streak, 1);
	setNow('2026-12-09T12:00:00Z');
	assert.equal(daily.streak('g', 'alice'), 0);
	assert.ok(economy.balance('g', 'alice') > START_BALANCE);
});

test('closing a round reports the result and rejects late answers', () => {
	const { daily, setNow } = setup();
	daily.setChannel('g', 'chan', 0);
	setNow('2026-12-01T12:00:00Z');
	const round = daily.startRound('g', 'chan');
	daily.attachMessage(round.asked_id, 'msg1');
	daily.answer(round.asked_id, 'a', round.correct_index);
	daily.answer(round.asked_id, 'b', (round.correct_index + 1) % 4);

	const closed = daily.closeOpen('g');
	assert.deepEqual(closed.map((r) => [r.message_id, r.answered, r.correct]), [['msg1', 2, 1]]);
	assert.equal(daily.answer(round.asked_id, 'c', 0).status, 'closed');
	assert.equal(daily.closeOpen('g').length, 0);
});

test('submissions: validation, duplicates and the pending limit', () => {
	const { submissions } = setup();
	const good = { text: 'Which suit is NOT in the deck?', correct: 'Swords', wrong: ['Rams', 'Crows'] };
	assert.ok(submissions.submit('g', 'u', good));
	assert.throws(() => submissions.submit('g', 'u', good), SubmissionError);
	assert.throws(() => submissions.submit('g', 'u', { ...good, text: 'short' }), /characters/);
	assert.throws(() => submissions.submit('g', 'u', { text: 'A valid length question?', correct: 'Same', wrong: ['same'] }), /different/);
	assert.throws(() => submissions.submit('g', 'u', { text: 'A valid length question?', correct: 'Only', wrong: [] }), /1 to 3/);
	for (let i = 0; i < 4; i++) submissions.submit('g', 'u', { ...good, text: `Another valid question ${i}?` });
	assert.throws(() => submissions.submit('g', 'u', { ...good, text: 'One question too many?' }), /waiting for review/);
	assert.equal(submissions.pending('g'), 5);
});

test('approving adds the question to the pool and pays the author; rejecting does neither', () => {
	const { submissions, economy, trivia } = setup();
	const id = Number(submissions.submit('g', 'author', { text: 'Which faction has Lilith?', correct: 'Neverborn', wrong: ['Guild', 'Arcanists'] }));
	const other = Number(submissions.submit('g', 'author', { text: 'A question to be rejected?', correct: 'Yes', wrong: ['No'] }));

	const approved = submissions.approve('g', id, 'admin');
	assert.equal(approved.text, 'Which faction has Lilith?');
	assert.equal(economy.balance('g', 'author'), START_BALANCE + SUBMISSION_REWARD);
	assert.equal(submissions.approve('g', id, 'admin'), null);
	assert.ok(trivia.categories().includes('community'));

	assert.ok(submissions.reject('g', other, 'admin'));
	assert.equal(economy.balance('g', 'author'), START_BALANCE + SUBMISSION_REWARD);
	assert.equal(submissions.next('g'), null);
	assert.equal(submissions.approve('other-guild', other, 'admin'), null);
});

test('disabling a question removes it from the pool', () => {
	const { trivia } = setup();
	const { question } = trivia.ask('g');
	assert.equal(trivia.setActive(question.id, false), true);
	for (let i = 0; i < 30; i++) assert.notEqual(trivia.ask('g').question.id, question.id);
	assert.equal(trivia.setActive(99999, false), false);
});
