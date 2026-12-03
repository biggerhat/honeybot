const {
	SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, MessageFlags,
} = require('discord.js');
const { COLORS, MIN_BET, MAX_BET, DUEL_ACCEPT_MS, DUEL_CUT } = require('../lib/constants');
const { FateDeck, formatCard } = require('../lib/deck');
const { resolveDuel, duelPayout } = require('../lib/games');
const { InsufficientFunds } = require('../lib/economy');
const { money, accent } = require('../lib/ui');

const row = (disabled = false) => new ActionRowBuilder().addComponents(
	new ButtonBuilder().setCustomId('duel:accept').setLabel('Accept').setStyle(ButtonStyle.Success).setDisabled(disabled),
	new ButtonBuilder().setCustomId('duel:decline').setLabel('Decline').setStyle(ButtonStyle.Secondary).setDisabled(disabled),
);

module.exports = {
	data: new SlashCommandBuilder()
		.setName('duel')
		.setDescription('Challenge someone to a Fate duel: highest card takes the pot')
		.addUserOption((o) => o.setName('opponent').setDescription('Who to challenge').setRequired(true))
		.addIntegerOption((o) => o.setName('bet').setDescription('Soulstones each player stakes').setRequired(true).setMinValue(MIN_BET).setMaxValue(MAX_BET)),

	async execute(interaction, { economy, stakes, busy, shop }) {
		const { guildId, user } = interaction;
		const opponent = interaction.options.getUser('opponent', true);
		const bet = interaction.options.getInteger('bet', true);

		if (opponent.bot || opponent.id === user.id) {
			return interaction.reply({ content: 'Pick another player to duel.', flags: MessageFlags.Ephemeral });
		}
		const locks = [`${guildId}:${user.id}`, `${guildId}:${opponent.id}`];
		if (locks.some((l) => busy.has(l))) {
			return interaction.reply({ content: 'One of you is already in a game.', flags: MessageFlags.Ephemeral });
		}
		if (economy.balance(guildId, opponent.id) < bet) {
			return interaction.reply({ content: `${opponent} can't cover ${money(bet)}.`, flags: MessageFlags.Ephemeral });
		}
		let stakeId;
		try {
			stakeId = stakes.take(guildId, user.id, bet, 'duel:stake');
		}
		catch (err) {
			if (!(err instanceof InsufficientFunds)) throw err;
			return interaction.reply({ content: `You only have ${money(err.balance)}.`, flags: MessageFlags.Ephemeral });
		}
		locks.forEach((l) => busy.add(l));

		const invite = new EmbedBuilder()
			.setColor(accent(shop.worn(guildId, user.id), COLORS.gold))
			.setTitle('A Fate duel')
			.setDescription(`${user} challenges ${opponent} for ${money(bet)} each.\nHighest card takes the pot (${Math.round(DUEL_CUT * 100)}% feeds the jackpot).`);

		const reply = await interaction.reply({ content: `${opponent}`, embeds: [invite], components: [row()], withResponse: true });
		const message = reply.resource.message;
		const collector = message.createMessageComponentCollector({ componentType: ComponentType.Button, time: DUEL_ACCEPT_MS });
		let staked = true;
		let opponentStake = null;

		const release = () => locks.forEach((l) => busy.delete(l));
		const refundChallenger = () => {
			if (!staked) return;
			staked = false;
			stakes.settle(stakeId, bet, 'duel:refund');
		};

		collector.on('collect', async (i) => {
			const isOpponent = i.user.id === opponent.id;
			const isChallenger = i.user.id === user.id;
			if (!isOpponent && !isChallenger) return i.reply({ content: 'This duel is not yours.', flags: MessageFlags.Ephemeral });
			if (isChallenger && i.customId === 'duel:accept') return i.reply({ content: 'Waiting on your opponent.', flags: MessageFlags.Ephemeral });

			if (i.customId === 'duel:decline') {
				collector.stop('declined');
				refundChallenger();
				release();
				return i.update({ content: '', embeds: [invite.setColor(COLORS.push).setTitle(isChallenger ? 'Challenge withdrawn' : 'Challenge declined')], components: [row(true)] });
			}

			try {
				opponentStake = stakes.take(guildId, opponent.id, bet, 'duel:stake');
			}
			catch (err) {
				if (!(err instanceof InsufficientFunds)) throw err;
				return i.reply({ content: `You only have ${money(err.balance)}.`, flags: MessageFlags.Ephemeral });
			}

			collector.stop('accepted');
			try {
				const { rounds, winner } = resolveDuel(new FateDeck());
				const players = [user, opponent];
				const pot = bet * 2;
				const flips = rounds.map(([a, b]) => `${formatCard(a)}  vs  ${formatCard(b)}`).join('\n');
				const result = new EmbedBuilder().setTitle('Fate duel').addFields({ name: `${user.displayName}  vs  ${opponent.displayName}`, value: flips });

				if (winner === null) {
					stakes.settle(stakeId, bet, 'duel:draw');
					stakes.settle(opponentStake, bet, 'duel:draw');
					result.setColor(COLORS.push).setDescription('Fate can\'t decide. Both stakes are returned.');
				}
				else {
					const prize = duelPayout(pot);
					stakes.settle(stakeId, winner === 0 ? prize : 0, 'duel:win');
					stakes.settle(opponentStake, winner === 1 ? prize : 0, 'duel:win');
					economy.feedJackpot(guildId, pot - prize);
					result.setColor(accent(shop.worn(guildId, players[winner].id), COLORS.win)).setDescription(`${players[winner]} wins ${money(prize)}!`);
				}
				await i.update({ content: '', embeds: [result], components: [row(true)] });
			}
			finally {
				staked = false;
				release();
			}
		});

		collector.on('end', async (_collected, reason) => {
			if (reason !== 'time') return;
			refundChallenger();
			release();
			await message.edit({ content: '', embeds: [invite.setColor(COLORS.push).setTitle('Challenge expired')], components: [row(true)] }).catch(() => null);
		});
	},
};
