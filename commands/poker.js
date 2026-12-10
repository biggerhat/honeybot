const {
	SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, MessageFlags,
} = require('discord.js');
const {
	COLORS, MIN_BET, MAX_BET, GAME_TIMEOUT_MS, DUEL_ACCEPT_MS, DUEL_CUT, POKER_VERSUS_MS,
} = require('../lib/constants');
const { FateDeck, formatCard } = require('../lib/deck');
const {
	HANDS, LABELS, PAYTABLE, evaluate, suggestHold, drawHand, compareHands, versusLabel,
} = require('../lib/poker');
const { duelPayout } = require('../lib/games');
const { InsufficientFunds } = require('../lib/economy');
const { takeStake, resolveBet } = require('../lib/casino');
const { money, accent, outcomeLook } = require('../lib/ui');

const OUTCOME = {
	win: { color: COLORS.win, icon: '✅' },
	push: { color: COLORS.push, icon: '➖' },
	lose: { color: COLORS.lose, icon: '❌' },
};

const table = HANDS.filter((h) => PAYTABLE[h] > 0).reverse().map((h) => `${LABELS[h]}: ${PAYTABLE[h]}x`).join('\n');

async function solo(interaction, ctx) {
	const { economy } = ctx;
	const { guildId, user } = interaction;
	const bet = await resolveBet(interaction, ctx);
	if (bet === null) return;

	const stake = await takeStake(interaction, ctx, bet, 'poker:bet');
	if (!stake) return;
	const worn = ctx.shop.worn(guildId, user.id);

	const deck = new FateDeck();
	let hand = Array.from({ length: 5 }, () => deck.draw());
	const held = [false, false, false, false, false];
	let done = false;

	const board = () => {
		const lines = hand.map((card, i) => `**${i + 1}.** ${formatCard(card)}${!done && held[i] ? '  🔒 held' : ''}`);
		const made = evaluate(hand);
		return new EmbedBuilder()
			.setColor(accent(worn, COLORS.gold))
			.setTitle('Fate poker')
			.setDescription(`${user} bets ${money(bet)}\n\n${lines.join('\n')}\n\n**${done ? 'Final hand' : 'You have'}:** ${LABELS[made]}${PAYTABLE[made] > 0 ? ` (${PAYTABLE[made]}x)` : ''}`)
			.addFields({ name: 'Pays (Red Joker wild, Black Joker blank)', value: table })
			.setFooter({ text: 'Toggle the cards to hold, then Draw. One draw only.' });
	};

	const components = (disabled = false) => [
		new ActionRowBuilder().addComponents(held.map((h, i) => new ButtonBuilder()
			.setCustomId(`pk:hold:${i}`)
			.setLabel(`Hold ${i + 1}`)
			.setStyle(h ? ButtonStyle.Success : ButtonStyle.Secondary)
			.setDisabled(disabled))),
		new ActionRowBuilder().addComponents(
			new ButtonBuilder().setCustomId('pk:draw').setLabel('Draw').setStyle(ButtonStyle.Primary).setDisabled(disabled),
			new ButtonBuilder().setCustomId('pk:suggest').setLabel('Suggest holds').setEmoji('✨').setStyle(ButtonStyle.Secondary).setDisabled(disabled),
		),
	];

	async function finish(message, note = '') {
		if (done) return;
		done = true;
		try {
			const made = evaluate(hand);
			const payout = PAYTABLE[made] * bet;
			stake.settle(payout, `poker:${made}`);
			const outcome = payout > bet ? 'win' : payout === bet ? 'push' : 'lose';
			const change = payout - bet;
			const look = outcomeLook(worn, { ...OUTCOME[outcome], title: payout > 0 ? `${LABELS[made]}: pays ${PAYTABLE[made]}x` : 'No winning hand' });
			const embed = board()
				.setColor(look.color)
				.setTitle(look.title)
				.setFooter({ text: `${note}Result: ${change >= 0 ? '+' : ''}${change.toLocaleString('en-US')} → balance ${economy.balance(guildId, user.id).toLocaleString('en-US')}`.trim() });
			await message.edit({ embeds: [embed], components: components(true) });
		}
		finally {
			stake.release();
		}
	}

	let reply;
	try {
		reply = await interaction.reply({ embeds: [board()], components: components(), withResponse: true });
	}
	catch (err) {
		stake.release();
		throw err;
	}
	const message = reply.resource.message;
	const collector = message.createMessageComponentCollector({ componentType: ComponentType.Button, idle: GAME_TIMEOUT_MS });

	collector.on('collect', async (i) => {
		if (i.user.id !== user.id) return i.reply({ content: 'This isn\'t your hand.', flags: MessageFlags.Ephemeral });

		if (i.customId === 'pk:draw') {
			hand = drawHand(deck, hand, held);
			await i.deferUpdate();
			collector.stop('done');
			return finish(message);
		}
		if (i.customId === 'pk:suggest') {
			suggestHold(hand).forEach((h, n) => { held[n] = h; });
		}
		else {
			const n = Number(i.customId.split(':')[2]);
			held[n] = !held[n];
		}
		return i.update({ embeds: [board()], components: components() });
	});

	collector.on('end', async (_collected, reason) => {
		if (reason !== 'done') await finish(message, '⏱️ Time\'s up: you stood pat. ');
	});
}

