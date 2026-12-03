const GAMES = ['slots', 'blackjack', 'flip', 'duel', 'highlow', 'poker'];
const BET_REASONS = ['slots:bet', 'blackjack:bet', 'flip:bet', 'duel:stake', 'highlow:bet', 'poker:bet'];

/** Per-game record built from the ledger, which is the single source of truth for money. */
function createStats(db) {
	const perGame = db.prepare(`
		SELECT game, COUNT(CASE WHEN reason IN (${BET_REASONS.map(() => '?').join(',')}) THEN 1 END) AS rounds,
			COALESCE(SUM(CASE WHEN delta < 0 THEN -delta END), 0) AS wagered,
			COALESCE(SUM(CASE WHEN delta > 0 THEN delta END), 0) AS returned,
			COALESCE(MAX(CASE WHEN delta > 0 THEN delta END), 0) AS best
		FROM (
			SELECT CASE WHEN reason = 'jackpot' THEN 'slots' ELSE SUBSTR(reason, 1, INSTR(reason, ':') - 1) END AS game, reason, delta
			FROM ledger WHERE guild_id = ? AND user_id = ?
		)
		WHERE game IN (${GAMES.map(() => '?').join(',')})
		GROUP BY game
	`);
	const jackpots = db.prepare('SELECT COUNT(*) AS n FROM ledger WHERE guild_id = ? AND user_id = ? AND reason = \'jackpot\'');

	return {
		player(guildId, userId) {
			const rows = Object.fromEntries(perGame.all(...BET_REASONS, guildId, userId, ...GAMES).map((r) => [r.game, r]));
			const games = GAMES.map((game) => ({ game, rounds: 0, wagered: 0, returned: 0, best: 0, ...rows[game] }));
			const best = games.reduce((top, g) => (g.best > top.best ? g : top), { best: 0, game: null });
			return {
				games,
				rounds: games.reduce((sum, g) => sum + g.rounds, 0),
				wagered: games.reduce((sum, g) => sum + g.wagered, 0),
				returned: games.reduce((sum, g) => sum + g.returned, 0),
				best: best.best > 0 ? { amount: best.best, game: best.game } : null,
				jackpots: jackpots.get(guildId, userId).n,
			};
		},
	};
}

module.exports = { createStats, GAMES };
