const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { COLORS } = require('../lib/constants');
const { money } = require('../lib/ui');

const NAMES = {
	slots: 'Slots', blackjack: 'Blackjack', flip: 'Cheat Fate', duel: 'Duels', highlow: 'High-Low', poker: 'Poker',
};
const signed = (n) => `${n >= 0 ? '+' : '-'}${money(Math.abs(n))}`;

module.exports = {
	data: new SlashCommandBuilder()
		.setName('stats')
		.setDescription('Casino and trivia record')
		.addUserOption((o) => o.setName('user').setDescription('Someone else')),

	async execute(interaction, { economy, stats, trivia, shop }) {
		const { guildId } = interaction;
		const target = interaction.options.getUser('user') ?? interaction.user;
		const record = stats.player(guildId, target.id);
		const wallet = economy.wallet(guildId, target.id);
		const quiz = trivia.stats(guildId, target.id);
		const color = shop.worn(guildId, target.id).color?.color ?? COLORS.gold;

		const played = record.games.filter((g) => g.rounds > 0);
		const lines = played.map((g) => `**${NAMES[g.game]}**: ${g.rounds} played, wagered ${money(g.wagered)}, net ${signed(g.returned - g.wagered)}`);
		const embed = new EmbedBuilder()
			.setColor(color)
			.setTitle(`${target.displayName}'s record`)
			.setDescription(lines.join('\n') || 'No games played yet. Try `/slots` or `/blackjack`.')
			.addFields(
				{ name: 'Net from games', value: signed(record.returned - record.wagered), inline: true },
				{ name: 'Biggest win', value: record.best ? `${money(record.best.amount)} (${NAMES[record.best.game]})` : 'None yet', inline: true },
				{ name: 'Jackpots won', value: `${record.jackpots}`, inline: true },
				{ name: 'Trivia', value: `${quiz.correct ?? 0}/${quiz.answered ?? 0} correct, ${quiz.points ?? 0} pts`, inline: true },
				{ name: 'Daily streak', value: `${wallet.daily_streak}`, inline: true },
				{ name: 'Balance', value: money(wallet.balance), inline: true },
			);
		return interaction.reply({ embeds: [embed], allowedMentions: { parse: [] } });
	},
};
