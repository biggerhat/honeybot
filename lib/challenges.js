const { TITLE_PROTECT_MS, TITLE_COOLDOWN_MS } = require('./constants');

/**
 * Rules for contesting a challenge title (one holder per server). A new holder is safe for TITLE_PROTECT_MS
 * and each challenger waits TITLE_COOLDOWN_MS between challenges for the same title.
 */
function createChallenges(db, { shop, now = () => new Date() }) {
	const insert = db.prepare('INSERT INTO title_challenges (guild_id, item_id, challenger_id, holder_id, game, created_at) VALUES (?, ?, ?, ?, ?, ?)');
	const last = db.prepare('SELECT created_at FROM title_challenges WHERE guild_id = ? AND item_id = ? AND challenger_id = ? ORDER BY id DESC LIMIT 1');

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

	return { check, record };
}

module.exports = { createChallenges };
