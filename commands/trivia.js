const {
	SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, MessageFlags,
} = require('discord.js');
const { COLORS, TRIVIA_TIMEOUT_MS, SUBMISSION_REWARD } = require('../lib/constants');
const { SubmissionError } = require('../lib/submissions');
const { scoreFor, present } = require('../lib/trivia');
const { money, mention, medal, duration } = require('../lib/ui');

const LETTERS = ['A', 'B', 'C', 'D', 'E'];

const buttons = (choices, disabled = false, correctIndex = null) => new ActionRowBuilder().addComponents(
	choices.map((choice, i) => new ButtonBuilder()
		.setCustomId(`trivia:${i}`)
		.setLabel(`${LETTERS[i]}. ${choice}`.slice(0, 80))
		.setStyle(correctIndex === i ? ButtonStyle.Success : ButtonStyle.Primary)
		.setDisabled(disabled)),
);

const waitText = (ms) => (ms >= 60_000 ? `${Math.ceil(ms / 60_000)} min` : `${Math.max(1, Math.ceil(ms / 1000))}s`);

async function play(interaction, { economy, trivia }) {
	const category = interaction.options.getString('category');
	const asked = trivia.ask(interaction.guildId, category);
	if (!asked) {
		return interaction.reply({ content: 'No questions found for that category.', flags: MessageFlags.Ephemeral });
	}
	if (asked.cooldown) {
		return interaction.reply({ content: `Every question in that category was asked here in the last 24 hours. The next one is available in ${duration(asked.resetMs)}, or try another category.`, flags: MessageFlags.Ephemeral });
	}

	const q = present(asked.question);
	const meta = [asked.question.category, '★'.repeat(asked.question.difficulty), asked.question.edition].filter(Boolean).join(' · ');
	const embed = new EmbedBuilder()
		.setColor(COLORS.trivia)
		.setTitle('Malifaux trivia')
		.setDescription(`**${q.text}**\n\n${q.choices.map((c, i) => `${LETTERS[i]}. ${c}`).join('\n')}`)
		.setFooter({ text: `${meta} · Q#${asked.question.id} · ${TRIVIA_TIMEOUT_MS / 1000}s to answer` });

	const reply = await interaction.reply({ embeds: [embed], components: [buttons(q.choices)], withResponse: true });
	const message = reply.resource.message;
	const startedAt = Date.now();
	const answers = new Map();
	const collector = message.createMessageComponentCollector({ componentType: ComponentType.Button, time: TRIVIA_TIMEOUT_MS });

	collector.on('collect', async (i) => {
		if (answers.has(i.user.id)) {
			return i.reply({ content: 'You already locked in an answer.', flags: MessageFlags.Ephemeral });
		}
		answers.set(i.user.id, { index: Number(i.customId.split(':')[1]), elapsed: Date.now() - startedAt });
		const rate = trivia.rateStatus(interaction.guildId, i.user.id);
		const note = rate.remaining > 0 ? '' : ` You've hit the trivia limit, so this one won't pay. Try again in ${waitText(rate.resetMs)}.`;
		return i.reply({ content: `Locked in. The answer is revealed when time is up.${note}`, flags: MessageFlags.Ephemeral });
	});

	collector.on('end', async () => {
		const winners = [];
		const capped = [];
		for (const [userId, a] of answers) {
			const correct = a.index === q.correctIndex;
			const limited = correct && trivia.rateStatus(interaction.guildId, userId).remaining === 0;
			const points = correct && !limited ? scoreFor(asked.question.difficulty, a.elapsed, TRIVIA_TIMEOUT_MS) : 0;
			trivia.record(asked.askedId, userId, correct, points);
			if (limited) capped.push(userId);
			if (points > 0) {
				economy.adjust(interaction.guildId, userId, points, 'trivia');
				winners.push({ userId, points });
			}
		}
		winners.sort((a, b) => b.points - a.points);

		const fields = [{
			name: winners.length ? 'Correct' : (capped.length ? 'No payouts' : 'Nobody got it'),
			value: winners.length
				? winners.map((w, i) => `${medal(i)} ${mention(w.userId)} +${money(w.points)}`).join('\n')
				: (capped.length ? 'Nobody earned anything this round.' : `${answers.size} answered, none correct.`),
		}];
		if (capped.length) fields.push({ name: 'Trivia limit reached', value: `${capped.map(mention).join(', ')} got it right but earn nothing until their limit resets.` });

		const result = new EmbedBuilder(embed.toJSON())
			.setDescription(`**${q.text}**\n\n${q.choices.map((c, i) => (i === q.correctIndex ? `✅ **${LETTERS[i]}. ${c}**` : `${LETTERS[i]}. ${c}`)).join('\n')}`)
			.addFields(fields);
		await message.edit({ embeds: [result], components: [buttons(q.choices, true, q.correctIndex)], allowedMentions: { parse: [] } });
	});
}

