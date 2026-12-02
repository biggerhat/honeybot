const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { GIVE_DAILY_CAP } = require('../lib/constants');
const { GiftLimit, InsufficientFunds } = require('../lib/economy');
const { money, walletKey } = require('../lib/ui');

const ephemeral = (content) => ({ content, flags: MessageFlags.Ephemeral });

module.exports = {
	data: new SlashCommandBuilder()
		.setName('give')
		.setDescription(`Gift Soulstones to someone (up to ${GIVE_DAILY_CAP} a day)`)
		.addUserOption((o) => o.setName('user').setDescription('Who gets them').setRequired(true))
		.addIntegerOption((o) => o.setName('amount').setDescription('How many').setRequired(true).setMinValue(1).setMaxValue(GIVE_DAILY_CAP)),

	async execute(interaction, { economy, busy }) {
		const { guildId, user } = interaction;
		const target = interaction.options.getUser('user', true);
		const amount = interaction.options.getInteger('amount', true);

		if (target.bot) return interaction.reply(ephemeral('Bots don\'t gamble.'));
		if (target.id === user.id) return interaction.reply(ephemeral('You can\'t gift yourself.'));
		if (busy.has(walletKey(guildId, user.id))) return interaction.reply(ephemeral('Finish your current game first.'));

		try {
			economy.transfer(guildId, user.id, target.id, amount, GIVE_DAILY_CAP);
		}
		catch (err) {
			if (err instanceof InsufficientFunds) return interaction.reply(ephemeral(`You only have ${money(err.balance)}.`));
			if (err instanceof GiftLimit) return interaction.reply(ephemeral(`You can gift ${money(err.remaining)} more today.`));
			throw err;
		}
		return interaction.reply({ content: `${user} gave ${money(amount)} to ${target}.`, allowedMentions: { users: [target.id] } });
	},
};
