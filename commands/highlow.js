const {
	SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, MessageFlags,
} = require('discord.js');
const {
	COLORS, MIN_BET, MAX_BET, GAME_TIMEOUT_MS, HL_MAX_MULTIPLIER,
} = require('../lib/constants');
const { FateDeck, formatCard } = require('../lib/deck');
const { startCard, resolveGuess, guessOdds } = require('../lib/highlow');
const { takeStake, resolveBet } = require('../lib/casino');
const { money, accent, outcomeLook } = require('../lib/ui');

const OUTCOME = {
	cash: { color: COLORS.win, icon: '✅', title: 'Cashed out' },
	refund: { color: COLORS.push, icon: '➖', title: 'Stake returned' },
	lose: { color: COLORS.lose, icon: '❌', title: 'Wrong call: the House wins' },
	bust: { color: COLORS.lose, icon: '❌', title: 'The Black Joker: busted' },
};

const fmt = (m) => `${Math.round(m * 100) / 100}x`;

module.exports = {
	data: new SlashCommandBuilder()
		.setName('highlow')
		.setDescription('High-Low ladder: call higher or lower, climb the ladder, cash out before you miss')
		.addIntegerOption((o) => o.setName('bet').setDescription('Soulstones to wager (default: your favorite bet)').setMinValue(MIN_BET).setMaxValue(MAX_BET)),

	async execute(interaction, ctx) {
		const { economy } = ctx;
		const { guildId, user } = interaction;
		const bet = await resolveBet(interaction, ctx);
		if (bet === null) return;

		const stake = await takeStake(interaction, ctx, bet, 'highlow:bet');
		if (!stake) return;
		const worn = ctx.shop.worn(guildId, user.id);

		const deck = new FateDeck();
		let current = startCard(deck);
		let ended = null;
		let multiplier = 1;
		let steps = 0;
		let done = false;

		const worth = () => Math.floor(bet * multiplier);
		const odds = (guess) => guessOdds(deck.cards, current, guess);

		const board = (extra = '') => new EmbedBuilder()
			.setColor(accent(worn, COLORS.gold))
			.setTitle('High-Low ladder')
			.setDescription([
				`${user} bets ${money(bet)}`,
				`**Current card:** ${formatCard(current)}${ended ? `\n**Next card:** ${formatCard(ended)}` : ''}`,
				`**Ladder:** ${fmt(multiplier)} (cash out for ${money(worth())})${extra}`,
			].join('\n\n'));

		function buttons(disabled = false) {
			const up = odds('higher');
			const down = odds('lower');
			return new ActionRowBuilder().addComponents(
				new ButtonBuilder().setCustomId('hl:higher').setLabel(up ? `Higher (${fmt(up.factor)})` : 'Higher').setEmoji('⬆️').setStyle(ButtonStyle.Primary).setDisabled(disabled || !up),
				new ButtonBuilder().setCustomId('hl:lower').setLabel(down ? `Lower (${fmt(down.factor)})` : 'Lower').setEmoji('⬇️').setStyle(ButtonStyle.Primary).setDisabled(disabled || !down),
				new ButtonBuilder().setCustomId('hl:cash').setLabel(`Cash out (${worth().toLocaleString('en-US')})`).setStyle(ButtonStyle.Success).setDisabled(disabled || steps === 0),
			);
		}

		async function finish(message, outcome, note = '') {
			if (done) return;
			done = true;
			try {
				const payout = outcome === 'cash' || outcome === 'refund' ? worth() : 0;
				stake.settle(payout, `highlow:${outcome === 'refund' ? 'cash' : outcome}`);
				const change = payout - bet;
				const look = outcomeLook(worn, OUTCOME[outcome]);
				const embed = board(note)
					.setColor(look.color)
					.setTitle(look.title)
					.addFields({ name: 'Result', value: `${change >= 0 ? '+' : ''}${change.toLocaleString('en-US')} → ${money(economy.balance(guildId, user.id))}` });
				await message.edit({ embeds: [embed], components: [buttons(true)] });
			}
			finally {
				stake.release();
			}
		}

		let reply;
		try {
			reply = await interaction.reply({ embeds: [board()], components: [buttons()], withResponse: true });
		}
		catch (err) {
			stake.release();
			throw err;
		}
		const message = reply.resource.message;
		const collector = message.createMessageComponentCollector({ componentType: ComponentType.Button, idle: GAME_TIMEOUT_MS });

		collector.on('collect', async (i) => {
			if (i.user.id !== user.id) return i.reply({ content: 'This isn\'t your ladder.', flags: MessageFlags.Ephemeral });

			if (i.customId === 'hl:cash') {
				await i.deferUpdate();
				collector.stop('done');
				return finish(message, 'cash');
			}

			const guess = i.customId === 'hl:higher' ? 'higher' : 'lower';
			const step = odds(guess);
			if (!step) return i.reply({ content: 'No card left could make that call.', flags: MessageFlags.Ephemeral });

			const next = deck.draw();
			const result = resolveGuess(current, next, guess);
			if (result !== 'win') {
				ended = next;
				await i.deferUpdate();
				collector.stop('done');
				return finish(message, result);
			}

			multiplier = Math.min(HL_MAX_MULTIPLIER, multiplier * step.factor);
			steps++;
			current = next;
			const stuck = !odds('higher') && !odds('lower');
			if (multiplier >= HL_MAX_MULTIPLIER || stuck) {
				await i.deferUpdate();
				collector.stop('done');
				return finish(message, 'cash', '\n\n🏆 Top of the ladder: paid out.');
			}
			return i.update({ embeds: [board(`\n\n✅ Right call: ${fmt(step.factor)} on that step.`)], components: [buttons()] });
		});

		collector.on('end', async (_collected, reason) => {
			if (reason !== 'done') await finish(message, steps === 0 ? 'refund' : 'cash', '\n\n⏱️ Time\'s up: you cash out.');
		});
	},
};
