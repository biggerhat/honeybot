const { SlashCommandBuilder, EmbedBuilder, MessageFlags } = require('discord.js');
const { COLORS, DAILY_STREAK_CAP } = require('../lib/constants');
const { money, relativeTime } = require('../lib/ui');

module.exports = {
	data: new SlashCommandBuilder()
		.setName('daily')
		.setDescription('Collect your daily Soulstones; consecutive days build a streak'),

	async execute(interaction, { economy }) {
		const result = economy.claimDaily(interaction.guildId, interaction.user.id);

		if (!result.claimed) {
			return interaction.reply({
				content: `You've already collected today. Come back ${relativeTime(result.nextAt)} (streak: ${result.streak}).`,
				flags: MessageFlags.Ephemeral,
			});
		}

		const shieldNote = result.shielded ? '\n🛡️ A streak shield saved your streak.' : '';
		const streakNote = result.streak >= DAILY_STREAK_CAP ? 'Maximum streak bonus!' : `Streak: ${result.streak} (keep it going for a bigger bonus)`;
		const embed = new EmbedBuilder()
			.setColor(COLORS.gold)
			.setTitle('The House pays out')
			.setDescription(`+${money(result.amount)}\nBalance: ${money(result.balance)}\n${streakNote}${shieldNote}`);
		return interaction.reply({ embeds: [embed] });
	},
};
