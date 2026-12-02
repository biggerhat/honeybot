const { randomInt } = require('node:crypto');
const inventory = require('./inventory');
const { present } = require('./trivia');
const {
	DAILY_TRIVIA_DEFAULT_HOUR, DAILY_TRIVIA_STREAK_STEP, DAILY_TRIVIA_STREAK_CAP, TRIVIA_POINTS_PER_DIFFICULTY,
} = require('./constants');

const utcDay = (date) => date.toISOString().slice(0, 10);
const previousDay = (day) => utcDay(new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000));

/**
 * One trivia question per server per day. Rounds live in the database (not in memory), so the answer
 * buttons keep working across bot restarts. Streaks reward answering correctly on consecutive days.
 */
function createDaily(db, { trivia, economy }, now = () => new Date()) {
	const upsertChannel = db.prepare(`
		INSERT INTO guild_settings (guild_id, trivia_channel_id, trivia_hour) VALUES (?, ?, ?)
		ON CONFLICT (guild_id) DO UPDATE SET trivia_channel_id = excluded.trivia_channel_id, trivia_hour = excluded.trivia_hour
	`);
	const selectSettings = db.prepare('SELECT * FROM guild_settings WHERE guild_id = ?');
	const clearChannel = db.prepare('UPDATE guild_settings SET trivia_channel_id = NULL WHERE guild_id = ?');
	const dueRows = db.prepare(`
		SELECT * FROM guild_settings
		WHERE trivia_channel_id IS NOT NULL AND trivia_hour <= ? AND (last_trivia_day IS NULL OR last_trivia_day < ?)
	`);
	const markPosted = db.prepare('UPDATE guild_settings SET last_trivia_day = ? WHERE guild_id = ?');
	const insertRound = db.prepare('INSERT INTO daily_trivia (asked_id, guild_id, channel_id, day, choices, correct_index) VALUES (?, ?, ?, ?, ?, ?)');
	const setMessage = db.prepare('UPDATE daily_trivia SET message_id = ? WHERE asked_id = ?');
	const selectRound = db.prepare(`
		SELECT d.*, q.text, q.difficulty, q.category, q.id AS question_id
		FROM daily_trivia d
		JOIN trivia_asked a ON a.id = d.asked_id
		JOIN trivia_questions q ON q.id = a.question_id
		WHERE d.asked_id = ?
	`);
	const openRounds = db.prepare('SELECT asked_id FROM daily_trivia WHERE guild_id = ? AND closed = 0');
	const closeRound = db.prepare('UPDATE daily_trivia SET closed = 1 WHERE asked_id = ?');
	const roundStats = db.prepare('SELECT COUNT(*) AS answered, COALESCE(SUM(correct), 0) AS correct FROM trivia_answers WHERE asked_id = ?');
	const hasAnswered = db.prepare('SELECT 1 FROM trivia_answers WHERE asked_id = ? AND user_id = ?');
	const selectStreak = db.prepare('SELECT * FROM trivia_streaks WHERE guild_id = ? AND user_id = ?');
	const saveStreak = db.prepare(`
		INSERT INTO trivia_streaks (guild_id, user_id, streak, last_day) VALUES (?, ?, ?, ?)
		ON CONFLICT (guild_id, user_id) DO UPDATE SET streak = excluded.streak, last_day = excluded.last_day
	`);

	const latestOpen = db.prepare('SELECT asked_id FROM daily_trivia WHERE guild_id = ? AND closed = 0 ORDER BY asked_id DESC LIMIT 1');
	const selectHint = db.prepare('SELECT removed FROM daily_hints WHERE asked_id = ? AND user_id = ?');
	const insertHint = db.prepare('INSERT INTO daily_hints (asked_id, user_id, removed) VALUES (?, ?, ?)');

	const round = (askedId) => {
		const row = selectRound.get(askedId);
		return row ? { ...row, choices: JSON.parse(row.choices) } : null;
	};

	/** Servers whose daily question hasn't been posted yet today and whose hour has come (UTC). */
	const due = () => {
		const date = now();
		return dueRows.all(date.getUTCHours(), utcDay(date));
	};

	/** Picks and stores today's question. Returns null when the question pool is empty. */
	const startRound = db.transaction((guildId, channelId) => {
		const asked = trivia.ask(guildId);
		const day = utcDay(now());
		markPosted.run(day, guildId);
		if (!asked) return null;
		const presented = present(asked.question);
		insertRound.run(asked.askedId, guildId, channelId, day, JSON.stringify(presented.choices), presented.correctIndex);
		return round(asked.askedId);
	});

	/** Closes every open round for a server and reports how each one went. */
	const closeOpen = db.transaction((guildId) => openRounds.all(guildId).map(({ asked_id: askedId }) => {
		closeRound.run(askedId);
		return { ...round(askedId), ...roundStats.get(askedId) };
	}));

	/** Records one person's answer. Everyone gets exactly one attempt per round. */
	const answer = db.transaction((askedId, userId, index) => {
		const r = round(askedId);
		if (!r || r.closed) return { status: 'closed' };
		if (hasAnswered.get(askedId, userId)) return { status: 'already' };

		const correct = index === r.correct_index;
		const hinted = Boolean(selectHint.get(askedId, userId));
		const base = correct ? Math.floor((r.difficulty * TRIVIA_POINTS_PER_DIFFICULTY) / (hinted ? 2 : 1)) : 0;
		let shielded = false;
		let streak = selectStreak.get(r.guild_id, userId)?.streak ?? 0;
		let bonus = 0;

		if (correct) {
			const last = selectStreak.get(r.guild_id, userId)?.last_day;
			if (last !== r.day) {
				if (last === previousDay(r.day)) {
					streak += 1;
				}
				else if (last === previousDay(previousDay(r.day)) && inventory.consume(db, r.guild_id, userId, 'shield')) {
					streak += 1;
					shielded = true;
				}
				else {
					streak = 1;
				}
			}
			bonus = Math.min(streak - 1, DAILY_TRIVIA_STREAK_CAP) * DAILY_TRIVIA_STREAK_STEP;
			saveStreak.run(r.guild_id, userId, streak, r.day);
			economy.adjust(r.guild_id, userId, base + bonus, 'trivia:daily');
		}
		trivia.record(askedId, userId, correct, base + bonus);
		return { status: 'ok', correct, points: base, bonus, streak, shielded, hinted, correctText: r.choices[r.correct_index] };
	});

	/** Spends a 50/50 to hide two wrong answers on the open daily question. Asking again shows the same two. */
	const hint = db.transaction((guildId, userId) => {
		const open = latestOpen.get(guildId);
		if (!open) return { status: 'none' };
		const r = round(open.asked_id);
		if (hasAnswered.get(r.asked_id, userId)) return { status: 'answered' };
		const existing = selectHint.get(r.asked_id, userId);
		if (existing) return { status: 'ok', removed: JSON.parse(existing.removed), choices: r.choices };

		const wrong = r.choices.map((_, i) => i).filter((i) => i !== r.correct_index);
		if (wrong.length < 3) return { status: 'too-few' };
		if (!inventory.consume(db, guildId, userId, 'fifty')) return { status: 'no-item' };
		const removed = [];
		while (removed.length < 2) removed.push(...wrong.splice(randomInt(wrong.length), 1));
		removed.sort();
		insertHint.run(r.asked_id, userId, JSON.stringify(removed));
		return { status: 'ok', removed, choices: r.choices };
	});

	return {
		hint,
		setChannel: (guildId, channelId, hour = DAILY_TRIVIA_DEFAULT_HOUR) => upsertChannel.run(guildId, channelId, hour),
		clearChannel: (guildId) => clearChannel.run(guildId),
		settings: (guildId) => selectSettings.get(guildId) ?? null,
		attachMessage: (askedId, messageId) => setMessage.run(messageId, askedId),
		/** Current streak, or 0 if it already lapsed (last correct answer older than yesterday). */
		streak(guildId, userId) {
			const row = selectStreak.get(guildId, userId);
			if (!row) return 0;
			const today = utcDay(now());
			return row.last_day === today || row.last_day === previousDay(today) ? row.streak : 0;
		},
		due,
		round,
		startRound,
		closeOpen,
		answer,
	};
}

module.exports = { createDaily };
