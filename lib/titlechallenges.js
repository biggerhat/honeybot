const {
	EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags,
} = require('discord.js');
const { COLORS, DUEL_CUT } = require('./constants');
const { FateDeck, formatCard } = require('./deck');
const { resolveDuel, duelPayout } = require('./games');
const { InsufficientFunds } = require('./economy');
const { label } = require('./shop');
const { money, accent } = require('./ui');
const { playTable } = require('../commands/poker');

const ephemeral = (content) => ({ content, flags: MessageFlags.Ephemeral });
const gameName = (game) => (game === 'poker' ? 'poker' : 'a Fate duel');
const stamp = (iso, style = 'f') => `<t:${Math.floor(new Date(iso).getTime() / 1000)}:${style}>`;

/** Users are shown by mention even if Discord can no longer find them. */
async function fetchUser(client, id) {
	return client.users.fetch(id).catch(() => ({ id, displayName: id, toString: () => `<@${id}>` }));
}

/** The Defend / Forfeit buttons; the pending challenge's id travels in the button ids, so they work after a restart. */
const buttons = (id, disabled = false) => new ActionRowBuilder().addComponents(
	new ButtonBuilder().setCustomId(`title:${id}:accept`).setLabel('Defend').setStyle(ButtonStyle.Success).setDisabled(disabled),
	new ButtonBuilder().setCustomId(`title:${id}:decline`).setLabel('Forfeit').setStyle(ButtonStyle.Danger).setDisabled(disabled),
);

function inviteEmbed(ctx, pending, challenger, holder) {
	const item = ctx.shop.find(pending.item_id);
	return new EmbedBuilder()
		.setColor(accent(ctx.shop.worn(pending.guild_id, pending.challenger_id), COLORS.gold))
		.setTitle(`Title challenge: ${label(item)}`)
		.setDescription(`${challenger} challenges ${holder} for **${item.name}** at ${gameName(pending.game)}, ${money(pending.bet)} each (staked once ${holder} accepts).\nWinner takes the pot (${Math.round(DUEL_CUT * 100)}% feeds the jackpot), and if ${challenger} wins they take the title too. A tie leaves it with the holder.\n${holder} has until ${stamp(pending.expires_at)} to answer; declining or not answering forfeits the title.`);
}

const closed = (embed, color, title, description) => ({
	content: '', embeds: [embed.setColor(color).setTitle(title).setDescription(description)], components: [buttons(0, true)],
});

/** Answers a Defend / Forfeit press (global handler for `title:<id>:<accept|decline>`). */
async function handleButton(interaction, ctx) {
	const {
		economy, stakes, busy, shop, challenges,
	} = ctx;
	const [, idText, action] = interaction.customId.split(':');
	const id = Number(idText);
	const pending = challenges.get(id);
	if (!pending) return interaction.reply(ephemeral('This challenge is already over.'));
	if (interaction.user.id !== pending.holder_id) {
		return interaction.reply(ephemeral(interaction.user.id === pending.challenger_id ? 'Waiting on the holder.' : 'This challenge is not yours.'));
	}
	const guildId = pending.guild_id;
	const [challenger, holder] = await Promise.all([fetchUser(interaction.client, pending.challenger_id), fetchUser(interaction.client, pending.holder_id)]);
	const item = shop.find(pending.item_id);
	const embed = inviteEmbed(ctx, pending, challenger, holder);
	const { bet } = pending;

	if (shop.holder(guildId, item.id)?.userId !== holder.id) {
		challenges.close(id);
		return interaction.update(closed(embed, COLORS.push, 'Challenge void', `${holder} no longer holds **${item.name}**.`));
	}
	if (action === 'decline') {
		challenges.close(id);
		shop.transferTitle(guildId, item.id, challenger.id);
		return interaction.update(closed(embed, COLORS.win, 'Title forfeited', `${holder} forfeits. ${challenger} is now **${label(item)}**.`));
	}

	const locks = [`${guildId}:${challenger.id}`, `${guildId}:${holder.id}`];
	if (locks.some((l) => busy.has(l))) return interaction.reply(ephemeral('One of you is in another game right now. Try again when it ends.'));
	let challengerStake;
	let holderStake;
	try {
		challengerStake = stakes.take(guildId, challenger.id, bet, 'title:stake');
	}
	catch (err) {
		if (!(err instanceof InsufficientFunds)) throw err;
		challenges.close(id);
		return interaction.update(closed(embed, COLORS.push, 'Challenge cancelled', `${challenger} can no longer cover ${money(bet)}.`));
	}
	try {
		holderStake = stakes.take(guildId, holder.id, bet, 'title:stake');
	}
	catch (err) {
		if (!(err instanceof InsufficientFunds)) throw err;
		stakes.settle(challengerStake, bet, 'title:refund');
		return interaction.reply(ephemeral(`You only have ${money(err.balance)}.`));
	}
	if (!challenges.close(id)) {
		stakes.settle(challengerStake, bet, 'title:refund');
		stakes.settle(holderStake, bet, 'title:refund');
		return interaction.reply(ephemeral('This challenge is already over.'));
	}
	locks.forEach((l) => busy.add(l));
	const release = () => locks.forEach((l) => busy.delete(l));

	const ids = [challengerStake, holderStake];
	const players = [challenger, holder];
	const crown = (winner) => {
		if (winner === 0) return shop.transferTitle(guildId, item.id, challenger.id) ? `\n👑 ${challenger} takes **${label(item)}** from ${holder}!` : '';
		return winner === 1 ? `\n${holder} keeps **${item.name}**.` : `\nA tie: ${holder} keeps **${item.name}**.`;
	};
	try {
		if (pending.game === 'poker') {
			await interaction.update({ content: '', embeds: [], components: [] });
			return await playTable(interaction, interaction.message, players, ids, {
				bet, ctx, release, onResult: (winner) => `\n${crown(winner)}`,
			});
		}
		const { rounds, winner } = resolveDuel(new FateDeck());
		const pot = bet * 2;
		const flips = rounds.map(([a, b]) => `${formatCard(a)}  vs  ${formatCard(b)}`).join('\n');
		const result = new EmbedBuilder().setTitle(`Title duel: ${item.name}`).addFields({ name: `${challenger.displayName}  vs  ${holder.displayName}`, value: flips });
		if (winner === null) {
			ids.forEach((sid) => stakes.settle(sid, bet, 'title:draw'));
			result.setColor(COLORS.push).setDescription(`Fate can't decide. Both stakes are returned.${crown(null)}`);
		}
		else {
			const prize = duelPayout(pot);
			stakes.settle(ids[0], winner === 0 ? prize : 0, 'title:win');
			stakes.settle(ids[1], winner === 1 ? prize : 0, 'title:win');
			economy.feedJackpot(guildId, pot - prize);
			result.setColor(COLORS.win).setDescription(`${players[winner]} wins ${money(prize)}!${crown(winner)}`);
		}
		await interaction.update({ content: '', embeds: [result], components: [buttons(0, true)] });
	}
	finally {
		if (pending.game !== 'poker') release();
	}
	return undefined;
}

