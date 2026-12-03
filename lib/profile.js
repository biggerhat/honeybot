const { BLURB_MAX, WIN_LINE_MAX, MIN_BET, MAX_BET } = require('./constants');

/** Trims, flattens whitespace and removes links; returns null when nothing is left. */
function clean(text, max) {
	const value = String(text ?? '').replace(/https?:\/\/\S+|discord\.gg\/\S+/gi, '').replace(/\s+/g, ' ').trim().slice(0, max);
	return value === '' ? null : value;
}

/** Free-text profile bits. Only plain text is kept; embeds never ping, and links are stripped. */
function createProfiles(db) {
	const select = db.prepare('SELECT blurb, win_line, favorite_bet FROM profiles WHERE guild_id = ? AND user_id = ?');
	const setFavorite = db.prepare('UPDATE profiles SET favorite_bet = ? WHERE guild_id = ? AND user_id = ?');
	const ensure = db.prepare('INSERT OR IGNORE INTO profiles (guild_id, user_id) VALUES (?, ?)');
	const setBlurb = db.prepare('UPDATE profiles SET blurb = ? WHERE guild_id = ? AND user_id = ?');
	const setLine = db.prepare('UPDATE profiles SET win_line = ? WHERE guild_id = ? AND user_id = ?');

	const clear = db.prepare('UPDATE profiles SET blurb = NULL, win_line = NULL WHERE guild_id = ? AND user_id = ?');

	return {
		clear: (guildId, userId) => clear.run(guildId, userId).changes === 1,
		get: (guildId, userId) => select.get(guildId, userId) ?? { blurb: null, win_line: null, favorite_bet: null },
		favoriteBet: (guildId, userId) => select.get(guildId, userId)?.favorite_bet ?? null,
		/** A whole bet within the game limits, or null to clear it. Returns what was saved. */
		setFavoriteBet(guildId, userId, amount) {
			ensure.run(guildId, userId);
			const value = Number.isInteger(amount) && amount >= MIN_BET && amount <= MAX_BET ? amount : null;
			setFavorite.run(value, guildId, userId);
			return value;
		},
		setBlurb(guildId, userId, text) {
			ensure.run(guildId, userId);
			const value = clean(text, BLURB_MAX);
			setBlurb.run(value, guildId, userId);
			return value;
		},
		setWinLine(guildId, userId, text) {
			ensure.run(guildId, userId);
			const value = clean(text, WIN_LINE_MAX);
			setLine.run(value, guildId, userId);
			return value;
		},
	};
}

module.exports = { createProfiles, clean };
