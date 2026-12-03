const { SlashCommandBuilder, EmbedBuilder, MessageFlags } = require('discord.js');
const {
	COLORS, MIN_BET, MAX_BET, TICKET_BET, JACKPOT_SLOT_RATE, JACKPOT_MIN_BET, SLOT_REEL_DELAY_MS,
} = require('../lib/constants');
const { spin, evaluate, payout, PAYTABLE } = require('../lib/slots');
const { takeStake, takeTicket } = require('../lib/casino');
const emoji = require('../lib/emoji');
const { money, accent } = require('../lib/ui');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const strip = (cells) => `🎰  ${cells.join('  ┃  ')}  🎰`;

module.exports = {
	data: new SlashCommandBuilder()
		.setName('slots')
		.setDescription('Spin the Honeypot slots: match Fate symbols, hunt the Red Joker jackpot')
		.addIntegerOption((o) => o.setName('bet').setDescription('Soulstones to wager').setMinValue(MIN_BET).setMaxValue(MAX_BET))
		.addBooleanOption((o) => o.setName('ticket').setDescription(`Spend a Jackpot ticket for a free ${TICKET_BET}-Soulstone spin that can win the jackpot`)),

	async execute(interaction, ctx) {
		const { economy } = ctx;
		const { guildId, user } = interaction;
		const free = interaction.options.getBoolean('ticket') ?? false;
		const bet = free ? TICKET_BET : interaction.options.getInteger('bet');
		if (bet === null) {
			return interaction.reply({ content: 'Choose a bet, or set `ticket` to spend a Jackpot ticket.', flags: MessageFlags.Ephemeral });
		}

		const stake = free ? await takeTicket(interaction, ctx) : await takeStake(interaction, ctx, bet, 'slots:bet');
		if (!stake) return;

		try {
			if (!free) economy.feedJackpot(guildId, Math.ceil(bet * JACKPOT_SLOT_RATE));
			const worn = ctx.shop.worn(guildId, user.id);
			const reels = spin();
			const faces = reels.map((r) => worn.reels?.symbols[r.id] ?? (emoji.get(r.id) || r.emoji));
			const result = evaluate(reels);

			await interaction.reply({ embeds: [new EmbedBuilder().setColor(accent(worn, COLORS.gold)).setTitle('Honeypot slots').setDescription(strip(['❔', '❔', '❔']))] });
			for (let i = 1; i <= 3; i++) {
				await sleep(SLOT_REEL_DELAY_MS);
				await interaction.editReply({
					embeds: [new EmbedBuilder().setColor(accent(worn, COLORS.gold)).setTitle('Honeypot slots').setDescription(strip([...faces.slice(0, i), ...Array(3 - i).fill('❔')]))],
				});
			}

			let won = 0;
			let headline = free ? 'No match. Better luck with the next ticket.' : 'No match. The House keeps your stake.';
			let color = COLORS.lose;
			if (result.kind === 'jackpot' && bet >= JACKPOT_MIN_BET) {
				won = economy.winJackpot(guildId, user.id);
				stake.settle(0, 'slots:win');
				headline = `🎉 JACKPOT! ${user} wins ${money(won)}!`;
				color = COLORS.gold;
			}
			else if (result.kind === 'jackpot') {
				won = bet * PAYTABLE.soulstoneTriple;
				stake.settle(won, 'slots:win');
				headline = `Three Red Jokers! Bet ${money(JACKPOT_MIN_BET)}+ to win the jackpot. Paid ${money(won)}.`;
				color = COLORS.win;
			}
			else {
				won = payout(result, bet);
				stake.settle(won, 'slots:win');
				if (result.kind === 'pair') headline = `A pair! Paid ${money(won)}.`;
				if (result.kind === 'triple') headline = `Three of a kind! Paid ${money(won)}.`;
				if (result.kind === 'triple-soulstone') headline = `Three Soulstones! Paid ${money(won)}.`;
				if (won > 0) color = COLORS.win;
			}

			const { win_line: winLine } = ctx.profiles.get(guildId, user.id);
			if (winLine && won >= bet * PAYTABLE.suitTriple) headline += `\n> "${winLine}"`;

			const net = won - (free ? 0 : bet);
			const bigWin = result.kind === 'jackpot' || won >= bet * PAYTABLE.suitTriple;
			const embed = new EmbedBuilder()
				.setColor(accent(worn, color))
				.setAuthor(bigWin && worn.title ? { name: `${worn.title.emoji} ${worn.title.name}` } : null)
				.setTitle('Honeypot slots')
				.setDescription(`${strip(faces)}\n\n${free ? '🎟️ Ticket spin\n' : ''}${headline}`)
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
