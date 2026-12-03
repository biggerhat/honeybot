const { CURRENCY } = require('./constants');
const emoji = require('./emoji');

const money = (n) => `${emoji.get('soulstone')} ${n.toLocaleString('en-US')}`;
const mention = (userId) => `<@${userId}>`;
const walletKey = (guildId, userId) => `${guildId}:${userId}`;

/** Discord's "<t:unix:R>" renders as a live "in 5 hours" timestamp. */
const relativeTime = (date) => `<t:${Math.floor(date.getTime() / 1000)}:R>`;

const medal = (i) => ['🥇', '🥈', '🥉'][i] ?? `**${i + 1}.**`;

module.exports = { money, mention, walletKey, relativeTime, medal, CURRENCY };
