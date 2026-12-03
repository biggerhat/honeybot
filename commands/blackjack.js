const {
	SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, MessageFlags,
} = require('discord.js');
const { COLORS, MIN_BET, MAX_BET, GAME_TIMEOUT_MS } = require('../lib/constants');
const { FateDeck, formatCard } = require('../lib/deck');
const { handValue, dealerPlay, settle, payout } = require('../lib/blackjack');
const { InsufficientFunds } = require('../lib/economy');
const { takeStake, resolveBet } = require('../lib/casino');
const { money, accent, outcomeLook } = require('../lib/ui');

const OUTCOME = {
	blackjack: { color: COLORS.win, icon: '✅', title: 'Blackjack! Pays 3:2' },
	win: { color: COLORS.win, icon: '✅', title: 'You win' },
	push: { color: COLORS.push, icon: '➖', title: 'Push: stake returned' },
	lose: { color: COLORS.lose, icon: '❌', title: 'The House wins' },
};

const describe = (cards) => {
	const v = handValue(cards);
	if (v.cursed) return `${cards.map(formatCard).join('  ')}  (cursed: bust)`;
	return `${cards.map(formatCard).join('  ')}  (${v.soft ? 'soft ' : ''}${v.total}${v.bust ? ', bust' : ''})`;
};

const buttons = (canDouble, disabled = false) => new ActionRowBuilder().addComponents(
	new ButtonBuilder().setCustomId('bj:hit').setLabel('Hit').setStyle(ButtonStyle.Primary).setDisabled(disabled),
	new ButtonBuilder().setCustomId('bj:stand').setLabel('Stand').setStyle(ButtonStyle.Secondary).setDisabled(disabled),
	new ButtonBuilder().setCustomId('bj:double').setLabel('Double').setStyle(ButtonStyle.Danger).setDisabled(disabled || !canDouble),
);

module.exports = {
	data: new SlashCommandBuilder()
		.setName('blackjack')
		.setDescription('Blackjack on the Fate deck: Red Joker is a wild 1 (1 or 11), Black Joker busts you')
		.addIntegerOption((o) => o.setName('bet').setDescription('Soulstones to wager (default: your favorite bet)').setMinValue(MIN_BET).setMaxValue(MAX_BET)),

	async execute(interaction, ctx) {
		const { economy } = ctx;
		const { guildId, user } = interaction;
		const worn = ctx.shop.worn(guildId, user.id);
		const cardBack = worn.cardback?.glyph ?? '🂠';
		const baseBet = await resolveBet(interaction, ctx);
		if (baseBet === null) return;

		const stake = await takeStake(interaction, ctx, baseBet, 'blackjack:bet');
		if (!stake) return;

		const deck = new FateDeck();
		const player = [deck.draw(), deck.draw()];
		const dealer = [deck.draw(), deck.draw()];
		let bet = baseBet;
		let done = false;

		const board = (reveal) => new EmbedBuilder()
			.setColor(accent(worn, COLORS.gold))
			.setTitle('Fate blackjack')
			.setDescription([
				`${user} bets ${money(bet)}`,
				`**Dealer:** ${reveal ? describe(dealer) : `${formatCard(dealer[0])}  ${cardBack}`}`,
				`**You:** ${describe(player)}`,
			].join('\n\n'));

		async function finish(message, note = '') {
			if (done) return;
			done = true;
			try {
				if (!handValue(player).bust && !handValue(player).blackjack) dealerPlay(deck, dealer);
				const outcome = settle(player, dealer);
				const back = payout(outcome, bet);
				stake.settle(back, `blackjack:${outcome}`);
				const net = back - bet;
				const look = outcomeLook(worn, OUTCOME[outcome]);
				const embed = board(true)
					.setColor(look.color)
					.setTitle(look.title)
					.addFields({ name: 'Result', value: `${net >= 0 ? '+' : ''}${net.toLocaleString('en-US')}${note} → ${money(economy.balance(guildId, user.id))}` });
				await message.edit({ embeds: [embed], components: [buttons(false, true)] });
			}
			finally {
				stake.release();
			}
		}

		const canDouble = () => player.length === 2 && economy.balance(guildId, user.id) >= bet;

		try {
			// A natural on either side ends the hand straight away.
			if (handValue(player).blackjack || handValue(dealer).blackjack) {
				const reply = await interaction.reply({ embeds: [board(false)], components: [buttons(false, true)], withResponse: true });
				return await finish(reply.resource.message);
			}
		}
		catch (err) {
			stake.release();
			throw err;
		}

		const reply = await interaction.reply({ embeds: [board(false)], components: [buttons(canDouble())], withResponse: true });
		const message = reply.resource.message;
		const collector = message.createMessageComponentCollector({ componentType: ComponentType.Button, idle: GAME_TIMEOUT_MS });

		collector.on('collect', async (i) => {
			if (i.user.id !== user.id) return i.reply({ content: 'This isn\'t your hand.', flags: MessageFlags.Ephemeral });

			let note = '';
			if (i.customId === 'bj:double') {
				try {
					stake.topUp(bet, 'blackjack:double');
				}
				catch (err) {
					if (!(err instanceof InsufficientFunds)) throw err;
					return i.reply({ content: `Doubling needs ${money(bet)} more; you have ${money(err.balance)}.`, flags: MessageFlags.Ephemeral });
				}
				bet *= 2;
				player.push(deck.draw());
				note = ' (doubled)';
			}
			else if (i.customId === 'bj:hit') {
				player.push(deck.draw());
			}

			const v = handValue(player);
			const over = i.customId !== 'bj:hit' || v.bust || v.total === 21;
			if (!over) return i.update({ embeds: [board(false)], components: [buttons(false)] });

			await i.deferUpdate();
			collector.stop('done');
			return finish(message, note);
		});

		collector.on('end', async (_collected, reason) => {
			if (reason !== 'done') await finish(message, ' (timed out: stood)');
		});
	},
};
