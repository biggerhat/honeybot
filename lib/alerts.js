const { EmbedBuilder } = require('discord.js');
const { COLORS } = require('./constants');

const COOLDOWN_MS = 60_000;

/**
 * Posts failures to the channel in ALERT_CHANNEL_ID so problems don't hide in the console. Does nothing when
 * it isn't configured. One alert per topic per minute, so a broken loop can't flood the channel. Only the
 * error text is sent: never tokens, and never user content beyond the command name.
 */
function createAlerts(client, channelId, now = () => Date.now()) {
	const last = new Map();

	async function send(topic, title, text, color) {
		if (!channelId) return false;
		if (now() - (last.get(topic) ?? 0) < COOLDOWN_MS) return false;
		last.set(topic, now());
		try {
			const channel = await client.channels.fetch(channelId);
			await channel.send({ embeds: [new EmbedBuilder().setColor(color).setTitle(title.slice(0, 250)).setDescription(`\`\`\`\n${String(text).slice(0, 1500)}\n\`\`\``)] });
			return true;
		}
		catch (err) {
			console.error('Could not post an alert:', err.message);
			return false;
		}
	}

	return {
		error: (where, err) => send(where, `Error: ${where}`, err?.stack ?? err?.message ?? err, COLORS.lose),
		notice: (where, text) => send(where, where, text, COLORS.gold),
	};
}

module.exports = { createAlerts };
