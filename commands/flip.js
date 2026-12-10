const {
	SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, MessageFlags,
} = require('discord.js');
const { COLORS, MIN_BET, MAX_BET, GAME_TIMEOUT_MS } = require('../lib/constants');
const { FateDeck, formatCard } = require('../lib/deck');
const {
	flipPayout, cheatCost, dealOutcome, resolveHand, canRisk, resolveRisk, riskOffer,
} = require('../lib/games');
const { InsufficientFunds } = require('../lib/economy');
const { takeStake, resolveBet } = require('../lib/casino');
const { money, accent, outcomeLook } = require('../lib/ui');

const OUTCOME = {
	win: { color: COLORS.win, icon: '✅', title: 'Fate smiles on you' },
	lose: { color: COLORS.lose, icon: '❌', title: 'The House wins' },
};

const fmtMultiplier = (m) => `${Math.round(m * 10) / 10}x`;

function buttons(cost, risk, bet, disabled = false) {
	const row = new ActionRowBuilder().addComponents(
		new ButtonBuilder().setCustomId('flip:cheat').setLabel(`Cheat Fate (${cost})`).setEmoji('🃏').setStyle(ButtonStyle.Danger).setDisabled(disabled),
		new ButtonBuilder().setCustomId('flip:stand').setLabel('Stand').setStyle(ButtonStyle.Secondary).setDisabled(disabled),
	);
	if (risk) {
		row.addComponents(new ButtonBuilder().setCustomId('flip:risk').setLabel(`Risk it (${risk.cost}) → win +${(risk.payout - bet - risk.cost).toLocaleString('en-US')} / lose -${(bet + risk.cost).toLocaleString('en-US')}`).setEmoji('🎲').setStyle(ButtonStyle.Primary).setDisabled(disabled));
	}
	return row;
}

module.exports = {
	data: new SlashCommandBuilder()
		.setName('flip')
		.setDescription('Beat the House\'s card. Cheat Fate for a second card, or risk your lead for a bigger payout')
		.addIntegerOption((o) => o.setName('bet').setDescription('Soulstones to wager (default: your favorite bet)').setMinValue(MIN_BET).setMaxValue(MAX_BET)),

	async execute(interaction, ctx) {
		const { economy } = ctx;
		const { guildId, user } = interaction;
		const bet = await resolveBet(interaction, ctx);
		if (bet === null) return;

		const stake = await takeStake(interaction, ctx, bet, 'flip:bet');
		if (!stake) return;
		const worn = ctx.shop.worn(guildId, user.id);

		const deck = new FateDeck();
		const cards = [deck.draw()];
		const house = deck.draw();
		const cost = cheatCost(bet);
		let riskCard = null;
		let riskPayout = 0;
		let spent = 0;
		let settled = false;

		const offer = () => (canRisk(cards, house) ? riskOffer(deck.cards, house, bet) : null);

		const board = (extra = '') => new EmbedBuilder()
			.setColor(accent(worn, COLORS.gold))
			.setTitle('Cheat Fate')
			.setDescription(`${user} bets ${money(bet)}\n\n**Your flip:** ${cards.map(formatCard).join('  →  ')}${riskCard ? `\n**Risk flip:** ${formatCard(riskCard)}` : ''}\n**The House:** ${formatCard(house)}${extra}`);

		async function settle(message, note = '') {
			if (settled) return;
			settled = true;
			try {
				const outcome = riskCard ? resolveRisk(riskCard, house) : resolveHand(cards, house);
				const payout = riskCard ? (outcome === 'win' ? riskPayout : 0) : flipPayout(outcome, bet);
				stake.settle(payout, riskCard ? `flip:risk-${outcome}` : `flip:${outcome}`);
				const balance = economy.balance(guildId, user.id);
				const change = payout - bet - spent;
				const look = outcomeLook(worn, OUTCOME[outcome]);
				const embed = board(note)
					.setColor(look.color)
					.setTitle(look.title)
					.addFields({ name: 'Result', value: `${change >= 0 ? '+' : ''}${change.toLocaleString('en-US')} → ${money(balance)}` });
				await message.edit({ embeds: [embed], components: [buttons(cost, riskCard ? null : offer(), bet, true)] });
			}
			finally {
				stake.release();
			}
		}

		const dealt = dealOutcome(cards[0], house);
		if (dealt) {
			try {
				const note = dealt === 'lose'
					? '\n\n🃏 You flipped the Black Joker. Cursed: no cheating, no second chances.'
					: '\n\n🃏 The House flipped the Black Joker and loses on the spot.';
				const reply = await interaction.reply({ embeds: [board()], components: [buttons(cost, null, bet, true)], withResponse: true });
				return await settle(reply.resource.message, note);
			}
			catch (err) {
				stake.release();
				throw err;
			}
		}

		const reply = await interaction.reply({ embeds: [board()], components: [buttons(cost, offer(), bet)], withResponse: true });
		const message = reply.resource.message;
		const collector = message.createMessageComponentCollector({ componentType: ComponentType.Button, time: GAME_TIMEOUT_MS });

		collector.on('collect', async (i) => {
			if (i.user.id !== user.id) return i.reply({ content: 'This isn\'t your hand.', flags: MessageFlags.Ephemeral });

			let note = '';
			if (i.customId === 'flip:cheat' || i.customId === 'flip:risk') {
				const risking = i.customId === 'flip:risk';
				const current = risking ? offer() : null;
				if (risking && !current) return i.reply({ content: 'Risk it is only offered while you are winning.', flags: MessageFlags.Ephemeral });
				const price = risking ? current.cost : cost;
				try {
					economy.adjust(guildId, user.id, -price, risking ? 'flip:risk' : 'flip:cheat');
					economy.feedJackpot(guildId, price);
					spent = price;
				}
				catch (err) {
					if (!(err instanceof InsufficientFunds)) throw err;
					return i.reply({ content: `That costs ${money(price)}; you only have ${money(err.balance)}.`, flags: MessageFlags.Ephemeral });
				}
				const drawn = deck.draw();
				if (risking) {
					riskCard = drawn;
					riskPayout = current.payout;
					note = resolveRisk(drawn, house) === 'win'
						? `\n\n🎲 You risked your lead for ${money(price)} and the new card holds: ${fmtMultiplier(current.multiplier)} pays ${money(current.payout)}.`
						: `\n\n🎲 You risked your lead for ${money(price)} and the new card fell short.`;
				}
				else {
					cards.push(drawn);
					note = drawn.joker === 'black'
						? `\n\n🃏 You cheated Fate for ${money(price)} and flipped the Black Joker. Cursed.`
						: `\n\n🃏 You cheated Fate for ${money(price)} and kept the better card.`;
				}
			}
			await i.deferUpdate();
			collector.stop('done');
			await settle(message, note);
		});

		collector.on('end', async (_collected, reason) => {
			if (reason !== 'done') await settle(message, '\n\n⏱️ Time\'s up: you stand.');
		});
	},
};
