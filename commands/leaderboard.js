const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { COLORS } = require('../lib/constants');
const { money, mention, medal, accent } = require('../lib/ui');

module.exports = {
	data: new SlashCommandBuilder()
		.setName('leaderboard')
		.setDescription('The richest players in this server')
		.addBooleanOption((o) => o.setName('weekly').setDescription('This week\'s top earners instead (UTC week, top 3 win prizes)')),

	async execute(interaction, { economy, shop, seasons }) {
		const weekly = interaction.options.getBoolean('weekly') ?? false;
		const rows = weekly
			? seasons.current(interaction.guildId, 10).map((r) => ({ user_id: r.user_id, balance: r.net }))
			: economy.leaderboard(interaction.guildId, 10);
		const titles = shop.titles(interaction.guildId);
		const lines = rows.map((r, i) => `${medal(i)} ${titles.get(r.user_id)?.emoji ?? ''} ${mention(r.user_id)} ${money(r.balance)}`);

		const embed = new EmbedBuilder()
			.setColor(accent(shop.worn(interaction.guildId, rows[0]?.user_id), COLORS.gold))
			.setTitle(weekly ? 'Honeypot Casino: this week\'s top earners' : 'Honeypot Casino: high rollers')
			.setDescription(lines.join('\n') || 'Nobody has played yet. Try `/daily`.');
		return interaction.reply({ embeds: [embed], allowedMentions: { parse: [] } });
	},
};