const cardLines = (cards) => cards.map((card, i) => `**${i + 1}.** ${formatCard(card)}`).join('\n');

async function versus(interaction, ctx) {
	const {
		economy, stakes, busy, shop,
	} = ctx;
	const { guildId, user } = interaction;
	const opponent = interaction.options.getUser('opponent', true);
	const bet = interaction.options.getInteger('bet');
	if (bet === null) {
		return interaction.reply({ content: 'Choose a bet to play against another player.', flags: MessageFlags.Ephemeral });
	}

	if (opponent.bot || opponent.id === user.id) {
		return interaction.reply({ content: 'Pick another player to play poker against.', flags: MessageFlags.Ephemeral });
	}
	const locks = [`${guildId}:${user.id}`, `${guildId}:${opponent.id}`];
	if (locks.some((l) => busy.has(l))) {
		return interaction.reply({ content: 'One of you is already in a game.', flags: MessageFlags.Ephemeral });
	}
	if (economy.balance(guildId, opponent.id) < bet) {
		return interaction.reply({ content: `${opponent} can't cover ${money(bet)}.`, flags: MessageFlags.Ephemeral });
	}
	let challengerStake;
	try {
		challengerStake = stakes.take(guildId, user.id, bet, 'poker:bet');
	}
	catch (err) {
		if (!(err instanceof InsufficientFunds)) throw err;
		return interaction.reply({ content: `You only have ${money(err.balance)}.`, flags: MessageFlags.Ephemeral });
	}
	locks.forEach((l) => busy.add(l));

	const release = () => locks.forEach((l) => busy.delete(l));
	let staked = true;
	const refundChallenger = () => {
		if (!staked) return;
		staked = false;
		stakes.settle(challengerStake, bet, 'poker:refund');
	};
	const inviteRow = (disabled = false) => new ActionRowBuilder().addComponents(
		new ButtonBuilder().setCustomId('pkv:accept').setLabel('Accept').setStyle(ButtonStyle.Success).setDisabled(disabled),
		new ButtonBuilder().setCustomId('pkv:decline').setLabel('Decline').setStyle(ButtonStyle.Danger).setDisabled(disabled),
	);
	const invite = new EmbedBuilder()
		.setColor(accent(shop.worn(guildId, user.id), COLORS.gold))
		.setTitle('A Fate poker game')
		.setDescription(`${user} challenges ${opponent} to five-card draw for ${money(bet)} each.\nBest hand takes the pot (${Math.round(DUEL_CUT * 100)}% feeds the jackpot). Each of you sees only your own cards. A tie returns both stakes.`);

	let reply;
	try {
		reply = await interaction.reply({
			content: `${opponent}`, embeds: [invite], components: [inviteRow()], withResponse: true,
		});
	}
	catch (err) {
		refundChallenger();
		release();
		throw err;
	}
	const message = reply.resource.message;
	const collector = message.createMessageComponentCollector({ componentType: ComponentType.Button, time: DUEL_ACCEPT_MS });
	let opponentStake = null;

	collector.on('collect', async (i) => {
		const isOpponent = i.user.id === opponent.id;
		const isChallenger = i.user.id === user.id;
		if (!isOpponent && !isChallenger) return i.reply({ content: 'This game is not yours.', flags: MessageFlags.Ephemeral });
		if (isChallenger && i.customId === 'pkv:accept') return i.reply({ content: 'Waiting on your opponent.', flags: MessageFlags.Ephemeral });

		if (i.customId === 'pkv:decline') {
			collector.stop('declined');
			refundChallenger();
			release();
			return i.update({ content: '', embeds: [invite.setColor(COLORS.push).setTitle(isChallenger ? 'Challenge withdrawn' : 'Challenge declined')], components: [inviteRow(true)] });
		}

		try {
			opponentStake = stakes.take(guildId, opponent.id, bet, 'poker:bet');
		}
		catch (err) {
			if (!(err instanceof InsufficientFunds)) throw err;
			return i.reply({ content: `You only have ${money(err.balance)}.`, flags: MessageFlags.Ephemeral });
		}

		collector.stop('accepted');
		try {
			await i.update({ content: '', embeds: [], components: [] });
			await playTable(interaction, message, [user, opponent], [challengerStake, opponentStake], { bet, ctx, release });
		}
		finally {
			staked = false;
		}
	});

	collector.on('end', async (_collected, reason) => {
		if (reason !== 'time') return;
		refundChallenger();
		release();
		await message.edit({ content: '', embeds: [invite.setColor(COLORS.push).setTitle('Challenge expired')], components: [inviteRow(true)] }).catch(() => null);
	});
	return undefined;
}

