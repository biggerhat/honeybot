const { randomInt } = require('node:crypto');
const { shuffle } = require('./deck');
const {
	TRIVIA_POINTS_PER_DIFFICULTY, TRIVIA_SPEED_BONUS, TRIVIA_QUESTION_COOLDOWN_MS, TRIVIA_RATE_LIMIT, TRIVIA_RATE_WINDOW_MS, TRIVIA_COMMUNITY_PERCENT,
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

function createTrivia(db, now = () => new Date(), rng = randomInt, cooldownMs = TRIVIA_QUESTION_COOLDOWN_MS) {
	const insertQuestion = db.prepare(`
		INSERT OR IGNORE INTO trivia_questions (text, choices, answer_index, category, difficulty, edition, source)
		VALUES (@text, @choices, @answer_index, @category, @difficulty, @edition, @source)
	`);
	const cooling = 'EXISTS (SELECT 1 FROM trivia_asked c WHERE c.guild_id = @guild AND c.question_id = q.id AND c.asked_at > @since)';
	// Least-asked-here first, so a server cycles through the whole pool before repeating. Questions asked
	// within the cooldown are skipped; a `since` in the far future switches that off.
	const pickQuestion = db.prepare(`
		SELECT q.* FROM trivia_questions q
		WHERE q.active = 1 AND (@category IS NULL OR q.category = @category) AND (@source IS NULL OR q.source = @source) AND NOT ${cooling}
		ORDER BY (SELECT COUNT(*) FROM trivia_asked a WHERE a.guild_id = @guild AND a.question_id = q.id), RANDOM()
		LIMIT 1
	`);
	const categorySizes = db.prepare(`
		SELECT q.category, COUNT(*) AS n, SUM(CASE WHEN ${cooling} THEN 0 ELSE 1 END) AS open
		FROM trivia_questions q WHERE q.active = 1 GROUP BY q.category
	`);
	const categoryReady = db.prepare(`
		SELECT MIN(last) AS first FROM (
			SELECT MAX(a.asked_at) AS last FROM trivia_asked a JOIN trivia_questions q ON q.id = a.question_id
			WHERE a.guild_id = ? AND q.category = ? AND q.active = 1 GROUP BY q.id
		)
	`);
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

	/**
	 * Weighted by the square root of each category's size: a one-question category is asked rarely, so it
	 * doesn't repeat constantly, and a huge generated category still can't drown out the hand-written ones.
	 * Categories whose questions are all cooling down are skipped.
	 */
	function pickCategory(guildId, since) {
		const all = categorySizes.all({ guild: guildId, since });
		const open = all.filter((c) => c.open > 0);
		const sizes = open.length > 0 ? open : all;
		if (sizes.length === 0) return null;
		const weights = sizes.map((c) => Math.max(1, Math.round(Math.sqrt(c.n) * 100)));
		let roll = rng(weights.reduce((a, b) => a + b, 0));
		const index = weights.findIndex((w) => (roll -= w) < 0);
		return sizes[index].category;
	}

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
	const revive = db.prepare('UPDATE trivia_questions SET active = 1 WHERE source = ? AND active = 0 AND blocked = 0 AND text IN (SELECT value FROM json_each(?))');

	/**
	 * Replaces one generated source's question set: new ones are added, ones that are no longer
	 * generated (e.g. the data changed) are retired, never deleted, so answer history survives.
	 */
	const sync = db.transaction((source, questions) => {
		const added = seed(questions);
		const texts = JSON.stringify(questions.map((q) => q.text));
		return { added, retired: retire.run(source, texts).changes, revived: revive.run(source, texts).changes };
	});

	/**
	 * Picks the next question for a server and records that it was asked. A question can't repeat in the same
	 * server within the cooldown. Returns null for an unknown category, `{ cooldown: true, resetMs }` when every
	 * question in the requested category is cooling down, and only reuses a cooling question when there is
	 * nothing else (so a random pick, like the daily question, always finds something).
	 */
	const ask = db.transaction((guildId, requested = null) => {
		const nowMs = now().getTime();
		const since = new Date(nowMs - cooldownMs).toISOString();
		const never = '9999-12-31T00:00:00.000Z';
		let row = null;
		if (!requested && rng(100) < TRIVIA_COMMUNITY_PERCENT) row = pickQuestion.get({ guild: guildId, category: null, source: 'community', since });
		const category = requested ?? (row ? null : pickCategory(guildId, since));
		if (!row) row = pickQuestion.get({ guild: guildId, category, source: null, since });
		if (!row) {
			const fallback = pickQuestion.get({ guild: guildId, category, source: null, since: never });
			if (!fallback) return null;
			if (requested) {
				const first = categoryReady.get(guildId, requested).first;
				return { cooldown: true, resetMs: Math.max(0, new Date(first).getTime() + cooldownMs - nowMs) };
			}
			row = fallback;
		}
		const question = { ...row, choices: JSON.parse(row.choices) };
		const askedId = insertAsked.run(guildId, row.id, now().toISOString()).lastInsertRowid;
		return { askedId: Number(askedId), question };
	});

	const setActive = db.prepare('UPDATE trivia_questions SET active = ?, blocked = ? WHERE id = ?');

	return {
		seed,
		sync,
		/** An admin's disable sticks: `blocked` stops a later sync from reviving a question that is still generated. */
		setActive: (id, active) => setActive.run(active ? 1 : 0, active ? 0 : 1, id).changes === 1,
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
