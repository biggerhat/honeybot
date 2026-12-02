const { MessageFlags } = require('discord.js');
const { InsufficientFunds } = require('./economy');
const { money } = require('./ui');

/**
 * Starts a solo game: refuses if the player is mid-game or can't cover the stake, otherwise debits the
 * stake and locks them in. Returns `{ release }` (call it on EVERY exit path) or null after replying.
 */
async function takeStake(interaction, { economy, busy }, amount, reason) {
	const lock = `${interaction.guildId}:${interaction.user.id}`;
	if (busy.has(lock)) {
		await interaction.reply({ content: 'Finish your current game first.', flags: MessageFlags.Ephemeral });
		return null;
	}
	try {
		economy.adjust(interaction.guildId, interaction.user.id, -amount, reason);
	}
	catch (err) {
		if (!(err instanceof InsufficientFunds)) throw err;
		await interaction.reply({ content: `You only have ${money(err.balance)}.`, flags: MessageFlags.Ephemeral });
		return null;
	}
	busy.add(lock);
	return { release: () => busy.delete(lock) };
}

module.exports = { takeStake };
