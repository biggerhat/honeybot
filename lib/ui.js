const { CURRENCY } = require('./constants');
const emoji = require('./emoji');

const money = (n) => `${emoji.get('soulstone')} ${n.toLocaleString('en-US')}`;
const mention = (userId) => `<@${userId}>`;
const walletKey = (guildId, userId) => `${guildId}:${userId}`;

/** Discord's "<t:unix:R>" renders as a live "in 5 hours" timestamp. */
const relativeTime = (date) => `<t:${Math.floor(date.getTime() / 1000)}:R>`;

/** A player's equipped embed color, else `fallback`. */
const accent = (worn, fallback) => worn.color?.color ?? fallback;

/** Result cards keep the win/lose color unless the player wears a color; then an icon in the title says how it went. */
const outcomeLook = (worn, outcome) => (worn.color
	? { color: worn.color.color, title: `${outcome.icon} ${outcome.title}` }
	: { color: outcome.color, title: outcome.title });

const medal = (i) => ['🥇', '🥈', '🥉'][i] ?? `**${i + 1}.**`;

module.exports = { money, mention, walletKey, relativeTime, accent, outcomeLook, medal, CURRENCY };
