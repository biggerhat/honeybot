const { SlashCommandBuilder, EmbedBuilder, MessageFlags } = require('discord.js');
const {
	BLURB_MAX, WIN_LINE_MAX, COLORS, MIN_BET, MAX_BET,
} = require('../lib/constants');
const { label } = require('../lib/shop');
const { money, accent } = require('../lib/ui');

const ephemeral = (content) => ({ content, flags: MessageFlags.Ephemeral });

module.exports = {
	data: new SlashCommandBuilder()
		.setName('profile')
		.setDescription('Personalise how the casino shows you')
		.addSubcommand((s) => s.setName('show').setDescription('Show off a profile card with your title, color, wallet and look')
			.addUserOption((o) => o.setName('user').setDescription('Someone else')))
		.addSubcommand((s) => s.setName('blurb').setDescription('A short line shown on your /balance (leave empty to clear)')
			.addStringOption((o) => o.setName('text').setDescription('Up to 100 characters').setMaxLength(BLURB_MAX)))
		.addSubcommand((s) => s.setName('bet').setDescription('Save a favorite bet, used when you leave the bet out of a solo game (leave empty to clear)')
			.addIntegerOption((o) => o.setName('amount').setDescription('Soulstones').setMinValue(MIN_BET).setMaxValue(MAX_BET)))
		.addSubcommand((s) => s.setName('winline').setDescription('The line shouted when you win big (needs the Victory line unlock)')
			.addStringOption((o) => o.setName('text').setDescription('Up to 80 characters; empty to clear').setMaxLength(WIN_LINE_MAX))),

	async execute(interaction, { profiles, shop, economy }) {
		const { guildId, user } = interaction;
		const text = interaction.options.getString('text');

		if (interaction.options.getSubcommand() === 'show') {
			const target = interaction.options.getUser('user') ?? user;
			const worn = shop.worn(guildId, target.id);
			const { blurb, win_line: winLine } = profiles.get(guildId, target.id);
			const wallet = economy.wallet(guildId, target.id);
			const owned = shop.owned(guildId, target.id).length;
			const look = [worn.color, worn.reels, worn.cardback].filter(Boolean).map(label).join('\n') || 'Default look';
			const embed = new EmbedBuilder()
				.setColor(accent(worn, COLORS.gold))
				.setTitle(`${target.displayName}'s profile`)
				.setAuthor(worn.title ? { name: `${worn.title.emoji} ${worn.title.name}` } : null)
				.setThumbnail(target.displayAvatarURL())
				.setDescription(blurb ? `> ${blurb}` : null)
				.addFields(
					{ name: 'Wallet', value: `${money(wallet.balance)}\nRank #${economy.rank(guildId, target.id)}`, inline: true },
					{ name: 'Daily streak', value: `${wallet.daily_streak}`, inline: true },
					{ name: 'Collection', value: `${owned} item${owned === 1 ? '' : 's'}`, inline: true },
					{ name: 'Look', value: look },
				);
			if (winLine) embed.addFields({ name: 'Victory line', value: `"${winLine}"` });
			return interaction.reply({ embeds: [embed], allowedMentions: { parse: [] } });
		}

		if (interaction.options.getSubcommand() === 'bet') {
			const value = profiles.setFavoriteBet(guildId, user.id, interaction.options.getInteger('amount'));
			return interaction.reply(ephemeral(value ? `Favorite bet saved: ${value}. Leave the bet out of /slots, /blackjack, /flip, /highlow or /poker to use it.` : 'Favorite bet cleared.'));
		}

		if (interaction.options.getSubcommand() === 'blurb') {
			const value = profiles.setBlurb(guildId, user.id, text);
			return interaction.reply(ephemeral(value ? `Blurb set: ${value}` : 'Blurb cleared.'));
		}
		if (!shop.owned(guildId, user.id).includes('winline')) {
			return interaction.reply(ephemeral('Buy the **Victory line** unlock first: `/shop buy`.'));
		}
		const value = profiles.setWinLine(guildId, user.id, text);
		return interaction.reply(ephemeral(value ? `Victory line set: "${value}"` : 'Victory line cleared.'));
	},
};
