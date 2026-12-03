const {
	SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, MessageFlags,
} = require('discord.js');
const {
	COLORS, MIN_BET, MAX_BET, GAME_TIMEOUT_MS,
} = require('../lib/constants');
const { FateDeck, formatCard } = require('../lib/deck');
const {
	HANDS, LABELS, PAYTABLE, evaluate, suggestHold, drawHand,
} = require('../lib/poker');
const { takeStake } = require('../lib/casino');
const { money, accent, outcomeLook } = require('../lib/ui');

const OUTCOME = {
	win: { color: COLORS.win, icon: '✅' },
	push: { color: COLORS.push, icon: '➖' },
	lose: { color: COLORS.lose, icon: '❌' },
};

const table = HANDS.filter((h) => PAYTABLE[h] > 0).reverse().map((h) => `${LABELS[h]}: ${PAYTABLE[h]}x`).join('\n');

module.exports = {
	data: new SlashCommandBuilder()
		.setName('poker')
		.setDescription('Fate poker: five-card draw, hold what you like, one draw, paid by your hand')
		.addIntegerOption((o) => o.setName('bet').setDescription('Soulstones to wager').setRequired(true).setMinValue(MIN_BET).setMaxValue(MAX_BET)),

	async execute(interaction, ctx) {
		const { economy } = ctx;
		const { guildId, user } = interaction;
		const bet = interaction.options.getInteger('bet', true);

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
	},
};
