const { SlashCommandBuilder, EmbedBuilder, MessageFlags } = require('discord.js');
const { COLORS } = require('../lib/constants');
const { money, CURRENCY } = require('../lib/ui');

module.exports = {
	data: new SlashCommandBuilder()
		.setName('balance')
		.setDescription(`Check your ${CURRENCY} (or someone else's)`)
		.addUserOption((o) => o.setName('user').setDescription('Whose wallet to look at')),

	async execute(interaction, { economy, shop, profiles }) {
		const target = interaction.options.getUser('user') ?? interaction.user;
		const wallet = economy.wallet(interaction.guildId, target.id);
		const worn = shop.worn(interaction.guildId, target.id);
		const title = worn.title;
		const { blurb } = profiles.get(interaction.guildId, target.id);
		const rank = economy.rank(interaction.guildId, target.id);

		const embed = new EmbedBuilder()
			.setColor(worn.color?.color ?? COLORS.gold)
			.setTitle(`${target.displayName}'s wallet`)
			.setAuthor(title ? { name: `${title.emoji} ${title.name}` } : null)
			.setDescription(`${money(wallet.balance)} ${CURRENCY}${blurb ? `\n> ${blurb}` : ''}`)
			.addFields({ name: 'Rank', value: `#${rank}`, inline: true }, { name: 'Daily streak', value: `${wallet.daily_streak}`, inline: true });
		return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
	},
};
