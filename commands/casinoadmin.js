const { SlashCommandBuilder, MessageFlags, PermissionFlagsBits, ChannelType } = require('discord.js');

const ephemeral = (content) => ({ content, flags: MessageFlags.Ephemeral });

module.exports = {
	data: new SlashCommandBuilder()
		.setName('casinoadmin')
		.setDescription('Casino moderation (Manage Server)')
		.setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
		.addSubcommand((s) => s.setName('channel').setDescription('Only allow games (slots, blackjack, flip, duel, highlow, poker) in one channel')
			.addChannelOption((o) => o.setName('channel').setDescription('The casino channel').addChannelTypes(ChannelType.GuildText).setRequired(true)))
		.addSubcommand((s) => s.setName('anywhere').setDescription('Allow games in every channel again'))
		.addSubcommand((s) => s.setName('clear-profile').setDescription('Remove someone\'s blurb and victory line')
			.addUserOption((o) => o.setName('user').setDescription('Whose text to clear').setRequired(true))),

	async execute(interaction, { profiles, settings }) {
		if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
			return interaction.reply(ephemeral('You need the Manage Server permission.'));
		}
		const sub = interaction.options.getSubcommand();
		if (sub === 'channel') {
			const channel = interaction.options.getChannel('channel', true);
			settings.setCasinoChannel(interaction.guildId, channel.id);
			return interaction.reply(ephemeral(`Games are now only played in ${channel}.`));
		}
		if (sub === 'anywhere') {
			settings.setCasinoChannel(interaction.guildId, null);
			return interaction.reply(ephemeral('Games can be played in any channel.'));
		}
		const target = interaction.options.getUser('user', true);
		const cleared = profiles.clear(interaction.guildId, target.id);
		return interaction.reply(ephemeral(cleared ? `Cleared ${target}'s profile text.` : `${target} has no profile text.`));
	},
};
