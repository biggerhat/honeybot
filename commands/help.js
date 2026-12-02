const {
	SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder, ComponentType, MessageFlags, PermissionFlagsBits,
} = require('discord.js');
const { COLORS } = require('../lib/constants');
const { REPO, visibleTopics } = require('../lib/help');

const view = (topics, topic) => ({
	embeds: [new EmbedBuilder()
		.setColor(COLORS.gold)
		.setTitle(`${topic.emoji} ${topic.label}`)
		.setDescription(topic.text.join('\n\n'))
		.setFooter({ text: `Pick a topic below. Source and docs: ${REPO}` })],
	components: [new ActionRowBuilder().addComponents(
		new StringSelectMenuBuilder()
			.setCustomId('help:topic')
			.setPlaceholder('Choose a help topic')
			.addOptions(topics.map((t) => ({ label: t.label, value: t.id, emoji: t.emoji, default: t.id === topic.id }))),
	)],
});

module.exports = {
	data: new SlashCommandBuilder()
		.setName('help')
		.setDescription('How the casino and trivia work'),

	async execute(interaction) {
		const topics = visibleTopics(interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) ?? false);
		const reply = await interaction.reply({ ...view(topics, topics[0]), flags: MessageFlags.Ephemeral, withResponse: true });
		const collector = reply.resource.message.createMessageComponentCollector({ componentType: ComponentType.StringSelect, idle: 300_000 });

		collector.on('collect', (i) => {
			const topic = topics.find((t) => t.id === i.values[0]) ?? topics[0];
			return i.update(view(topics, topic));
		});
	},
};
