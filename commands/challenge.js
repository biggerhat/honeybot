const { SlashCommandBuilder } = require('discord.js');
const { MIN_BET, MAX_BET } = require('../lib/constants');
const { CATALOG, label } = require('../lib/shop');
const { money } = require('../lib/ui');
const {
	buttons, inviteEmbed, fetchUser, stamp, ephemeral,
} = require('../lib/titlechallenges');

const titles = CATALOG.filter((i) => i.challenge);

async function start(interaction, ctx) {
	const {
		economy, busy, shop, challenges,
	} = ctx;
	const { guildId, user } = interaction;
	const item = shop.find(interaction.options.getString('title', true));
	const game = interaction.options.getString('game', true);
	const bet = interaction.options.getInteger('bet', true);

	const verdict = challenges.check(guildId, item.id, user.id);
	if (!verdict.ok) return interaction.reply(ephemeral(verdict.reason));
	if (ctx.titleGames.activeFor(guildId, item.id)) return interaction.reply(ephemeral('A game for that title is being played right now. Try again when it ends.'));
	const holder = await interaction.client.users.fetch(verdict.holderId).catch(() => null);
	if (!holder) return interaction.reply(ephemeral('I can\'t find the current holder.'));

	if ([user.id, holder.id].some((id) => busy.has(`${guildId}:${id}`))) return interaction.reply(ephemeral('One of you is already in a game.'));
	if (economy.balance(guildId, user.id) < bet) return interaction.reply(ephemeral(`You only have ${money(economy.balance(guildId, user.id))}.`));
	if (economy.balance(guildId, holder.id) < bet) return interaction.reply(ephemeral(`${holder} can't cover ${money(bet)}. Try a smaller bet.`));

	const id = challenges.open(guildId, item.id, user.id, holder.id, game, bet);
	challenges.record(guildId, item.id, user.id, holder.id, game);
	try {
		const embed = inviteEmbed(ctx, challenges.get(id), user, holder);
		const reply = await interaction.reply({
			content: `${holder}`, embeds: [embed], components: [buttons(id)], withResponse: true,
		});
		const { message } = reply.resource;
		challenges.attach(id, message.channelId ?? interaction.channelId, message.id);
	}
	catch (err) {
		challenges.close(id);
		throw err;
	}
	return undefined;
}

async function pending(interaction, { challenges, shop }) {
	const { guildId, user } = interaction;
	const rows = challenges.forUser(guildId, user.id);
	if (rows.length === 0) return interaction.reply(ephemeral('You have no open title challenges.'));
	const lines = await Promise.all(rows.map(async (r) => {
		const item = shop.find(r.item_id);
		const link = r.message_id ? ` [jump to it](https://discord.com/channels/${guildId}/${r.channel_id}/${r.message_id})` : '';
		const other = await fetchUser(interaction.client, r.holder_id === user.id ? r.challenger_id : r.holder_id);
		const what = r.holder_id === user.id
			? `${other} challenges you for ${label(item)}: answer ${stamp(r.expires_at, 'R')} or forfeit.`
			: `You challenged ${other} for ${label(item)}: they have until ${stamp(r.expires_at)}.`;
		return `${what} ${r.game === 'poker' ? 'Poker' : 'Fate duel'}, ${money(r.bet)} each.${link}`;
	}));
	return interaction.reply({ ...ephemeral(lines.join('\n')), allowedMentions: { parse: [] } });
}

module.exports = {
	data: new SlashCommandBuilder()
		.setName('challenge')
		.setDescription('Challenge titles: take one from its holder by beating them')
		.addSubcommand((s) => s.setName('start').setDescription('Challenge the holder of a title: win the game and the title is yours')
			.addStringOption((o) => o.setName('title').setDescription('Which title').setRequired(true).addChoices(...titles.map((t) => ({ name: t.name, value: t.id }))))
			.addStringOption((o) => o.setName('game').setDescription('What to play').setRequired(true).addChoices({ name: 'Fate duel (highest card)', value: 'duel' }, { name: 'Poker (five-card draw)', value: 'poker' }))
			.addIntegerOption((o) => o.setName('bet').setDescription('Soulstones each of you stakes').setRequired(true).setMinValue(MIN_BET).setMaxValue(MAX_BET)))
		.addSubcommand((s) => s.setName('pending').setDescription('Your open title challenges, with a link to each')),

	async execute(interaction, ctx) {
		return interaction.options.getSubcommand() === 'pending' ? pending(interaction, ctx) : start(interaction, ctx);
	},
};
