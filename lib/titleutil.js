const { MessageFlags } = require('discord.js');

const ephemeral = (content) => ({ content, flags: MessageFlags.Ephemeral });
const stamp = (iso, style = 'f') => `<t:${Math.floor(new Date(iso).getTime() / 1000)}:${style}>`;

/** Users are shown by mention even if Discord can no longer find them. */
async function fetchUser(client, id) {
	return client.users.fetch(id).catch(() => ({ id, displayName: id, toString: () => `<@${id}>` }));
}

/** The public message a challenge or game was posted as, or null if it can't be found any more. */
async function messageOf(client, row) {
	if (!row.channel_id || !row.message_id) return null;
	const channel = await client.channels.fetch(row.channel_id).catch(() => null);
	const message = await channel?.messages.fetch(row.message_id).catch(() => null);
	return message ? { channel, message } : null;
}

module.exports = {
	ephemeral, stamp, fetchUser, messageOf,
};
