const { MessageFlags } = require('discord.js');
const { InsufficientFunds } = require('./economy');
const inventory = require('./inventory');
const { money } = require('./ui');

/**
 * Starts a solo game: refuses if the player is mid-game or can't cover the stake, otherwise escrows the stake
 * and locks them in. Returns `{ settle, topUp, release }` or null after replying. `settle(payout, reason)` pays
 * and closes the stake in one step; `release()` only unlocks the player and must run on EVERY exit path.
 */
async function takeStake(interaction, { stakes, busy }, amount, reason) {
	const lock = `${interaction.guildId}:${interaction.user.id}`;
	if (busy.has(lock)) {
		await interaction.reply({ content: 'Finish your current game first.', flags: MessageFlags.Ephemeral });
		return null;
	}
	let id;
	try {
		id = stakes.take(interaction.guildId, interaction.user.id, amount, reason);
	}
	catch (err) {
		if (!(err instanceof InsufficientFunds)) throw err;
		await interaction.reply({ content: `You only have ${money(err.balance)}.`, flags: MessageFlags.Ephemeral });
		return null;
	}
	busy.add(lock);
	return {
		settle: (payout, payReason) => stakes.settle(id, payout, payReason),
		topUp: (extra, extraReason) => stakes.topUp(id, extra, extraReason),
		release: () => busy.delete(lock),
	};
}

/** Like takeStake, but spends a Jackpot ticket instead of Soulstones (nothing is escrowed). */
async function takeTicket(interaction, { db, economy, busy }) {
	const lock = `${interaction.guildId}:${interaction.user.id}`;
	if (busy.has(lock)) {
		await interaction.reply({ content: 'Finish your current game first.', flags: MessageFlags.Ephemeral });
		return null;
	}
	if (!inventory.consume(db, interaction.guildId, interaction.user.id, 'ticket')) {
		await interaction.reply({ content: 'You have no Jackpot tickets. Buy one with `/shop buy`.', flags: MessageFlags.Ephemeral });
		return null;
	}
	busy.add(lock);
	return {
		settle(payout, payReason) {
			if (payout > 0) economy.adjust(interaction.guildId, interaction.user.id, payout, payReason);
			return true;
		},
		release: () => busy.delete(lock),
	};
}

module.exports = { takeStake, takeTicket };
