/** Per-server settings that aren't about trivia scheduling. */
function createSettings(db) {
	const select = db.prepare('SELECT casino_channel_id FROM guild_settings WHERE guild_id = ?');
	const ensure = db.prepare('INSERT OR IGNORE INTO guild_settings (guild_id) VALUES (?)');
	const set = db.prepare('UPDATE guild_settings SET casino_channel_id = ? WHERE guild_id = ?');

	return {
		casinoChannel: (guildId) => select.get(guildId)?.casino_channel_id ?? null,
		setCasinoChannel(guildId, channelId) {
			ensure.run(guildId);
			set.run(channelId, guildId);
		},
	};
}

module.exports = { createSettings };
