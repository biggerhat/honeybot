const { randomInt } = require('node:crypto');
const { shuffle } = require('./deck');
const {
	TRIVIA_POINTS_PER_DIFFICULTY, TRIVIA_SPEED_BONUS, TRIVIA_RATE_LIMIT, TRIVIA_RATE_WINDOW_MS,
} = require('./constants');

/** Points for a correct answer: difficulty-based, plus a bonus that shrinks as time runs out. */
function scoreFor(difficulty, elapsedMs, timeoutMs) {
	const speed = Math.max(0, 1 - elapsedMs / timeoutMs);
	return difficulty * TRIVIA_POINTS_PER_DIFFICULTY + Math.round(speed * TRIVIA_SPEED_BONUS);
}

/** Shuffles the answer order so the right answer isn't always in the same slot. */
function present(question, rng = randomInt) {
	const order = shuffle(question.choices.map((_, i) => i), rng);
	return {
		text: question.text,
		choices: order.map((i) => question.choices[i]),
		correctIndex: order.indexOf(question.answer_index),
	};
}

function createTrivia(db, now = () => new Date()) {
	const insertQuestion = db.prepare(`
		INSERT OR IGNORE INTO trivia_questions (text, choices, answer_index, category, difficulty, edition, source)
		VALUES (@text, @choices, @answer_index, @category, @difficulty, @edition, @source)
	`);
	// Least-asked-here first, so a server cycles through the whole pool before repeating.
	const pickQuestion = db.prepare(`
		SELECT q.* FROM trivia_questions q
		WHERE q.active = 1 AND (@category IS NULL OR q.category = @category)
		ORDER BY (SELECT COUNT(*) FROM trivia_asked a WHERE a.guild_id = @guild AND a.question_id = q.id), RANDOM()
		LIMIT 1
	`);
	const randomCategory = db.prepare('SELECT category FROM (SELECT DISTINCT category FROM trivia_questions WHERE active = 1) ORDER BY RANDOM() LIMIT 1');
	const insertAsked = db.prepare('INSERT INTO trivia_asked (guild_id, question_id, asked_at) VALUES (?, ?, ?)');
	const insertAnswer = db.prepare('INSERT OR IGNORE INTO trivia_answers (asked_id, user_id, correct, points, answered_at) VALUES (?, ?, ?, ?, ?)');
	const statsRow = db.prepare(`
		SELECT COUNT(*) AS answered, COALESCE(SUM(t.correct), 0) AS correct, COALESCE(SUM(t.points), 0) AS points
		FROM trivia_answers t JOIN trivia_asked a ON a.id = t.asked_id
		WHERE a.guild_id = ? AND t.user_id = ?
	`);
	const bestCategory = db.prepare(`
		SELECT q.category, COUNT(*) AS n
		FROM trivia_answers t
		JOIN trivia_asked a ON a.id = t.asked_id
		JOIN trivia_questions q ON q.id = a.question_id
		WHERE a.guild_id = ? AND t.user_id = ? AND t.correct = 1
		GROUP BY q.category ORDER BY n DESC LIMIT 1
	`);
	const board = db.prepare(`
		SELECT t.user_id, SUM(t.points) AS points, SUM(t.correct) AS correct, COUNT(*) AS answered
		FROM trivia_answers t JOIN trivia_asked a ON a.id = t.asked_id
		WHERE a.guild_id = ?
		GROUP BY t.user_id ORDER BY points DESC, correct DESC LIMIT ?
	`);
	const paidInWindow = db.prepare(`
		SELECT COUNT(*) AS n, MIN(t.answered_at) AS oldest
		FROM trivia_answers t JOIN trivia_asked a ON a.id = t.asked_id
		WHERE a.guild_id = ? AND t.user_id = ? AND t.points > 0 AND t.answered_at > ?
	`);
	const categoryList = db.prepare('SELECT DISTINCT category FROM trivia_questions WHERE active = 1 ORDER BY category');

	/** Idempotent: questions are keyed by their text, so re-seeding never duplicates. */
	const seed = db.transaction((questions) => {
		let added = 0;
		for (const q of questions) {
			if (!Array.isArray(q.choices) || q.choices.length < 2 || q.choices.length > 5) throw new Error(`Bad choices for "${q.text}"`);
			if (!Number.isInteger(q.answer_index) || q.answer_index < 0 || q.answer_index >= q.choices.length) throw new Error(`Bad answer_index for "${q.text}"`);
			added += insertQuestion.run({
				text: q.text,
				choices: JSON.stringify(q.choices),
				answer_index: q.answer_index,
				category: q.category ?? 'general',
				difficulty: q.difficulty ?? 1,
				edition: q.edition ?? null,
				source: q.source ?? null,
			}).changes;
		}
		return added;
	});

	const retire = db.prepare('UPDATE trivia_questions SET active = 0 WHERE source = ? AND active = 1 AND text NOT IN (SELECT value FROM json_each(?))');
	const revive = db.prepare('UPDATE trivia_questions SET active = 1 WHERE source = ? AND active = 0 AND text IN (SELECT value FROM json_each(?))');

	/**
	 * Replaces one generated source's question set: new ones are added, ones that are no longer
	 * generated (e.g. the data changed) are retired, never deleted, so answer history survives.
	 */
	const sync = db.transaction((source, questions) => {
		const added = seed(questions);
		const texts = JSON.stringify(questions.map((q) => q.text));
		return { added, retired: retire.run(source, texts).changes, revived: revive.run(source, texts).changes };
	});

	/** Picks the next question for a server and records that it was asked. */
	const ask = db.transaction((guildId, requested = null) => {
		// With no category given, pick a category first so a huge generated set can't drown out the rest.
		const category = requested ?? randomCategory.get()?.category ?? null;
		const row = pickQuestion.get({ guild: guildId, category });
		if (!row) return null;
		const question = { ...row, choices: JSON.parse(row.choices) };
		const askedId = insertAsked.run(guildId, row.id, now().toISOString()).lastInsertRowid;
		return { askedId: Number(askedId), question };
	});

	const setActive = db.prepare('UPDATE trivia_questions SET active = ? WHERE id = ?');

	return {
		seed,
		sync,
		setActive: (id, active) => setActive.run(active ? 1 : 0, id).changes === 1,
		ask,
		categories: () => categoryList.all().map((r) => r.category),
		/** First answer per person per question wins; returns false for a repeat. */
		record: (askedId, userId, correct, points) => insertAnswer.run(askedId, userId, correct ? 1 : 0, points, now().toISOString()).changes === 1,
		/** Paid answers in the rolling window; `resetMs` is how long until the oldest one expires. */
		rateStatus(guildId, userId, { limit = TRIVIA_RATE_LIMIT, windowMs = TRIVIA_RATE_WINDOW_MS } = {}) {
			const since = new Date(now().getTime() - windowMs).toISOString();
			const row = paidInWindow.get(guildId, userId, since);
			const full = row.n >= limit;
			return {
				used: row.n,
				remaining: Math.max(0, limit - row.n),
				resetMs: full ? Math.max(0, new Date(row.oldest).getTime() + windowMs - now().getTime()) : 0,
			};
		},
		stats(guildId, userId) {
			const row = statsRow.get(guildId, userId);
			return {
				...row,
				accuracy: row.answered ? row.correct / row.answered : 0,
				bestCategory: bestCategory.get(guildId, userId)?.category ?? null,
			};
		},
		leaderboard: (guildId, limit = 10) => board.all(guildId, limit),
	};
}

module.exports = { createTrivia, scoreFor, present };
