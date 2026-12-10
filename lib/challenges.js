const {
	TITLE_PROTECT_MS, TITLE_COOLDOWN_MS, TITLE_ACCEPT_MS, TITLE_REMIND_BEFORE_MS,
} = require('./constants');

/**
 * Rules for contesting a challenge title (one holder per server). A new holder is safe for TITLE_PROTECT_MS
 * and each challenger waits TITLE_COOLDOWN_MS between challenges for the same title.
 */
function createChallenges(db, { shop, now = () => new Date() }) {
	const insert = db.prepare('INSERT INTO title_challenges (guild_id, item_id, challenger_id, holder_id, game, created_at) VALUES (?, ?, ?, ?, ?, ?)');
	const last = db.prepare('SELECT created_at FROM title_challenges WHERE guild_id = ? AND item_id = ? AND challenger_id = ? ORDER BY id DESC LIMIT 1');

	const openRow = db.prepare('INSERT INTO pending_challenges (guild_id, item_id, challenger_id, holder_id, game, bet, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
	const attachRow = db.prepare('UPDATE pending_challenges SET channel_id = ?, message_id = ? WHERE id = ?');
	const getRow = db.prepare('SELECT * FROM pending_challenges WHERE id = ?');
	const closeRow = db.prepare('DELETE FROM pending_challenges WHERE id = ?');
	const forUserRows = db.prepare('SELECT * FROM pending_challenges WHERE guild_id = ? AND (holder_id = ? OR challenger_id = ?) ORDER BY expires_at');
	const dueRows = db.prepare('SELECT * FROM pending_challenges WHERE expires_at <= ? ORDER BY id');
	const remindRows = db.prepare('SELECT * FROM pending_challenges WHERE reminded = 0 AND expires_at > ? AND expires_at <= ? ORDER BY id');
	const markRow = db.prepare('UPDATE pending_challenges SET reminded = 1 WHERE id = ?');

	/** `{ ok: true, holderId }`, or `{ ok: false, reason }` ready to show the player. */
	function check(guildId, itemId, challengerId) {
		const holder = shop.holder(guildId, itemId);
		if (!holder) return { ok: false, reason: 'Nobody holds that title yet. Buy it with `/shop buy`.' };
		if (holder.userId === challengerId) return { ok: false, reason: 'You already hold that title.' };
		const protectedUntil = holder.since.getTime() + TITLE_PROTECT_MS;
		if (now().getTime() < protectedUntil) {
			return { ok: false, reason: `The new holder is protected until <t:${Math.ceil(protectedUntil / 1000)}:R>.` };
		}
		const previous = last.get(guildId, itemId, challengerId);
		const ready = previous ? new Date(previous.created_at).getTime() + TITLE_COOLDOWN_MS : 0;
		if (now().getTime() < ready) return { ok: false, reason: `You can challenge for that title again <t:${Math.ceil(ready / 1000)}:R>.` };
		return { ok: true, holderId: holder.userId };
	}

	function record(guildId, itemId, challengerId, holderId, game) {
		insert.run(guildId, itemId, challengerId, holderId, game, now().toISOString());
	}

	/** Stores an open challenge for the holder to answer; returns its id (the button ids carry it, so it survives restarts). */
	function open(guildId, itemId, challengerId, holderId, game, bet) {
		const at = now();
		const expires = new Date(at.getTime() + TITLE_ACCEPT_MS);
		return Number(openRow.run(guildId, itemId, challengerId, holderId, game, bet, at.toISOString(), expires.toISOString()).lastInsertRowid);
	}

	return {
		check,
		record,
		open,
		attach: (id, channelId, messageId) => attachRow.run(channelId, messageId, id),
		get: (id) => getRow.get(id) ?? null,
		/** Removes a pending challenge. True for exactly one caller, so an answer and an expiry can never both act on it. */
		close: (id) => closeRow.run(id).changes > 0,
		forUser: (guildId, userId) => forUserRows.all(guildId, userId, userId),
		due: () => dueRows.all(now().toISOString()),
		needingReminder() {
			const at = now();
			return remindRows.all(at.toISOString(), new Date(at.getTime() + TITLE_REMIND_BEFORE_MS).toISOString());
		},
		markReminded: (id) => markRow.run(id),
	};
}

module.exports = { createChallenges };