async function playTable(interaction, message, players, stakeIds, {
	bet, ctx, release, onResult,
}) {
	const { economy, stakes, shop } = ctx;
	const { guildId } = interaction;
	const id = interaction.id;
	const deck = new FateDeck();
	const hands = players.map(() => Array.from({ length: 5 }, () => deck.draw()));
	const held = players.map(() => [false, false, false, false, false]);
	const drawn = [false, false];
	const pot = bet * 2;
	let finished = false;
	const color = accent(shop.worn(guildId, players[0].id), COLORS.gold);

	const showRow = (disabled = false) => new ActionRowBuilder().addComponents(
		new ButtonBuilder().setCustomId(`pkv:${id}:show`).setLabel('Look at your hand').setEmoji('🃏').setStyle(ButtonStyle.Primary).setDisabled(disabled),
	);
	const tableEmbed = () => new EmbedBuilder()
		.setColor(color)
		.setTitle(`Fate poker: ${players[0].displayName} vs ${players[1].displayName}`)
		.setDescription(`Pot ${money(pot)}. Press **Look at your hand** to see your cards privately, choose what to hold and Draw once.\n\n${players.map((p, n) => `${p} ${drawn[n] ? '✅ drawn' : '⏳ choosing'}`).join('\n')}`);

	const holdRows = (n) => [
		new ActionRowBuilder().addComponents(held[n].map((h, k) => new ButtonBuilder()
			.setCustomId(`pkv:${id}:hold:${k}`)
			.setLabel(`Hold ${k + 1}`)
			.setStyle(h ? ButtonStyle.Success : ButtonStyle.Secondary))),
		new ActionRowBuilder().addComponents(
			new ButtonBuilder().setCustomId(`pkv:${id}:draw`).setLabel('Draw').setStyle(ButtonStyle.Primary),
			new ButtonBuilder().setCustomId(`pkv:${id}:suggest`).setLabel('Suggest holds').setEmoji('✨').setStyle(ButtonStyle.Secondary),
		),
	];
	const privateView = (n) => {
		const lines = hands[n].map((card, k) => `**${k + 1}.** ${formatCard(card)}${!drawn[n] && held[n][k] ? '  🔒 held' : ''}`);
		return new EmbedBuilder()
			.setColor(color)
			.setTitle(drawn[n] ? 'Your final hand' : 'Your hand')
			.setDescription(`${lines.join('\n')}\n\n**${versusLabel(hands[n])}**${drawn[n] ? '\nWaiting for your opponent.' : ''}`);
	};

	async function showdown() {
		if (finished) return;
		finished = true;
		try {
			const result = compareHands(hands[0], hands[1]);
			let headline;
			if (result === 0) {
				stakes.settle(stakeIds[0], bet, 'poker:tie');
				stakes.settle(stakeIds[1], bet, 'poker:tie');
				headline = 'A dead heat: both stakes are returned.';
			}
			else {
				const winner = result > 0 ? 0 : 1;
				const prize = duelPayout(pot);
				stakes.settle(stakeIds[winner], prize, 'poker:win');
				stakes.settle(stakeIds[1 - winner], 0, 'poker:lose');
				economy.feedJackpot(guildId, pot - prize);
				headline = `${players[winner]} wins ${money(prize)} with ${versusLabel(hands[winner])}!`;
			}
			if (onResult) headline += onResult(result === 0 ? null : (result > 0 ? 0 : 1)) ?? '';
			const embed = new EmbedBuilder()
				.setColor(result === 0 ? COLORS.push : COLORS.win)
				.setTitle(`Fate poker: ${players[0].displayName} vs ${players[1].displayName}`)
				.setDescription(headline)
				.addFields(players.map((p, n) => ({ name: `${p.displayName}: ${versusLabel(hands[n])}`, value: cardLines(hands[n]), inline: true })));
			await message.edit({
				content: '', embeds: [embed], components: [showRow(true)], allowedMentions: { users: players.map((p) => p.id) },
			});
		}
		finally {
			release();
		}
	}

	await message.edit({ embeds: [tableEmbed()], components: [showRow()] });
	const channel = interaction.channel ?? await interaction.client.channels.fetch(interaction.channelId);
	const collector = channel.createMessageComponentCollector({
		componentType: ComponentType.Button,
		filter: (i) => i.customId.startsWith(`pkv:${id}:`),
		time: POKER_VERSUS_MS,
	});

	collector.on('collect', async (i) => {
		const n = players.findIndex((p) => p.id === i.user.id);
		if (n === -1) return i.reply({ content: 'This game is not yours.', flags: MessageFlags.Ephemeral });
		const action = i.customId.split(':')[2];

		if (action === 'show') {
			return i.reply({ embeds: [privateView(n)], components: drawn[n] ? [] : holdRows(n), flags: MessageFlags.Ephemeral });
		}
		if (drawn[n]) return i.reply({ content: 'You already drew.', flags: MessageFlags.Ephemeral });

		if (action === 'draw') {
			hands[n] = drawHand(deck, hands[n], held[n]);
			drawn[n] = true;
			await i.update({ embeds: [privateView(n)], components: [] });
			if (drawn.every(Boolean)) {
				collector.stop('done');
				return showdown();
			}
			return message.edit({ embeds: [tableEmbed()], components: [showRow()] }).catch(() => null);
		}
		if (action === 'suggest') suggestHold(hands[n]).forEach((h, k) => { held[n][k] = h; });
		else held[n][Number(i.customId.split(':')[3])] = !held[n][Number(i.customId.split(':')[3])];
		return i.update({ embeds: [privateView(n)], components: holdRows(n) });
	});

	collector.on('end', async (_collected, reason) => {
		if (reason !== 'done') await showdown();
	});
}

module.exports = {
	playTable,
	data: new SlashCommandBuilder()
		.setName('poker')
		.setDescription('Fate poker: five-card draw against the House, or head to head against another player')
		.addIntegerOption((o) => o.setName('bet').setDescription('Soulstones to wager (default: your favorite bet; needed against another player)').setMinValue(MIN_BET).setMaxValue(MAX_BET))
		.addUserOption((o) => o.setName('opponent').setDescription('Play head to head against another player instead of the House')),

	async execute(interaction, ctx) {
		return interaction.options.getUser('opponent') ? versus(interaction, ctx) : solo(interaction, ctx);
	},
};
