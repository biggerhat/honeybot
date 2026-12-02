const {
	SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, MessageFlags,
} = require('discord.js');
const { COLORS, TRIVIA_TIMEOUT_MS } = require('../lib/constants');
const { scoreFor, present } = require('../lib/trivia');
const { money, mention, medal } = require('../lib/ui');

const LETTERS = ['A', 'B', 'C', 'D', 'E'];

const buttons = (choices, disabled = false, correctIndex = null) => new ActionRowBuilder().addComponents(
	choices.map((choice, i) => new ButtonBuilder()
		.setCustomId(`trivia:${i}`)
		.setLabel(`${LETTERS[i]}. ${choice}`.slice(0, 80))
		.setStyle(correctIndex === i ? ButtonStyle.Success : ButtonStyle.Primary)
		.setDisabled(disabled)),
);

async function play(interaction, { economy, trivia }) {
	const category = interaction.options.getString('category');
	const asked = trivia.ask(interaction.guildId, category);
	if (!asked) {
		return interaction.reply({ content: 'No questions found for that category.', flags: MessageFlags.Ephemeral });
	}

	const q = present(asked.question);
	const meta = [asked.question.category, '★'.repeat(asked.question.difficulty), asked.question.edition].filter(Boolean).join(' · ');
	const embed = new EmbedBuilder()
		.setColor(COLORS.trivia)
		.setTitle('Malifaux trivia')
		.setDescription(`**${q.text}**\n\n${q.choices.map((c, i) => `${LETTERS[i]}. ${c}`).join('\n')}`)
		.setFooter({ text: `${meta} · ${TRIVIA_TIMEOUT_MS / 1000}s to answer` });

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
		return i.reply({ content: 'Locked in. The answer is revealed when time is up.', flags: MessageFlags.Ephemeral });
	});

	collector.on('end', async () => {
		const winners = [];
		for (const [userId, a] of answers) {
			const correct = a.index === q.correctIndex;
			const points = correct ? scoreFor(asked.question.difficulty, a.elapsed, TRIVIA_TIMEOUT_MS) : 0;
			trivia.record(asked.askedId, userId, correct, points);
			if (correct) {
				economy.adjust(interaction.guildId, userId, points, 'trivia');
				winners.push({ userId, points });
			}
		}
		winners.sort((a, b) => b.points - a.points);

		const result = new EmbedBuilder(embed.toJSON())
			.setDescription(`**${q.text}**\n\n${q.choices.map((c, i) => (i === q.correctIndex ? `✅ **${LETTERS[i]}. ${c}**` : `${LETTERS[i]}. ${c}`)).join('\n')}`)
			.addFields({
				name: winners.length ? 'Correct' : 'Nobody got it',
				value: winners.length
					? winners.map((w, i) => `${medal(i)} ${mention(w.userId)} +${money(w.points)}`).join('\n')
					: `${answers.size} answered, none correct.`,
			});
		await message.edit({ embeds: [result], components: [buttons(q.choices, true, q.correctIndex)], allowedMentions: { parse: [] } });
	});
}

async function stats(interaction, { trivia }) {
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

module.exports = {
	data: new SlashCommandBuilder()
		.setName('trivia')
		.setDescription('Malifaux trivia: correct answers earn points and Soulstones')
		.addSubcommand((s) => s.setName('play').setDescription('Ask a question; anyone can answer')
			.addStringOption((o) => o.setName('category').setDescription('Limit to one category').setAutocomplete(true)))
		.addSubcommand((s) => s.setName('stats').setDescription('Your trivia record')
			.addUserOption((o) => o.setName('user').setDescription('Someone else')))
		.addSubcommand((s) => s.setName('leaderboard').setDescription('Top trivia players here')),

	async autocomplete(interaction, { trivia }) {
		const typed = interaction.options.getFocused().toLowerCase();
		const matches = trivia.categories().filter((c) => c.toLowerCase().includes(typed)).slice(0, 25);
		return interaction.respond(matches.map((c) => ({ name: c, value: c })));
	},

	async execute(interaction, ctx) {
		const handlers = { play, stats, leaderboard };
		return handlers[interaction.options.getSubcommand()](interaction, ctx);
	},
};
