const { SlashCommandBuilder, MessageFlags, PermissionFlagsBits, ChannelType } = require('discord.js');

const { money } = require('../lib/ui');

const ephemeral = (content) => ({ content, flags: MessageFlags.Ephemeral });

module.exports = {
	data: new SlashCommandBuilder()
		.setName('casinoadmin')
		.setDescription('Casino moderation (Manage Server)')
		.setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
		.addSubcommand((s) => s.setName('channel').setDescription('Only allow games (slots, blackjack, flip, duel, highlow, poker) in one channel')
			.addChannelOption((o) => o.setName('channel').setDescription('The casino channel').addChannelTypes(ChannelType.GuildText).setRequired(true)))
		.addSubcommand((s) => s.setName('anywhere').setDescription('Allow games in every channel again'))
		.addSubcommand((s) => s.setName('game').setDescription('Show whether someone is stuck mid-game and what is escrowed')
			.addUserOption((o) => o.setName('user').setDescription('The player').setRequired(true)))
		.addSubcommand((s) => s.setName('reset').setDescription('Unstick a player: refund their open stakes and release their game lock')
			.addUserOption((o) => o.setName('user').setDescription('The player').setRequired(true)))
		.addSubcommand((s) => s.setName('clear-profile').setDescription('Remove someone\'s blurb and victory line')
			.addUserOption((o) => o.setName('user').setDescription('Whose text to clear').setRequired(true))),

	async execute(interaction, {
		profiles, settings, stakes, busy, titleGames,
	}) {
		if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
			return interaction.reply(ephemeral('You need the Manage Server permission.'));
		}
		const sub = interaction.options.getSubcommand();
		if (sub === 'channel') {
			const channel = interaction.options.getChannel('channel', true);
			settings.setCasinoChannel(interaction.guildId, channel.id);
			return interaction.reply(ephemeral(`Games are now only played in ${channel}.`));
		}
		if (sub === 'anywhere') {
			settings.setCasinoChannel(interaction.guildId, null);
			return interaction.reply(ephemeral('Games can be played in any channel.'));
		}
		const target = interaction.options.getUser('user', true);
		if (sub === 'game' || sub === 'reset') {
			const lock = `${interaction.guildId}:${target.id}`;
			const saved = new Set(titleGames.stakeIds());
			const open = stakes.open().filter((r) => r.guild_id === interaction.guildId && r.user_id === target.id && !saved.has(r.id));
			const locked = busy.has(lock);
			const describe = open.map((r) => `${money(r.amount)} on ${r.reason} (since ${r.created_at})`).join('; ');
			if (sub === 'game') {
				if (!locked && open.length === 0) return interaction.reply(ephemeral(`${target} is not in a game.`));
				return interaction.reply(ephemeral(`${target} is ${locked ? 'locked in a game' : 'not locked'}; ${open.length === 0 ? 'no stake held' : `held: ${describe}`}. Use \`/casinoadmin reset\` to free them.`));
			}
			if (!locked && open.length === 0) return interaction.reply(ephemeral(`${target} is not in a game.`));
			let refunded = 0;
			for (const row of open) {
				if (stakes.settle(row.id, row.amount, 'refund:admin-reset')) refunded += row.amount;
			}
			busy.delete(lock);
			return interaction.reply(ephemeral(`Reset ${target}: released their game lock${refunded > 0 ? ` and refunded ${money(refunded)}` : ''}.`));
		}
		const cleared = profiles.clear(interaction.guildId, target.id);
		return interaction.reply(ephemeral(cleared ? `Cleared ${target}'s profile text.` : `${target} has no profile text.`));
	},
};
