const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { COLORS } = require('../lib/constants');
const { money, mention, medal } = require('../lib/ui');

module.exports = {
	data: new SlashCommandBuilder()
		.setName('leaderboard')
		.setDescription('The richest players in this server'),

	async execute(interaction, { economy, shop }) {
		const rows = economy.leaderboard(interaction.guildId, 10);
		const titles = shop.titles(interaction.guildId);
		const lines = rows.map((r, i) => `${medal(i)} ${titles.get(r.user_id)?.emoji ?? ''} ${mention(r.user_id)} ${money(r.balance)}`);

		const embed = new EmbedBuilder()
			.setColor(COLORS.gold)
			.setTitle('Honeypot Casino: high rollers')
			.setDescription(lines.join('\n') || 'Nobody has played yet. Try `/daily`.');
		return interaction.reply({ embeds: [embed], allowedMentions: { parse: [] } });
	},
};
