const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const { COLORS } = require('./constants');
const { money } = require('./ui');
const { expireDue, remindDue } = require('./titlechallenges');
const { expireGames } = require('./titlepoker');

const LETTERS = ['A', 'B', 'C', 'D', 'E'];
const TICK_MS = 60_000;
// Discord error codes for "Unknown Channel" and "Missing Access": the channel is gone or off-limits.
const GONE = new Set([10003, 50001]);

function roundButtons(round, { closed = false } = {}) {
	return new ActionRowBuilder().addComponents(
		round.choices.map((choice, i) => new ButtonBuilder()
			.setCustomId(`daily:${round.asked_id}:${i}`)
			.setLabel(`${LETTERS[i]}. ${choice}`.slice(0, 80))
			.setStyle(closed && i === round.correct_index ? ButtonStyle.Success : ButtonStyle.Primary)
			.setDisabled(closed)),
	);
}

function roundEmbed(round, { closed = false, answered = 0, correct = 0 } = {}) {
	const meta = [round.category, '★'.repeat(round.difficulty)].filter(Boolean).join(' · ');
	const lines = round.choices.map((c, i) => (closed && i === round.correct_index ? `✅ **${LETTERS[i]}. ${c}**` : `${LETTERS[i]}. ${c}`));
	const embed = new EmbedBuilder()
		.setColor(COLORS.trivia)
		.setTitle(closed ? 'Daily trivia: closed' : 'Daily trivia')
		.setDescription(`**${round.text}**\n\n${lines.join('\n')}`)
		.setFooter({ text: `${meta} · Q#${round.question_id}` });
	if (closed) embed.addFields({ name: 'Result', value: answered ? `${correct} of ${answered} got it right.` : 'Nobody answered.' });
	else embed.addFields({ name: 'How it works', value: 'One try each, no time limit until the next question. Answer right on consecutive days for a streak bonus.' });
	return embed;
}

/** Closes yesterday's round(s) (reveals the answer) and posts a fresh question. */
async function postDaily(client, ctx, guildId, channelId) {
	const { daily } = ctx;
	const channel = await client.channels.fetch(channelId);

	for (const old of daily.closeOpen(guildId)) {
		if (!old.message_id) continue;
		const message = await channel.messages.fetch(old.message_id).catch(() => null);
		await message?.edit({ embeds: [roundEmbed(old, { closed: true, answered: old.answered, correct: old.correct })], components: [roundButtons(old, { closed: true })] }).catch(() => null);
	}

	const round = daily.startRound(guildId, channelId);
	if (!round) return null;
	const sent = await channel.send({ embeds: [roundEmbed(round)], components: [roundButtons(round)] });
	daily.attachMessage(round.asked_id, sent.id);
	return round;
}

const rank = (i) => ['🥇', '🥈', '🥉'][i] ?? `${i + 1}.`;

/** Pays last week's top earners once and announces it where the casino or daily trivia lives. */
async function closeSeasons(client, ctx) {
	for (const settings of ctx.seasons.due()) {
		try {
			const winners = ctx.seasons.close(settings.guild_id);
			const channelId = settings.casino_channel_id ?? settings.trivia_channel_id;
			if (winners.length === 0 || !channelId) continue;
			const lines = winners.map((w, i) => `${rank(i)} <@${w.user_id}>: +${money(w.net)} (prize ${money(w.prize)})`);
			const channel = await client.channels.fetch(channelId);
			await channel.send({
				embeds: [new EmbedBuilder().setColor(COLORS.gold).setTitle('Honeypot Casino: last week\'s top earners').setDescription(lines.join('\n'))],
				allowedMentions: { parse: [] },
			});
		}
		catch (err) {
			console.error(`Season payout failed for guild ${settings.guild_id}:`, err.message);
			ctx.alerts?.error('season payout', err);
		}
	}
}

async function tick(client, ctx) {
	await closeSeasons(client, ctx);
	await expireDue(client, ctx);
	await remindDue(client, ctx);
	await expireGames(client, ctx);
	for (const settings of ctx.daily.due()) {
		try {
			await postDaily(client, ctx, settings.guild_id, settings.trivia_channel_id);
		}
		catch (err) {
			console.error(`Daily trivia failed for guild ${settings.guild_id}:`, err.message);
			ctx.alerts?.error('daily trivia', err);
			if (GONE.has(err.code)) ctx.daily.clearChannel(settings.guild_id);
		}
	}
}

function startScheduler(client, ctx) {
	const run = () => tick(client, ctx).catch((err) => console.error('Scheduler tick failed:', err));
	run();
	return setInterval(run, TICK_MS);
}

function describeResult(result) {
	if (result.status === 'closed') return 'This question is closed.';
	if (result.status === 'already') return 'You already answered today\'s question.';
	if (!result.correct) return `❌ Not quite. The answer was **${result.correctText}**.`;
	const streak = result.bonus ? ` (streak ${result.streak}: +${money(result.bonus)} bonus)` : ` (streak ${result.streak})`;
	const notes = `${result.shielded ? '\n🛡️ A streak shield saved your streak.' : ''}${result.hinted ? '\n✂️ 50/50 used: half points.' : ''}`;
	return `✅ Correct! +${money(result.points + result.bonus)}${streak}${notes}`;
}

/** Handles the persistent `daily:<askedId>:<choice>` answer buttons. */
async function handleDailyButton(interaction, ctx) {
	const [, askedId, choice] = interaction.customId.split(':');
	const result = ctx.daily.answer(Number(askedId), interaction.user.id, Number(choice));

	const content = describeResult(result);
	return interaction.reply({ content, flags: MessageFlags.Ephemeral });
}

module.exports = { startScheduler, postDaily, tick, handleDailyButton, roundEmbed };
