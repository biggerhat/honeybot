const { SlashCommandBuilder, EmbedBuilder, MessageFlags } = require('discord.js');
const { COLORS, SHOP_MAX_STOCK } = require('../lib/constants');
const { InsufficientFunds } = require('../lib/economy');
const { ShopError, KINDS, label, isConsumable } = require('../lib/shop');
const { money } = require('../lib/ui');

const ephemeral = (content) => ({ content, flags: MessageFlags.Ephemeral });
const comma = (n) => n.toLocaleString('en-US');

function section(shop, kind, owned, stock, guildId) {
	const lines = shop.catalog.filter((i) => i.kind === kind).map((i) => {
		const holder = i.challenge ? shop.holder(guildId, i.id) : null;
		const state = holder ? (owned.has(i.id) ? '👑 you hold it' : `held by <@${holder.userId}>: win it with /challenge`) : isConsumable(i) ? `${comma(i.price)} (you have ${stock[i.id] ?? 0})` : owned.has(i.id) ? '✅ owned' : comma(i.price);
		return `${label(i)}: ${state}${i.about ? `\n  ${i.about}` : ''}`;
	});
	return { name: KINDS[kind].label, value: lines.join('\n') };
}

const handlers = {
	async list(interaction, { shop, economy }) {
		const { guildId, user } = interaction;
		const owned = new Set(shop.owned(guildId, user.id));
		const stock = shop.stock(guildId, user.id);
		const embed = new EmbedBuilder()
			.setColor(COLORS.gold)
			.setTitle('Honeypot Casino: the shop')
			.addFields(Object.keys(KINDS).map((kind) => section(shop, kind, owned, stock, guildId)))
			.setFooter({ text: `You have ${comma(economy.balance(guildId, user.id))} Soulstones. Half of everything spent feeds the jackpot.` });
		return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
	},

	async buy(interaction, { shop }) {
		const { guildId, user } = interaction;
		try {
			const quantity = interaction.options.getInteger('quantity') ?? 1;
			const item = shop.buy(guildId, user.id, interaction.options.getString('item', true), quantity);
			if (KINDS[item.kind].equippable) {
				shop.equip(guildId, user.id, item.id);
				return interaction.reply(`${user} bought and is now using **${label(item)}** for ${money(item.price)}.`);
			}
			return interaction.reply(ephemeral(`Bought ${quantity > 1 ? `**${quantity}x ${label(item)}**` : `**${label(item)}**`} for ${money(item.price * quantity)}.`));
		}
		catch (err) {
			if (err instanceof ShopError) return interaction.reply(ephemeral(err.message));
			if (err instanceof InsufficientFunds) return interaction.reply(ephemeral(`You only have ${money(err.balance)}.`));
			throw err;
		}
	},

	async equip(interaction, { shop }) {
		try {
			const item = shop.equip(interaction.guildId, interaction.user.id, interaction.options.getString('item', true));
			return interaction.reply(ephemeral(`Now using **${label(item)}**.`));
		}
		catch (err) {
			if (err instanceof ShopError) return interaction.reply(ephemeral(err.message));
			throw err;
		}
	},

	async unequip(interaction, { shop }) {
		const kind = interaction.options.getString('kind', true);
		shop.unequip(interaction.guildId, interaction.user.id, kind);
		return interaction.reply(ephemeral(`${KINDS[kind].label} reset to the default.`));
	},

	async mine(interaction, { shop }) {
		const { guildId, user } = interaction;
		const owned = shop.owned(guildId, user.id).map((id) => shop.find(id)).filter(Boolean);
		const worn = Object.values(shop.worn(guildId, user.id)).map((i) => i.id);
		const stock = Object.entries(shop.stock(guildId, user.id)).map(([id, n]) => `${label(shop.find(id))} x${n}`);
		const lines = [
			...owned.map((i) => `${label(i)}${worn.includes(i.id) ? ' (in use)' : ''}`),
			...stock,
		];
		return interaction.reply(ephemeral(lines.join('\n') || 'You haven\'t bought anything yet. Try `/shop list`.'));
	},
};

module.exports = {
	data: new SlashCommandBuilder()
		.setName('shop')
		.setDescription('Spend Soulstones on cosmetics and consumables')
		.addSubcommand((s) => s.setName('list').setDescription('See what is for sale'))
		.addSubcommand((s) => s.setName('buy').setDescription('Buy an item')
			.addStringOption((o) => o.setName('item').setDescription('Which item').setRequired(true).setAutocomplete(true))
			.addIntegerOption((o) => o.setName('quantity').setDescription(`How many, for consumables (up to ${SHOP_MAX_STOCK} held at once)`).setMinValue(1).setMaxValue(SHOP_MAX_STOCK)))
		.addSubcommand((s) => s.setName('equip').setDescription('Use a cosmetic you own')
			.addStringOption((o) => o.setName('item').setDescription('Which item').setRequired(true).setAutocomplete(true)))
		.addSubcommand((s) => s.setName('unequip').setDescription('Go back to the default look')
			.addStringOption((o) => o.setName('kind').setDescription('What to reset').setRequired(true)
				.addChoices(...Object.entries(KINDS).filter(([, k]) => k.equippable).map(([value, k]) => ({ name: k.label, value })))))
		.addSubcommand((s) => s.setName('mine').setDescription('What you own and have in stock')),

	async autocomplete(interaction, { shop }) {
		const focused = interaction.options.getFocused().toLowerCase();
		const buying = interaction.options.getSubcommand() === 'buy';
		const owned = new Set(shop.owned(interaction.guildId, interaction.user.id));
		const stock = shop.stock(interaction.guildId, interaction.user.id);
		const pool = shop.catalog.filter((i) => {
			if (buying) return isConsumable(i) ? (stock[i.id] ?? 0) < SHOP_MAX_STOCK : !owned.has(i.id) && !(i.challenge && shop.holder(interaction.guildId, i.id));
			return KINDS[i.kind].equippable && owned.has(i.id);
		});
		const options = pool.map((i) => ({ name: buying ? `${label(i)} (${comma(i.price)})` : label(i), value: i.id }));
		return interaction.respond(options.filter((o) => o.name.toLowerCase().includes(focused)).slice(0, 25));
	},

	async execute(interaction, ctx) {
		return handlers[interaction.options.getSubcommand()](interaction, ctx);
	},
};
