/**
 * Money held in escrow while a game is in progress. Every open stake is a row, so if the bot dies mid-game
 * the next start refunds it (`recover`). Games must `settle` (pay out, possibly 0) in the same synchronous block
 * as their result, so a stake can never be both paid and refunded.
 */
function createStakes(db, economy, now = () => new Date()) {
	const insert = db.prepare('INSERT INTO stakes (guild_id, user_id, amount, reason, created_at) VALUES (?, ?, ?, ?, ?)');
	const select = db.prepare('SELECT * FROM stakes WHERE id = ?');
	const remove = db.prepare('DELETE FROM stakes WHERE id = ?');
	const grow = db.prepare('UPDATE stakes SET amount = amount + ? WHERE id = ?');
	const everything = db.prepare('SELECT * FROM stakes ORDER BY id');

	/** Debits the stake and records it. Throws InsufficientFunds (nothing is recorded). */
	const take = db.transaction((guildId, userId, amount, reason) => {
		economy.adjust(guildId, userId, -amount, reason);
		return Number(insert.run(guildId, userId, amount, reason, now().toISOString()).lastInsertRowid);
	});

	/** Debits more into an open stake (a blackjack double). It is refunded with the rest after a crash. */
	const topUp = db.transaction((id, extra, reason) => {
		const row = select.get(id);
		economy.adjust(row.guild_id, row.user_id, -extra, reason);
		grow.run(extra, id);
	});

	/** Pays `payout` (may be 0) and closes the stake. Returns false if it was already closed. */
	const settle = db.transaction((id, payout, reason) => {
		const row = select.get(id);
		if (!row) return false;
		if (payout > 0) economy.adjust(row.guild_id, row.user_id, payout, reason);
		remove.run(id);
		return true;
	});

	/** Refunds every stake still open (run once at startup, before anyone can play), except `keep`: stakes of games that are saved in the database and carry on. */
	const recover = db.transaction((keep = []) => {
		const skip = new Set(keep);
		const rows = everything.all().filter((r) => !skip.has(r.id));
		for (const row of rows) {
			economy.adjust(row.guild_id, row.user_id, row.amount, `refund:${row.reason}`);
			remove.run(row.id);
		}
		return rows;
	});

	return { take, topUp, settle, recover, open: () => everything.all() };
}

module.exports = { createStakes };