async function submit(interaction, { submissions }) {
	const o = interaction.options;
	try {
		submissions.submit(interaction.guildId, interaction.user.id, {
			text: o.getString('question', true),
			correct: o.getString('answer', true),
			wrong: ['wrong1', 'wrong2', 'wrong3'].map((n) => o.getString(n)).filter(Boolean),
			category: o.getString('category'),
			difficulty: o.getInteger('difficulty') ?? undefined,
		});
	}
	catch (err) {
		if (!(err instanceof SubmissionError)) throw err;
		return interaction.reply({ content: err.message, flags: MessageFlags.Ephemeral });
	}
	return interaction.reply({ content: `Thanks! A moderator will review it. If it's approved it joins the question pool and you earn ${money(SUBMISSION_REWARD)} in this server.`, flags: MessageFlags.Ephemeral });
}

async function stats(interaction, { trivia, daily }) {
	const target = interaction.options.getUser('user') ?? interaction.user;
	const s = trivia.stats(interaction.guildId, target.id);
	const embed = new EmbedBuilder()
		.setColor(COLORS.trivia)
		.setTitle(`${target.displayName}'s trivia record`)
		.addFields(
			{ name: 'Answered', value: `${s.answered}`, inline: true },
			{ name: 'Correct', value: `${s.correct} (${Math.round(s.accuracy * 100)}%)`, inline: true },
			{ name: 'Points', value: `${s.points}`, inline: true },
			{ name: 'Best category', value: s.bestCategory ?? 'n/a', inline: true },
			{ name: 'Daily streak', value: `${daily.streak(interaction.guildId, target.id)}`, inline: true },
		);
	return interaction.reply({ embeds: [embed] });
}

async function leaderboard(interaction, { trivia }) {
	const rows = trivia.leaderboard(interaction.guildId, 10);
	const lines = rows.map((r, i) => `${medal(i)} ${mention(r.user_id)} ${r.points} pts (${r.correct}/${r.answered})`);
	const embed = new EmbedBuilder()
		.setColor(COLORS.trivia)
		.setTitle('Trivia leaderboard')
		.setDescription(lines.join('\n') || 'No answers yet. Try `/trivia play`.');
	return interaction.reply({ embeds: [embed], allowedMentions: { parse: [] } });
}

async function fifty(interaction, { daily }) {
	const result = daily.hint(interaction.guildId, interaction.user.id);
	const messages = {
		none: 'There\'s no open daily question. Ask an admin to set one with `/triviaadmin channel`.',
		answered: 'You already answered today\'s question.',
		'too-few': 'This question has too few choices for a 50/50.',
		'no-item': 'You have no Trivia 50/50. Buy one with `/shop buy`.',
	};
	if (result.status !== 'ok') return interaction.reply({ content: messages[result.status], flags: MessageFlags.Ephemeral });
	const out = result.removed.map((i) => `**${LETTERS[i]}** (${result.choices[i]})`).join(' and ');
	return interaction.reply({ content: `✂️ It is not ${out}. The answer pays half points.`, flags: MessageFlags.Ephemeral });
}

module.exports = {
	data: new SlashCommandBuilder()
		.setName('trivia')
		.setDescription('Malifaux trivia: correct answers earn points and Soulstones')
		.addSubcommand((s) => s.setName('play').setDescription('Ask a question; anyone can answer')
			.addStringOption((o) => o.setName('category').setDescription('Limit to one category').setAutocomplete(true)))
		.addSubcommand((s) => s.setName('submit').setDescription('Suggest a question for the pool (earns Soulstones if approved)')
			.addStringOption((o) => o.setName('question').setDescription('The question').setRequired(true).setMaxLength(300))
			.addStringOption((o) => o.setName('answer').setDescription('The correct answer').setRequired(true).setMaxLength(80))
			.addStringOption((o) => o.setName('wrong1').setDescription('A wrong answer').setRequired(true).setMaxLength(80))
			.addStringOption((o) => o.setName('wrong2').setDescription('Another wrong answer').setMaxLength(80))
			.addStringOption((o) => o.setName('wrong3').setDescription('Another wrong answer').setMaxLength(80))
			.addStringOption((o) => o.setName('category').setDescription('Category (default: community)').setMaxLength(30).setAutocomplete(true))
			.addIntegerOption((o) => o.setName('difficulty').setDescription('How hard it is: 1 easy, 2 medium (default), 3 hard. Harder questions pay more').setMinValue(1).setMaxValue(3)))
		.addSubcommand((s) => s.setName('fifty').setDescription('Use a Trivia 50/50 on today\'s daily question'))
		.addSubcommand((s) => s.setName('stats').setDescription('Your trivia record')
			.addUserOption((o) => o.setName('user').setDescription('Someone else')))
		.addSubcommand((s) => s.setName('leaderboard').setDescription('Top trivia players here')),

	async autocomplete(interaction, { trivia }) {
		const typed = interaction.options.getFocused().toLowerCase();
		const matches = trivia.categories().filter((c) => c.toLowerCase().includes(typed)).slice(0, 25);
		return interaction.respond(matches.map((c) => ({ name: c, value: c })));
	},

	async execute(interaction, ctx) {
		const handlers = { play, submit, fifty, stats, leaderboard };
		return handlers[interaction.options.getSubcommand()](interaction, ctx);
	},
};
