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

const ELSEWHERE = 'Community trivia is reviewed in the main server, so this is only available there.';

/**
 * Which submissions this server may review: its own (no review server configured), all servers' (this is the review
 * server), or none. Moderating the shared question pool (disable and enable) follows the same rule.
 */
function reviewScope(interaction, { reviewGuildId }) {
	if (!reviewGuildId) return { allowed: true, scope: interaction.guildId };
	if (interaction.guildId === reviewGuildId) return { allowed: true, scope: null };
	return { allowed: false, scope: undefined };
}

function submissionView(submission, remaining, serverName = null) {
	const lines = submission.choices.map((c, i) => `${i === submission.answer_index ? '✅' : '▫️'} ${LETTERS[i]}. ${c}`);
	const embed = new EmbedBuilder()
		.setColor(COLORS.trivia)
		.setTitle('Question awaiting review')
		.setDescription(`**${submission.text}**\n\n${lines.join('\n')}`)
		.addFields({ name: 'Submitted by', value: mention(submission.user_id), inline: true }, { name: 'Category', value: submission.category, inline: true }, { name: 'Difficulty', value: '★'.repeat(submission.difficulty), inline: true });
	if (serverName) embed.addFields({ name: 'Server', value: serverName, inline: true });
	embed.setFooter({ text: `${remaining} waiting. Approving pays the author ${SUBMISSION_REWARD} Soulstones in the server it came from.` });
	return { embeds: [embed], components: [reviewButtons(submission.id)] };
}

async function review(interaction, ctx) {
	const { submissions } = ctx;
	const { user } = interaction;
	const { allowed, scope } = reviewScope(interaction, ctx);
	if (!allowed) return interaction.reply(ephemeral(ELSEWHERE));

	const serverName = (submission) => (scope === null ? interaction.client.guilds.cache.get(submission.guild_id)?.name ?? submission.guild_id : null);
	const first = submissions.next(scope);
	if (!first) return interaction.reply(ephemeral('No questions are waiting for review.'));

	const reply = await interaction.reply({ ...submissionView(first, submissions.pending(scope), serverName(first)), flags: MessageFlags.Ephemeral, withResponse: true });
	const message = reply.resource.message;
	const collector = message.createMessageComponentCollector({ componentType: ComponentType.Button, idle: 300_000 });

	collector.on('collect', async (i) => {
		const [, action, id] = i.customId.split(':');
		if (action === 'stop') {
			collector.stop('stopped');
			return i.update({ components: [reviewButtons(0, true)] });
		}
		if (action === 'approve') submissions.approve(scope, Number(id), user.id);
		else submissions.reject(scope, Number(id), user.id);

		const next = submissions.next(scope);
		if (!next) {
			collector.stop('empty');
			return i.update({ content: 'All caught up.', embeds: [], components: [] });
		}
		return i.update(submissionView(next, submissions.pending(scope), serverName(next)));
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

	async disable(interaction, ctx) {
		if (!reviewScope(interaction, ctx).allowed) return interaction.reply(ephemeral(ELSEWHERE));
		const { trivia } = ctx;
		const id = interaction.options.getInteger('id', true);
		return interaction.reply(ephemeral(trivia.setActive(id, false) ? `Question #${id} is disabled and won't be asked again.` : `No question #${id}.`));
	},

	async enable(interaction, ctx) {
		if (!reviewScope(interaction, ctx).allowed) return interaction.reply(ephemeral(ELSEWHERE));
		const { trivia } = ctx;
		const id = interaction.options.getInteger('id', true);
		return interaction.reply(ephemeral(trivia.setActive(id, true) ? `Question #${id} is back in the pool.` : `No question #${id}.`));
	},

	async status(interaction, ctx) {
		const { daily, submissions, trivia } = ctx;
		const { allowed, scope } = reviewScope(interaction, ctx);
		const s = daily.settings(interaction.guildId);
		const lines = [
			s?.trivia_channel_id ? `Daily trivia: <#${s.trivia_channel_id}> at ${String(s.trivia_hour).padStart(2, '0')}:00 UTC (last posted ${s.last_trivia_day ?? 'never'})` : 'Daily trivia: off',
			allowed
				? `Questions waiting for review${scope === null ? ' (all servers)' : ''}: ${submissions.pending(scope)}`
				: `Community questions are reviewed in the main server. Yours still waiting: ${submissions.pending(interaction.guildId)}`,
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
