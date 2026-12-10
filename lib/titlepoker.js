const {
	EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags,
} = require('discord.js');
const { COLORS } = require('./constants');
const { FateDeck, formatCard } = require('./deck');
const { suggestHold, drawHand, compareHands, versusLabel } = require('./poker');
const { duelPayout } = require('./games');
const { label } = require('./shop');
const { money } = require('./ui');
const {
	ephemeral, stamp, fetchUser, messageOf,
} = require('./titleutil');

const cardLines = (cards) => cards.map((card, i) => `**${i + 1}.** ${formatCard(card)}`).join('\n');

const showRow = (id, disabled = false) => new ActionRowBuilder().addComponents(
	new ButtonBuilder().setCustomId(`tpk:${id}:show`).setLabel('Look at your hand').setEmoji('🃏').setStyle(ButtonStyle.Primary).setDisabled(disabled),
);

const holdRows = (id, held) => [
	new ActionRowBuilder().addComponents(held.map((h, k) => new ButtonBuilder()
		.setCustomId(`tpk:${id}:hold:${k}`)
		.setLabel(`Hold ${k + 1}`)
		.setStyle(h ? ButtonStyle.Success : ButtonStyle.Secondary))),
	new ActionRowBuilder().addComponents(
		new ButtonBuilder().setCustomId(`tpk:${id}:draw`).setLabel('Draw').setStyle(ButtonStyle.Primary),
		new ButtonBuilder().setCustomId(`tpk:${id}:suggest`).setLabel('Suggest holds').setEmoji('✨').setStyle(ButtonStyle.Secondary),
	),
];

function tableEmbed(ctx, game, challenger, holder) {
	const item = ctx.shop.find(game.item_id);
	const players = [challenger, holder];
	return new EmbedBuilder()
		.setColor(COLORS.gold)
		.setTitle(`Title poker: ${label(item)}`)
		.setDescription(`${challenger} vs ${holder} for **${item.name}**, pot ${money(game.bet * 2)}. Press **Look at your hand** to see your cards privately, choose what to hold and Draw once. Play whenever you like: whoever hasn't drawn by ${stamp(game.expires_at)} stands pat. If ${challenger} wins they take the title; a tie leaves it with ${holder}.\n\n${players.map((p, n) => `${p} ${game.drawn[n] ? '✅ drawn' : '⏳ choosing'}`).join('\n')}`);
}

function privateEmbed(game, n) {
	const lines = game.hands[n].map((card, k) => `**${k + 1}.** ${formatCard(card)}${!game.drawn[n] && game.held[n][k] ? '  🔒 held' : ''}`);
	return new EmbedBuilder()
		.setColor(COLORS.gold)
		.setTitle(game.drawn[n] ? 'Your final hand' : 'Your hand')
		.setDescription(`${lines.join('\n')}\n\n**${versusLabel(game.hands[n])}**${game.drawn[n] ? '\nWaiting for the showdown.' : ''}`);
}

/** Deals both hands from one shared deck, escrows nothing itself (the caller already took the stakes) and posts the table. */
async function start(interaction, ctx, { pending, challenger, holder, stakeIds }) {
	const deck = new FateDeck();
	const hands = [0, 1].map(() => Array.from({ length: 5 }, () => deck.draw()));
	const id = ctx.titleGames.create({
		guildId: pending.guild_id,
		itemId: pending.item_id,
		challengerId: challenger.id,
		holderId: holder.id,
		bet: pending.bet,
		stakes: stakeIds,
		deck: deck.cards,
		hands,
	});
	const game = ctx.titleGames.get(id);
	await interaction.update({
		content: `${challenger} ${holder}`,
		embeds: [tableEmbed(ctx, game, challenger, holder)],
		components: [showRow(id)],
		allowedMentions: { users: [challenger.id, holder.id] },
	});
	ctx.titleGames.attach(id, interaction.message.channelId ?? interaction.channelId, interaction.message.id);
	return id;
}

