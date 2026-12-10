const { TITLE_POKER_MS } = require('./constants');

/**
 * Title poker games saved in the database so players can draw whenever they like (even after a restart).
 * Their stakes stay escrowed until the showdown, and `stakeIds` tells startup recovery to leave them alone.
 */
function createTitleGames(db, { now = () => new Date() } = {}) {
	const insert = db.prepare('INSERT INTO title_games (guild_id, item_id, challenger_id, holder_id, bet, challenger_stake, holder_stake, deck, hands, held, drawn, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
	const select = db.prepare('SELECT * FROM title_games WHERE id = ?');
	const update = db.prepare('UPDATE title_games SET deck = ?, hands = ?, held = ?, drawn = ? WHERE id = ?');
	const attachRow = db.prepare('UPDATE title_games SET channel_id = ?, message_id = ? WHERE id = ?');
	const remove = db.prepare('DELETE FROM title_games WHERE id = ?');
	const dueRows = db.prepare('SELECT id FROM title_games WHERE expires_at <= ? ORDER BY id');
	const forItem = db.prepare('SELECT 1 FROM title_games WHERE guild_id = ? AND item_id = ? LIMIT 1');
	const stakeRows = db.prepare('SELECT challenger_stake, holder_stake FROM title_games');

	const parse = (row) => (row ? {
		...row, deck: JSON.parse(row.deck), hands: JSON.parse(row.hands), held: JSON.parse(row.held), drawn: JSON.parse(row.drawn),
	} : null);

	return {
		/** Saves a freshly dealt game: `{ guildId, itemId, challengerId, holderId, bet, stakes: [challenger, holder], deck, hands }`. */
		create(g) {
			const at = now();
			return Number(insert.run(
				g.guildId,
				g.itemId,
				g.challengerId,
				g.holderId,
				g.bet,
				g.stakes[0],
				g.stakes[1],
				JSON.stringify(g.deck),
				JSON.stringify(g.hands),
				JSON.stringify(g.hands.map(() => [false, false, false, false, false])),
				JSON.stringify([false, false]),
				at.toISOString(),
				new Date(at.getTime() + TITLE_POKER_MS).toISOString(),
			).lastInsertRowid);
		},
		get: (id) => parse(select.get(id)),
		save: (id, g) => update.run(JSON.stringify(g.deck), JSON.stringify(g.hands), JSON.stringify(g.held), JSON.stringify(g.drawn), id),
		attach: (id, channelId, messageId) => attachRow.run(channelId, messageId, id),
		/** True for exactly one caller, so a final draw and a deadline can't both run the showdown. */
		close: (id) => remove.run(id).changes > 0,
		due: () => dueRows.all(now().toISOString()).map((r) => r.id),
		activeFor: (guildId, itemId) => Boolean(forItem.get(guildId, itemId)),
		stakeIds: () => stakeRows.all().flatMap((r) => [r.challenger_stake, r.holder_stake]),
	};
}

module.exports = { createTitleGames };
