const {
	SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType,
	ComponentType, MessageFlags, PermissionFlagsBits,
} = require('discord.js');
const { COLORS, DAILY_TRIVIA_DEFAULT_HOUR, SUBMISSION_REWARD } = require('../lib/constants');
const { postDaily } = require('../lib/scheduler');
const { money, mention } = require('../lib/ui');

const ephemeral = (content) => ({ content, flags: MessageFlags.Ephemeral });
const LETTERS = ['A', 'B', 'C', 'D'];

const reviewButtons = (id, disabled = false) => new ActionRowBuilder().addComponents(
	new ButtonBuilder().setCustomId(`review:approve:${id}`).setLabel('Approve').setStyle(ButtonStyle.Success).setDisabled(disabled),
	new ButtonBuilder().setCustomId(`review:reject:${id}`).setLabel('Reject').setStyle(ButtonStyle.Danger).setDisabled(disabled),
	new ButtonBuilder().setCustomId('review:stop').setLabel('Stop').setStyle(ButtonStyle.Secondary).setDisabled(disabled),
);

function submissionView(submission, remaining) {
	const lines = submission.choices.map((c, i) => `${i === submission.answer_index ? '✅' : '▫️'} ${LETTERS[i]}. ${c}`);
	const embed = new EmbedBuilder()
		.setColor(COLORS.trivia)
		.setTitle('Question awaiting review')
		.setDescription(`**${submission.text}**\n\n${lines.join('\n')}`)
		.addFields({ name: 'Submitted by', value: mention(submission.user_id), inline: true }, { name: 'Category', value: submission.category, inline: true }, { name: 'Difficulty', value: '★'.repeat(submission.difficulty), inline: true })
		.setFooter({ text: `${remaining} waiting. Approving pays the author ${SUBMISSION_REWARD} Soulstones.` });
	return { embeds: [embed], components: [reviewButtons(submission.id)] };
}

async function review(interaction, { submissions }) {
	const { guildId, user } = interaction;
	const first = submissions.next(guildId);
	if (!first) return interaction.reply(ephemeral('No questions are waiting for review.'));

	const reply = await interaction.reply({ ...submissionView(first, submissions.pending(guildId)), flags: MessageFlags.Ephemeral, withResponse: true });
	const message = reply.resource.message;
	const collector = message.createMessageComponentCollector({ componentType: ComponentType.Button, idle: 300_000 });

	collector.on('collect', async (i) => {
		const [, action, id] = i.customId.split(':');
		if (action === 'stop') {
			collector.stop('stopped');
			return i.update({ components: [reviewButtons(0, true)] });
		}
		if (action === 'approve') submissions.approve(guildId, Number(id), user.id);
		else submissions.reject(guildId, Number(id), user.id);

		const next = submissions.next(guildId);
		if (!next) {
			collector.stop('empty');
			return i.update({ content: 'All caught up.', embeds: [], components: [] });
		}
		return i.update(submissionView(next, submissions.pending(guildId)));
	});
}

const handlers = {
	async channel(interaction, { daily }) {
		const channel = interaction.options.getChannel('channel', true);
		const hour = interaction.options.getInteger('hour') ?? DAILY_TRIVIA_DEFAULT_HOUR;
		daily.setChannel(interaction.guildId, channel.id, hour);
		return interaction.reply(ephemeral(`Daily trivia will post in ${channel} at ${String(hour).padStart(2, '0')}:00 UTC. Use \`/triviaadmin post-now\` to post one immediately.`));
	},

	async off(interaction, { daily }) {
		daily.clearChannel(interaction.guildId);
		return interaction.reply(ephemeral('Daily trivia is off.'));
	},

	async 'post-now'(interaction, ctx) {
		const settings = ctx.daily.settings(interaction.guildId);
		if (!settings?.trivia_channel_id) return interaction.reply(ephemeral('Set a channel first with `/triviaadmin channel`.'));
		await interaction.deferReply({ flags: MessageFlags.Ephemeral });
		const round = await postDaily(interaction.client, ctx, interaction.guildId, settings.trivia_channel_id);
		return interaction.editReply(round ? `Posted in <#${settings.trivia_channel_id}>.` : 'No questions are available.');
	},

	review,

	async disable(interaction, { trivia }) {
		const id = interaction.options.getInteger('id', true);
		return interaction.reply(ephemeral(trivia.setActive(id, false) ? `Question #${id} is disabled and won't be asked again.` : `No question #${id}.`));
	},

	async enable(interaction, { trivia }) {
		const id = interaction.options.getInteger('id', true);
		return interaction.reply(ephemeral(trivia.setActive(id, true) ? `Question #${id} is back in the pool.` : `No question #${id}.`));
	},

	async status(interaction, { daily, submissions, trivia }) {
		const s = daily.settings(interaction.guildId);
		const lines = [
			s?.trivia_channel_id ? `Daily trivia: <#${s.trivia_channel_id}> at ${String(s.trivia_hour).padStart(2, '0')}:00 UTC (last posted ${s.last_trivia_day ?? 'never'})` : 'Daily trivia: off',
			`Questions waiting for review: ${submissions.pending(interaction.guildId)}`,
			`Categories: ${trivia.categories().join(', ')}`,
			`Submission reward: ${money(SUBMISSION_REWARD)}`,
		];
		return interaction.reply(ephemeral(lines.join('\n')));
	},
};

module.exports = {
	data: new SlashCommandBuilder()
		.setName('triviaadmin')
		.setDescription('Trivia settings and moderation (Manage Server)')
		.setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
		.addSubcommand((s) => s.setName('channel').setDescription('Post a daily question in a channel')
			.addChannelOption((o) => o.setName('channel').setDescription('Where to post').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true))
			.addIntegerOption((o) => o.setName('hour').setDescription('Hour of day to post, in UTC (default 18)').setMinValue(0).setMaxValue(23)))
		.addSubcommand((s) => s.setName('off').setDescription('Stop the daily question'))
		.addSubcommand((s) => s.setName('post-now').setDescription('Close the current daily question and post a new one now'))
		.addSubcommand((s) => s.setName('review').setDescription('Approve or reject submitted questions'))
		.addSubcommand((s) => s.setName('disable').setDescription('Remove a question from the pool (the Q# is in its footer)')
			.addIntegerOption((o) => o.setName('id').setDescription('Question number').setRequired(true).setMinValue(1)))
		.addSubcommand((s) => s.setName('enable').setDescription('Put a disabled question back')
			.addIntegerOption((o) => o.setName('id').setDescription('Question number').setRequired(true).setMinValue(1)))
		.addSubcommand((s) => s.setName('status').setDescription('Show the trivia configuration')),

	async execute(interaction, ctx) {
		// Server owners can re-permission slash commands, so check again instead of trusting the default.
		if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
			return interaction.reply(ephemeral('You need the Manage Server permission.'));
		}
		return handlers[interaction.options.getSubcommand()](interaction, ctx);
	},
};