/** Settles a game: best hand takes the pot (a tie returns both stakes), and the title moves if the challenger won and the holder still has it. */
async function showdown(client, ctx, id) {
	const { economy, stakes, shop } = ctx;
	const game = ctx.titleGames.get(id);
	if (!game || !ctx.titleGames.close(id)) return;
	const item = shop.find(game.item_id);
	const [challenger, holder] = await Promise.all([fetchUser(client, game.challenger_id), fetchUser(client, game.holder_id)]);
	const players = [challenger, holder];
	const pot = game.bet * 2;
	const result = compareHands(game.hands[0], game.hands[1]);
	const ids = [game.challenger_stake, game.holder_stake];
	let headline;
	if (result === 0) {
		ids.forEach((sid) => stakes.settle(sid, game.bet, 'title:poker-tie'));
		headline = `A dead heat: both stakes are returned and ${holder} keeps **${item.name}**.`;
	}
	else {
		const winner = result > 0 ? 0 : 1;
		const prize = duelPayout(pot);
		stakes.settle(ids[winner], prize, 'title:poker-win');
		stakes.settle(ids[1 - winner], 0, 'title:poker-lose');
		economy.feedJackpot(game.guild_id, pot - prize);
		headline = `${players[winner]} wins ${money(prize)} with ${versusLabel(game.hands[winner])}!`;
		if (winner === 1) {
			headline += `\n${holder} keeps **${item.name}**.`;
		}
		else if (shop.holder(game.guild_id, item.id)?.userId !== holder.id) {
			headline += `\n${holder} no longer holds **${item.name}**, so it stays where it is.`;
		}
		else {
			shop.transferTitle(game.guild_id, item.id, challenger.id);
			headline += `\n👑 ${challenger} takes **${label(item)}** from ${holder}!`;
		}
	}
	const embed = new EmbedBuilder()
		.setColor(result === 0 ? COLORS.push : COLORS.win)
		.setTitle(`Title poker: ${challenger.displayName} vs ${holder.displayName}`)
		.setDescription(headline)
		.addFields(players.map((p, n) => ({ name: `${p.displayName}: ${versusLabel(game.hands[n])}`, value: cardLines(game.hands[n]), inline: true })));
	const found = await messageOf(client, game);
	const payload = {
		content: '', embeds: [embed], components: [showRow(id, true)], allowedMentions: { users: players.map((p) => p.id) },
	};
	if (found) await found.message.edit(payload).catch(() => null);
}

/** Answers `tpk:<id>:<show|hold|draw|suggest>` presses. */
async function handleButton(interaction, ctx) {
	const [, idText, action, slot] = interaction.customId.split(':');
	const id = Number(idText);
	const game = ctx.titleGames.get(id);
	if (!game) return interaction.reply(ephemeral('This game is already over.'));
	const n = [game.challenger_id, game.holder_id].indexOf(interaction.user.id);
	if (n === -1) return interaction.reply(ephemeral('This game is not yours.'));

	if (action === 'show') {
		return interaction.reply({
			embeds: [privateEmbed(game, n)], components: game.drawn[n] ? [] : holdRows(id, game.held[n]), flags: MessageFlags.Ephemeral,
		});
	}
	if (game.drawn[n]) return interaction.reply(ephemeral('You already drew.'));

	if (action === 'draw') {
		const deck = new FateDeck();
		deck.cards = game.deck;
		game.hands[n] = drawHand(deck, game.hands[n], game.held[n]);
		game.deck = deck.cards;
		game.drawn[n] = true;
		ctx.titleGames.save(id, game);
		await interaction.update({ embeds: [privateEmbed(game, n)], components: [] });
		if (game.drawn.every(Boolean)) return showdown(interaction.client, ctx, id);
		const [challenger, holder] = await Promise.all([fetchUser(interaction.client, game.challenger_id), fetchUser(interaction.client, game.holder_id)]);
		const found = await messageOf(interaction.client, game);
		return found?.message.edit({ embeds: [tableEmbed(ctx, game, challenger, holder)], components: [showRow(id)] }).catch(() => null);
	}
	if (action === 'suggest') suggestHold(game.hands[n]).forEach((h, k) => { game.held[n][k] = h; });
	else game.held[n][Number(slot)] = !game.held[n][Number(slot)];
	ctx.titleGames.save(id, game);
	return interaction.update({ embeds: [privateEmbed(game, n)], components: holdRows(id, game.held[n]) });
}

/** Runs the showdown for games whose deadline has passed: anyone who hasn't drawn stands pat. */
async function expireGames(client, ctx) {
	for (const id of ctx.titleGames.due()) {
		try {
			await showdown(client, ctx, id);
		}
		catch (err) {
			console.error('Title poker showdown failed:', err.message);
			ctx.alerts?.error('title poker showdown', err);
		}
	}
}

module.exports = {
	start, handleButton, expireGames, showdown, showRow,
};
