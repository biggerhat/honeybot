const {
	SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, MessageFlags,
} = require('discord.js');
const {
	COLORS, MIN_BET, MAX_BET, TITLE_ACCEPT_MS, DUEL_CUT,
} = require('../lib/constants');
const { FateDeck, formatCard } = require('../lib/deck');
const { resolveDuel, duelPayout } = require('../lib/games');
const { InsufficientFunds } = require('../lib/economy');
const { CATALOG, label } = require('../lib/shop');
const { money, accent } = require('../lib/ui');
const { playTable } = require('./poker');

const titles = CATALOG.filter((i) => i.challenge);
const ephemeral = (content) => ({ content, flags: MessageFlags.Ephemeral });

const row = (disabled = false) => new ActionRowBuilder().addComponents(
	new ButtonBuilder().setCustomId('title:accept').setLabel('Defend').setStyle(ButtonStyle.Success).setDisabled(disabled),
	new ButtonBuilder().setCustomId('title:decline').setLabel('Forfeit').setStyle(ButtonStyle.Danger).setDisabled(disabled),
);

module.exports = {
	data: new SlashCommandBuilder()
		.setName('challenge')
		.setDescription('Challenge the holder of a challenge title for it: win the game and the title is yours')
		.addStringOption((o) => o.setName('title').setDescription('Which title').setRequired(true).addChoices(...titles.map((t) => ({ name: t.name, value: t.id }))))
		.addStringOption((o) => o.setName('game').setDescription('What to play').setRequired(true).addChoices({ name: 'Fate duel (highest card)', value: 'duel' }, { name: 'Poker (five-card draw)', value: 'poker' }))
		.addIntegerOption((o) => o.setName('bet').setDescription('Soulstones each of you stakes').setRequired(true).setMinValue(MIN_BET).setMaxValue(MAX_BET)),

	async execute(interaction, ctx) {
		const {
			economy, stakes, busy, shop, challenges,
		} = ctx;
		const { guildId, user } = interaction;
		const item = shop.find(interaction.options.getString('title', true));
		const game = interaction.options.getString('game', true);
		const bet = interaction.options.getInteger('bet', true);

		const verdict = challenges.check(guildId, item.id, user.id);
		if (!verdict.ok) return interaction.reply(ephemeral(verdict.reason));
		const holder = await interaction.client.users.fetch(verdict.holderId).catch(() => null);
		if (!holder) return interaction.reply(ephemeral('I can\'t find the current holder.'));

		const locks = [`${guildId}:${user.id}`, `${guildId}:${holder.id}`];
		if (locks.some((l) => busy.has(l))) return interaction.reply(ephemeral('One of you is already in a game.'));
		if (economy.balance(guildId, user.id) < bet) return interaction.reply(ephemeral(`You only have ${money(economy.balance(guildId, user.id))}.`));
		if (economy.balance(guildId, holder.id) < bet) return interaction.reply(ephemeral(`${holder} can't cover ${money(bet)}. Try a smaller bet.`));
		const release = () => locks.forEach((l) => busy.delete(l));
		const take = (to) => shop.transferTitle(guildId, item.id, to.id);

		const invite = new EmbedBuilder()
			.setColor(accent(shop.worn(guildId, user.id), COLORS.gold))
			.setTitle(`Title challenge: ${label(item)}`)
			.setDescription(`${user} challenges ${holder} for **${item.name}** at ${game === 'poker' ? 'poker' : 'a Fate duel'}, ${money(bet)} each (staked once ${holder} accepts).\nWinner takes the pot (${Math.round(DUEL_CUT * 100)}% feeds the jackpot), and if ${user} wins they take the title too. A tie leaves it with the holder.\n${holder} has until <t:${Math.floor(Date.now() / 1000) + TITLE_ACCEPT_MS / 1000}:f> to answer; declining or not answering forfeits the title.`);

		challenges.record(guildId, item.id, user.id, holder.id, game);
		const reply = await interaction.reply({ content: `${holder}`, embeds: [invite], components: [row()], withResponse: true });
		const message = reply.resource.message;
		const collector = message.createMessageComponentCollector({ componentType: ComponentType.Button, time: TITLE_ACCEPT_MS });

		const stillHolds = () => shop.holder(guildId, item.id)?.userId === holder.id;

		async function forfeit(edit, title) {
			if (!stillHolds()) return edit({ content: '', embeds: [invite.setColor(COLORS.push).setTitle('Challenge void').setDescription(`${holder} no longer holds **${item.name}**.`)], components: [row(true)] });
			take(user);
			await edit({ content: '', embeds: [invite.setColor(COLORS.win).setTitle(title).setDescription(`${holder} forfeits. ${user} is now **${label(item)}**.`)], components: [row(true)] });
		}

		collector.on('collect', async (i) => {
			const isHolder = i.user.id === holder.id;
			if (!isHolder && i.user.id !== user.id) return i.reply(ephemeral('This challenge is not yours.'));
			if (!isHolder) return i.reply(ephemeral('Waiting on the holder.'));

			if (!stillHolds()) {
				collector.stop('void');
				return i.update({ content: '', embeds: [invite.setColor(COLORS.push).setTitle('Challenge void').setDescription(`${holder} no longer holds **${item.name}**.`)], components: [row(true)] });
			}
			if (i.customId === 'title:decline') {
				collector.stop('forfeit');
				return forfeit((p) => i.update(p), 'Title forfeited');
			}
			if (locks.some((l) => busy.has(l))) return i.reply(ephemeral('One of you is in another game right now. Try again when it ends.'));
			let challengerStake;
			let holderStake;
			try {
				challengerStake = stakes.take(guildId, user.id, bet, 'title:stake');
			}
			catch (err) {
				if (!(err instanceof InsufficientFunds)) throw err;
				collector.stop('cancelled');
				return i.update({ content: '', embeds: [invite.setColor(COLORS.push).setTitle('Challenge cancelled').setDescription(`${user} can no longer cover ${money(bet)}.`)], components: [row(true)] });
			}
			try {
				holderStake = stakes.take(guildId, holder.id, bet, 'title:stake');
			}
			catch (err) {
				if (!(err instanceof InsufficientFunds)) throw err;
				stakes.settle(challengerStake, bet, 'title:refund');
				return i.reply(ephemeral(`You only have ${money(err.balance)}.`));
			}
			locks.forEach((l) => busy.add(l));

			collector.stop('accepted');
			const ids = [challengerStake, holderStake];
			const players = [user, holder];
			const crown = (winner) => {
				if (winner !== 0) return winner === 1 ? `\n${holder} keeps **${item.name}**.` : `\nA tie: ${holder} keeps **${item.name}**.`;
				return take(user) ? `\n👑 ${user} takes **${label(item)}** from ${holder}!` : '';
			};
			try {
				if (game === 'poker') {
					await i.update({ content: '', embeds: [], components: [] });
					await playTable(interaction, message, players, ids, {
						bet, ctx, release, onResult: (winner) => `\n${crown(winner)}`,
					});
					return undefined;
				}
				const { rounds, winner } = resolveDuel(new FateDeck());
				const pot = bet * 2;
				const flips = rounds.map(([a, b]) => `${formatCard(a)}  vs  ${formatCard(b)}`).join('\n');
				const result = new EmbedBuilder().setTitle(`Title duel: ${item.name}`).addFields({ name: `${user.displayName}  vs  ${holder.displayName}`, value: flips });
				if (winner === null) {
					ids.forEach((id) => stakes.settle(id, bet, 'title:draw'));
					result.setColor(COLORS.push).setDescription(`Fate can't decide. Both stakes are returned.${crown(null)}`);
				}
				else {
					const prize = duelPayout(pot);
					stakes.settle(ids[0], winner === 0 ? prize : 0, 'title:win');
					stakes.settle(ids[1], winner === 1 ? prize : 0, 'title:win');
					economy.feedJackpot(guildId, pot - prize);
					result.setColor(COLORS.win).setDescription(`${players[winner]} wins ${money(prize)}!${crown(winner)}`);
				}
				await i.update({ content: '', embeds: [result], components: [row(true)] });
			}
			finally {
				if (game !== 'poker') release();
			}
			return undefined;
		});

		collector.on('end', async (_collected, reason) => {
			if (reason !== 'time') return;
			await forfeit((p) => message.edit(p).catch(() => null), 'Title forfeited').catch(() => null);
		});
		return undefined;
	},
};
