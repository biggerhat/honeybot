const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const {
	COLORS, MIN_BET, MAX_BET, JACKPOT_SLOT_RATE, JACKPOT_MIN_BET, SLOT_REEL_DELAY_MS,
} = require('../lib/constants');
const { spin, evaluate, payout, PAYTABLE } = require('../lib/slots');
const { takeStake } = require('../lib/casino');
const { money } = require('../lib/ui');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const strip = (cells) => `🎰  ${cells.join('  ┃  ')}  🎰`;

module.exports = {
	data: new SlashCommandBuilder()
		.setName('slots')
		.setDescription('Spin the Honeypot slots: match Fate symbols, hunt the Red Joker jackpot')
		.addIntegerOption((o) => o.setName('bet').setDescription('Soulstones to wager').setRequired(true).setMinValue(MIN_BET).setMaxValue(MAX_BET)),

	async execute(interaction, ctx) {
		const { economy } = ctx;
		const { guildId, user } = interaction;
		const bet = interaction.options.getInteger('bet', true);

		const stake = await takeStake(interaction, ctx, bet, 'slots:bet');
		if (!stake) return;

		try {
			economy.feedJackpot(guildId, Math.ceil(bet * JACKPOT_SLOT_RATE));
			const reels = spin();
			const emoji = reels.map((r) => r.emoji);
			const result = evaluate(reels);

			await interaction.reply({ embeds: [new EmbedBuilder().setColor(COLORS.gold).setTitle('Honeypot slots').setDescription(strip(['❔', '❔', '❔']))] });
			for (let i = 1; i <= 3; i++) {
				await sleep(SLOT_REEL_DELAY_MS);
				await interaction.editReply({
					embeds: [new EmbedBuilder().setColor(COLORS.gold).setTitle('Honeypot slots').setDescription(strip([...emoji.slice(0, i), ...Array(3 - i).fill('❔')]))],
				});
			}

			let won = 0;
			let headline = 'No match. The House keeps your stake.';
			let color = COLORS.lose;
			if (result.kind === 'jackpot' && bet >= JACKPOT_MIN_BET) {
				won = economy.winJackpot(guildId, user.id);
				headline = `🎉 JACKPOT! ${user} wins ${money(won)}!`;
				color = COLORS.gold;
			}
			else if (result.kind === 'jackpot') {
				won = bet * PAYTABLE.soulstoneTriple;
				economy.adjust(guildId, user.id, won, 'slots:win');
				headline = `Three Red Jokers! Bet ${money(JACKPOT_MIN_BET)}+ to win the jackpot. Paid ${money(won)}.`;
				color = COLORS.win;
			}
			else {
				won = payout(result, bet);
				if (won > 0) economy.adjust(guildId, user.id, won, 'slots:win');
				if (result.kind === 'pair') headline = `A pair! Paid ${money(won)}.`;
				if (result.kind === 'triple') headline = `Three of a kind! Paid ${money(won)}.`;
				if (result.kind === 'triple-soulstone') headline = `Three Soulstones! Paid ${money(won)}.`;
				if (won > 0) color = COLORS.win;
			}

			const net = won - bet;
			const embed = new EmbedBuilder()
				.setColor(color)
				.setTitle('Honeypot slots')
				.setDescription(`${strip(emoji)}\n\n${headline}`)
				.addFields(
					{ name: 'Result', value: `${net >= 0 ? '+' : ''}${net.toLocaleString('en-US')} → ${money(economy.balance(guildId, user.id))}`, inline: true },
					{ name: 'Jackpot', value: money(economy.jackpot(guildId)), inline: true },
				);
			await interaction.editReply({ embeds: [embed], allowedMentions: { users: [user.id] } });
		}
		finally {
			stake.release();
		}
	},
};
