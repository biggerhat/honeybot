const { CURRENCY } = require('./constants');
const emoji = require('./emoji');

const money = (n) => `${emoji.get('soulstone')} ${n.toLocaleString('en-US')}`;
const mention = (userId) => `<@${userId}>`;
const walletKey = (guildId, userId) => `${guildId}:${userId}`;

/** Discord's "<t:unix:R>" renders as a live "in 5 hours" timestamp. */
const relativeTime = (date) => `<t:${Math.floor(date.getTime() / 1000)}:R>`;

/** "2 h 5 min", "12 min" or "40 s", rounded up. */
function duration(ms) {
	const minutes = Math.ceil(ms / 60_000);
	if (minutes < 1) return `${Math.max(1, Math.ceil(ms / 1000))} s`;
	return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`;
}

const medal = (i) => ['🥇', '🥈', '🥉'][i] ?? `**${i + 1}.**`;

module.exports = { money, mention, walletKey, relativeTime, duration, medal, CURRENCY };
