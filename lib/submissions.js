const { SUBMISSION_REWARD, SUBMISSION_MAX_PENDING } = require('./constants');

const MIN_TEXT = 10;
const MAX_TEXT = 300;
const MAX_CHOICE = 80;

class SubmissionError extends Error {}

/**
 * Community question queue: members submit, admins approve or reject, approved ones join the pool. Approved questions
 * are shared by every server, but each submission remembers the server it came from and the reward is paid there.
 * The review functions take a `scope`: a server id sees only that server's submissions, `null` sees every server's
 * (used when reviewing is centralised in one server).
 */
function createSubmissions(db, { trivia, economy }, now = () => new Date()) {
	const insert = db.prepare(`
		INSERT INTO trivia_submissions (guild_id, user_id, text, choices, answer_index, category, created_at, difficulty)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)
	`);
	const pendingFor = db.prepare("SELECT COUNT(*) AS n FROM trivia_submissions WHERE guild_id = ? AND user_id = ? AND status = 'pending'");
	const duplicate = db.prepare(`
		SELECT 1 FROM trivia_questions WHERE text = @text
		UNION ALL
		SELECT 1 FROM trivia_submissions WHERE text = @text AND status = 'pending'
	`);
	const nextPending = db.prepare("SELECT * FROM trivia_submissions WHERE (@scope IS NULL OR guild_id = @scope) AND status = 'pending' ORDER BY id LIMIT 1");
	const pendingCount = db.prepare("SELECT COUNT(*) AS n FROM trivia_submissions WHERE (@scope IS NULL OR guild_id = @scope) AND status = 'pending'");
	const byId = db.prepare('SELECT * FROM trivia_submissions WHERE id = @id AND (@scope IS NULL OR guild_id = @scope)');
	const review = db.prepare("UPDATE trivia_submissions SET status = ?, reviewed_by = ? WHERE id = ? AND status = 'pending'");

	const hydrate = (row) => (row ? { ...row, choices: JSON.parse(row.choices) } : null);

	/** `correct` is the right answer; `wrong` are the other options (1 to 3). */
	const submit = db.transaction((guildId, userId, {
		text, correct, wrong, category, difficulty = 2,
	}) => {
		const question = text.trim();
		const options = [correct, ...wrong].map((c) => c.trim());
		if (question.length < MIN_TEXT || question.length > MAX_TEXT) throw new SubmissionError(`The question must be ${MIN_TEXT}-${MAX_TEXT} characters.`);
		if (options.length < 2 || options.length > 4) throw new SubmissionError('Give the right answer and 1 to 3 wrong ones.');
		if (options.some((o) => !o || o.length > MAX_CHOICE)) throw new SubmissionError(`Each answer must be 1-${MAX_CHOICE} characters.`);
		if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) throw new SubmissionError('The answers must all be different.');
		if (!Number.isInteger(difficulty) || difficulty < 1 || difficulty > 3) throw new SubmissionError('Difficulty must be 1 (easy), 2 (medium) or 3 (hard).');
		if (pendingFor.get(guildId, userId).n >= SUBMISSION_MAX_PENDING) throw new SubmissionError(`You already have ${SUBMISSION_MAX_PENDING} questions waiting for review.`);
		if (duplicate.get({ text: question })) throw new SubmissionError('That question already exists.');

		return insert.run(guildId, userId, question, JSON.stringify(options), 0, (category ?? 'community').trim().toLowerCase().slice(0, 30), now().toISOString(), difficulty).lastInsertRowid;
	});

	/** Adds the question to the pool and pays the submitter. Returns null if it was already reviewed. */
	const approve = db.transaction((scope, id, reviewerId) => {
		const row = hydrate(byId.get({ id, scope }));
		if (!row || review.run('approved', reviewerId, id).changes === 0) return null;
		trivia.seed([{ text: row.text, choices: row.choices, answer_index: row.answer_index, category: row.category, difficulty: row.difficulty, source: 'community' }]);
		economy.adjust(row.guild_id, row.user_id, SUBMISSION_REWARD, 'trivia:submission');
		return row;
	});

	const reject = db.transaction((scope, id, reviewerId) => {
		const row = hydrate(byId.get({ id, scope }));
		if (!row || review.run('rejected', reviewerId, id).changes === 0) return null;
		return row;
	});

	return {
		submit,
		approve,
		reject,
		next: (scope) => hydrate(nextPending.get({ scope })),
		pending: (scope) => pendingCount.get({ scope }).n,
	};
}

module.exports = { createSubmissions, SubmissionError };
