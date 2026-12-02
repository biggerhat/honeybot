const { SlashCommandBuilder, EmbedBuilder, MessageFlags } = require('discord.js');
const { COLORS } = require('../lib/constants');
const { InsufficientFunds } = require('../lib/economy');
const { ShopError, label } = require('../lib/shop');
const { money } = require('../lib/ui');

const ephemeral = (content) => ({ content, flags: MessageFlags.Ephemeral });

const handlers = {
	async list(interaction, { shop, economy }) {
		const { guildId, user } = interaction;
		const owned = new Set(shop.owned(guildId, user.id));
		const lines = shop.catalog.map((t) => `${label(t)}: ${owned.has(t.id) ? '✅ owned' : money(t.price)}`);
		const embed = new EmbedBuilder()
			.setColor(COLORS.gold)
			.setTitle('Honeypot Casino: the shop')
			.setDescription(lines.join('\n'))
			.setFooter({ text: `You have ${economy.balance(guildId, user.id).toLocaleString('en-US')} Soulstones. Titles show beside your name on /balance and /leaderboard.` });
		return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
	},

	async buy(interaction, { shop }) {
		const { guildId, user } = interaction;
		try {
			const item = shop.buy(guildId, user.id, interaction.options.getString('item', true));
			shop.equip(guildId, user.id, item.id);
			return interaction.reply(`${user} bought and is now wearing **${label(item)}** for ${money(item.price)}.`);
		}
		catch (err) {
			if (err instanceof ShopError) return interaction.reply(ephemeral(err.message));
			if (err instanceof InsufficientFunds) return interaction.reply(ephemeral(`You only have ${money(err.balance)}.`));
			throw err;
		}
	},

	async equip(interaction, { shop }) {
		const choice = interaction.options.getString('item', true);
		try {
			const item = shop.equip(interaction.guildId, interaction.user.id, choice === 'none' ? null : choice);
			return interaction.reply(ephemeral(item ? `Now wearing **${label(item)}**.` : 'Title removed.'));
		}
		catch (err) {
			if (err instanceof ShopError) return interaction.reply(ephemeral(err.message));
			throw err;
		}
	},
};

module.exports = {
	data: new SlashCommandBuilder()
		.setName('shop')
		.setDescription('Spend Soulstones on titles')
		.addSubcommand((s) => s.setName('list').setDescription('See what is for sale'))
		.addSubcommand((s) => s.setName('buy').setDescription('Buy a title')
			.addStringOption((o) => o.setName('item').setDescription('Which title').setRequired(true).setAutocomplete(true)))
		.addSubcommand((s) => s.setName('equip').setDescription('Wear a title you own (or "none")')
			.addStringOption((o) => o.setName('item').setDescription('Which title').setRequired(true).setAutocomplete(true))),

	async autocomplete(interaction, { shop }) {
		const focused = interaction.options.getFocused().toLowerCase();
		const buying = interaction.options.getSubcommand() === 'buy';
		const owned = new Set(shop.owned(interaction.guildId, interaction.user.id));
		const pool = buying ? shop.catalog.filter((t) => !owned.has(t.id)) : shop.catalog.filter((t) => owned.has(t.id));
		const options = pool.map((t) => ({ name: buying ? `${label(t)} (${t.price.toLocaleString('en-US')})` : label(t), value: t.id }));
		if (!buying) options.push({ name: 'Remove my title', value: 'none' });
		return interaction.respond(options.filter((o) => o.name.toLowerCase().includes(focused)).slice(0, 25));
	},

	async execute(interaction, ctx) {
		return handlers[interaction.options.getSubcommand()](interaction, ctx);
	},
};
