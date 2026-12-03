const {
	SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, MessageFlags,
} = require('discord.js');
const { COLORS, MIN_BET, MAX_BET, GAME_TIMEOUT_MS } = require('../lib/constants');
const { FateDeck, formatCard, bestOf } = require('../lib/deck');
const { resolveFlip, flipPayout, cheatCost } = require('../lib/games');
const { InsufficientFunds } = require('../lib/economy');
const { takeStake } = require('../lib/casino');
const { money, accent, outcomeLook } = require('../lib/ui');

const OUTCOME = {
	win: { color: COLORS.win, icon: '✅', title: 'Fate smiles on you' },
	lose: { color: COLORS.lose, icon: '❌', title: 'The House wins' },
	push: { color: COLORS.push, icon: '➖', title: 'A push: stake returned' },
};

function buttons(cost, disabled = false) {
	return new ActionRowBuilder().addComponents(
		new ButtonBuilder().setCustomId('flip:cheat').setLabel(`Cheat Fate (${cost})`).setEmoji('🃏').setStyle(ButtonStyle.Danger).setDisabled(disabled),
		new ButtonBuilder().setCustomId('flip:stand').setLabel('Stand').setStyle(ButtonStyle.Secondary).setDisabled(disabled),
	);
}

module.exports = {
	data: new SlashCommandBuilder()
		.setName('flip')
		.setDescription('Cheat Fate: beat the House\'s card. Pay to flip a second card and keep the better one')
		.addIntegerOption((o) => o.setName('bet').setDescription('Soulstones to wager').setRequired(true).setMinValue(MIN_BET).setMaxValue(MAX_BET)),

	async execute(interaction, ctx) {
		const { economy } = ctx;
		const { guildId, user } = interaction;
		const bet = interaction.options.getInteger('bet', true);

		const stake = await takeStake(interaction, ctx, bet, 'flip:bet');
		if (!stake) return;
		const worn = ctx.shop.worn(guildId, user.id);

		const deck = new FateDeck();
		const cards = [deck.draw()];
		const house = deck.draw();
		const cost = cheatCost(bet);
		let settled = false;

		const board = (extra = '') => new EmbedBuilder()
			.setColor(accent(worn, COLORS.gold))
			.setTitle('Cheat Fate')
			.setDescription(`${user} bets ${money(bet)}\n\n**Your flip:** ${cards.map(formatCard).join('  →  ')}\n**The House:** ${formatCard(house)}${extra}`);

		async function settle(message, note = '') {
			if (settled) return;
			settled = true;
			try {
				const outcome = resolveFlip(bestOf(cards), house);
				const payout = flipPayout(outcome, bet);
				stake.settle(payout, `flip:${outcome}`);
				const balance = economy.balance(guildId, user.id);
				const change = payout - bet - (cards.length > 1 ? cost : 0);
				const look = outcomeLook(worn, OUTCOME[outcome]);
				const embed = board(note)
					.setColor(look.color)
					.setTitle(look.title)
					.addFields({ name: 'Result', value: `${change >= 0 ? '+' : ''}${change.toLocaleString('en-US')} → ${money(balance)}` });
				await message.edit({ embeds: [embed], components: [buttons(cost, true)] });
			}
			finally {
				stake.release();
			}
		}

		const reply = await interaction.reply({ embeds: [board()], components: [buttons(cost)], withResponse: true });
		const message = reply.resource.message;
		const collector = message.createMessageComponentCollector({ componentType: ComponentType.Button, time: GAME_TIMEOUT_MS });

		collector.on('collect', async (i) => {
			if (i.user.id !== user.id) return i.reply({ content: 'This isn\'t your hand.', flags: MessageFlags.Ephemeral });

			let note = '';
			if (i.customId === 'flip:cheat') {
				try {
					economy.adjust(guildId, user.id, -cost, 'flip:cheat');
					economy.feedJackpot(guildId, cost);
					cards.push(deck.draw());
					note = `\n\n🃏 You cheated Fate for ${money(cost)} and kept the better card.`;
				}
				catch (err) {
					if (!(err instanceof InsufficientFunds)) throw err;
					return i.reply({ content: `Cheating costs ${money(cost)}; you only have ${money(err.balance)}.`, flags: MessageFlags.Ephemeral });
				}
			}
			await i.deferUpdate();
			collector.stop('done');
			await settle(message, note);
		});

		// Walking away counts as standing.
		collector.on('end', async (_collected, reason) => {
			if (reason !== 'done') await settle(message, '\n\n⏱️ Time\'s up: you stand.');
		});
	},
};