async function messageOf(client, pending) {
	if (!pending.channel_id || !pending.message_id) return null;
	const channel = await client.channels.fetch(pending.channel_id).catch(() => null);
	const message = await channel?.messages.fetch(pending.message_id).catch(() => null);
	return message ? { channel, message } : null;
}

/** Forfeits every challenge whose day is up (run from the scheduler). */
async function expireDue(client, ctx) {
	const { shop, challenges } = ctx;
	for (const pending of challenges.due()) {
		if (!challenges.close(pending.id)) continue;
		try {
			const item = shop.find(pending.item_id);
			const [challenger, holder] = await Promise.all([fetchUser(client, pending.challenger_id), fetchUser(client, pending.holder_id)]);
			const embed = inviteEmbed(ctx, pending, challenger, holder);
			const held = shop.holder(pending.guild_id, item.id)?.userId === holder.id;
			if (held) shop.transferTitle(pending.guild_id, item.id, challenger.id);
			const found = await messageOf(client, pending);
			const payload = held
				? closed(embed, COLORS.win, 'Title forfeited', `${holder} didn't answer in time and forfeits. ${challenger} is now **${label(item)}**.`)
				: closed(embed, COLORS.push, 'Challenge void', `${holder} no longer holds **${item.name}**.`);
			await found?.message.edit({ ...payload, allowedMentions: { parse: [] } }).catch(() => null);
			if (held && found) await found.channel.send({ content: `${challenger} now holds **${label(item)}**!`, allowedMentions: { users: [challenger.id] } }).catch(() => null);
		}
		catch (err) {
			console.error('Title challenge expiry failed:', err.message);
			ctx.alerts?.error('title challenge expiry', err);
		}
	}
}

/** Pings holders whose challenge is halfway to forfeiting. */
async function remindDue(client, ctx) {
	for (const pending of ctx.challenges.needingReminder()) {
		ctx.challenges.markReminded(pending.id);
		try {
			const found = await messageOf(client, pending);
			if (!found) continue;
			const item = ctx.shop.find(pending.item_id);
			await found.channel.send({
				content: `<@${pending.holder_id}> your title **${item.name}** is challenged by <@${pending.challenger_id}>. Answer by ${stamp(pending.expires_at, 'R')} or you forfeit it: ${found.message.url}`,
				allowedMentions: { users: [pending.holder_id] },
			});
		}
		catch (err) {
			console.error('Title challenge reminder failed:', err.message);
		}
	}
}

module.exports = {
	buttons, inviteEmbed, handleButton, expireDue, remindDue, fetchUser, stamp, ephemeral,
};
