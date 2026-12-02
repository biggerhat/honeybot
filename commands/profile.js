const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { BLURB_MAX, WIN_LINE_MAX } = require('../lib/constants');

const ephemeral = (content) => ({ content, flags: MessageFlags.Ephemeral });

module.exports = {
	data: new SlashCommandBuilder()
		.setName('profile')
		.setDescription('Personalise how the casino shows you')
		.addSubcommand((s) => s.setName('blurb').setDescription('A short line shown on your /balance (leave empty to clear)')
			.addStringOption((o) => o.setName('text').setDescription('Up to 100 characters').setMaxLength(BLURB_MAX)))
		.addSubcommand((s) => s.setName('winline').setDescription('The line shouted when you win big (needs the Victory line unlock)')
			.addStringOption((o) => o.setName('text').setDescription('Up to 80 characters; empty to clear').setMaxLength(WIN_LINE_MAX))),

	async execute(interaction, { profiles, shop }) {
		const { guildId, user } = interaction;
		const text = interaction.options.getString('text');

		if (interaction.options.getSubcommand() === 'blurb') {
			const value = profiles.setBlurb(guildId, user.id, text);
			return interaction.reply(ephemeral(value ? `Blurb set: ${value}` : 'Blurb cleared.'));
		}
		if (!shop.owned(guildId, user.id).includes('winline')) {
			return interaction.reply(ephemeral('Buy the **Victory line** unlock first: `/shop buy`.'));
		}
		const value = profiles.setWinLine(guildId, user.id, text);
		return interaction.reply(ephemeral(value ? `Victory line set: "${value}"` : 'Victory line cleared.'));
	},
};
