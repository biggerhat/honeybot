const { SlashCommandBuilder, MessageFlags, PermissionFlagsBits } = require('discord.js');

const ephemeral = (content) => ({ content, flags: MessageFlags.Ephemeral });

module.exports = {
	data: new SlashCommandBuilder()
		.setName('casinoadmin')
		.setDescription('Casino moderation (Manage Server)')
		.setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
		.addSubcommand((s) => s.setName('clear-profile').setDescription('Remove someone\'s blurb and victory line')
			.addUserOption((o) => o.setName('user').setDescription('Whose text to clear').setRequired(true))),

	async execute(interaction, { profiles }) {
		if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
			return interaction.reply(ephemeral('You need the Manage Server permission.'));
		}
		const target = interaction.options.getUser('user', true);
		const cleared = profiles.clear(interaction.guildId, target.id);
		return interaction.reply(ephemeral(cleared ? `Cleared ${target}'s profile text.` : `${target} has no profile text.`));
	},
};
