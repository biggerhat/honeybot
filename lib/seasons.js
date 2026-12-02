const { SEASON_PRIZES } = require('./constants');

const DAY = 86_400_000;

/** Monday 00:00 UTC of the week containing `date`. */
function weekStart(date) {
	const day = (date.getUTCDay() + 6) % 7;
	return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - day));
}

const isoDay = (date) => date.toISOString().slice(0, 10);

/**
 * Weekly standings: net Soulstones won from games, trivia and dailies. Gifts, shop spending and the welcome
 * grant are excluded so they can't be farmed or punished. Prizes for the finished week are paid once per server.
 */
function createSeasons(db, economy, now = () => new Date()) {
	const standingsQuery = db.prepare(`
		SELECT user_id, SUM(delta) AS net FROM ledger
		WHERE guild_id = ? AND created_at >= ? AND created_at < ?
			AND reason NOT LIKE 'gift:%' AND reason NOT LIKE 'shop:%' AND reason NOT LIKE 'season:%' AND reason != 'welcome'
		GROUP BY user_id HAVING net > 0
		ORDER BY net DESC, user_id ASC LIMIT ?
	`);
	const dueRows = db.prepare(`
		SELECT guild_id, trivia_channel_id, casino_channel_id FROM guild_settings
		WHERE (trivia_channel_id IS NOT NULL OR casino_channel_id IS NOT NULL) AND (last_season_paid IS NULL OR last_season_paid < ?)
	`);
	const markPaid = db.prepare('UPDATE guild_settings SET last_season_paid = ? WHERE guild_id = ?');

	const standings = (guildId, from, to, limit = 10) => standingsQuery.all(guildId, from.toISOString(), to.toISOString(), limit);

	return {
		weekStart,
		/** This week's top earners so far. */
		current(guildId, limit = 10) {
			const start = weekStart(now());
			return standings(guildId, start, new Date(start.getTime() + 7 * DAY), limit);
		},
		/** Servers whose last finished week hasn't been paid yet. */
		due: () => dueRows.all(isoDay(weekStart(now()))),
		/** Pays the top finishers of the previous week and returns them (empty if nobody earned anything). */
		close: db.transaction((guildId) => {
			const thisWeek = weekStart(now());
			const lastWeek = new Date(thisWeek.getTime() - 7 * DAY);
			const winners = standings(guildId, lastWeek, thisWeek, SEASON_PRIZES.length).map((row, i) => ({ ...row, prize: SEASON_PRIZES[i] }));
			for (const [i, w] of winners.entries()) economy.adjust(guildId, w.user_id, w.prize, `season:${i + 1}`);
			markPaid.run(isoDay(thisWeek), guildId);
			return winners;
		}),
	};
}

module.exports = { createSeasons, weekStart };
