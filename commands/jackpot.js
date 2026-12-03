const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { COLORS, JACKPOT_MIN_BET, JACKPOT_SLOT_RATE } = require('../lib/constants');
const { SYMBOLS, PAYTABLE, jackpotOdds } = require('../lib/slots');
const emoji = require('../lib/emoji');
const { money } = require('../lib/ui');

module.exports = {
	data: new SlashCommandBuilder()
		.setName('jackpot')
		.setDescription('See the server jackpot and the slot pay table'),

	async execute(interaction, { economy }) {
		const symbol = (id) => emoji.get(id) || SYMBOLS.find((s) => s.id === id).emoji;
		const embed = new EmbedBuilder()
			.setColor(COLORS.gold)
			.setTitle('The Honeypot jackpot')
			.setDescription(`# ${money(economy.jackpot(interaction.guildId))}`)
			.addFields(
				{
					name: 'Slots pay table',
					value: [
						`${symbol('joker')}${symbol('joker')}${symbol('joker')}  The jackpot (bet ${JACKPOT_MIN_BET}+), about 1 in ${Math.round(1 / jackpotOdds()).toLocaleString('en-US')} spins`,
						`${symbol('soulstone')}${symbol('soulstone')}${symbol('soulstone')}  ×${PAYTABLE.soulstoneTriple}`,
						`${symbol('rams')}${symbol('rams')}${symbol('rams')}  any three of a suit ×${PAYTABLE.suitTriple}`,
						`Any pair  ×${PAYTABLE.pair}`,
					].join('\n'),
				},
				{ name: 'Where it comes from', value: `${Math.round(JACKPOT_SLOT_RATE * 100)}% of every spin, Cheat Fate fees and the cut from duels.` },
			);
		return interaction.reply({ embeds: [embed] });
	},
};
