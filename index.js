require('dotenv').config({ quiet: true });
const fs = require('node:fs');
const path = require('node:path');
const { Client, Events, GatewayIntentBits, MessageFlags } = require('discord.js');
const { COOLDOWN_MS } = require('./lib/constants');
const { open } = require('./lib/db');
const { createEconomy } = require('./lib/economy');
const { createTrivia } = require('./lib/trivia');
const { createDaily } = require('./lib/daily');
const { createSubmissions } = require('./lib/submissions');
const { createShop } = require('./lib/shop');
const { createChallenges } = require('./lib/challenges');
const { createTitleGames } = require('./lib/titlegames');
const { createProfiles } = require('./lib/profile');
const { createStakes } = require('./lib/stakes');
const { createSettings } = require('./lib/settings');
const { createSeasons } = require('./lib/seasons');
const { createStats } = require('./lib/stats');
const { createAlerts } = require('./lib/alerts');
const emoji = require('./lib/emoji');
const { startScheduler, handleDailyButton } = require('./lib/scheduler');
const { loadCommands } = require('./lib/commands');
const { handleButton: handleTitleButton } = require('./lib/titlechallenges');
const { handleButton: handlePokerButton } = require('./lib/titlepoker');

const token = process.env.DISCORD_TOKEN;
if (!token) {
	console.error('DISCORD_TOKEN is required. Set it in .env or as an environment variable.');
	process.exit(1);
}

const db = open();
const trivia = createTrivia(db);
const seeded = trivia.seed(JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'questions.json'), 'utf8')));
if (seeded > 0) console.log(`Added ${seeded} trivia question(s).`);

// `busy` holds "guild:user" keys for anyone mid-game, so stakes can't be double-spent.
const economy = createEconomy(db);
const shop = createShop(db, { economy });
const ctx = {
	db,
	economy,
	shop,
	challenges: createChallenges(db, { shop }),
	titleGames: createTitleGames(db),
	profiles: createProfiles(db),
	stakes: createStakes(db, economy),
	settings: createSettings(db),
	seasons: createSeasons(db, economy),
	stats: createStats(db),
	alerts: null,
	trivia,
	daily: createDaily(db, { trivia, economy }),
	submissions: createSubmissions(db, { trivia, economy }),
	busy: new Set(),
	// When set, community trivia is reviewed (and questions disabled) only in this server; approved questions still go to every server.
	reviewGuildId: process.env.TRIVIA_REVIEW_GUILD_ID || null,
};
// Anything still escrowed means the bot died mid-game: give those stakes back before anyone plays.
const refunded = ctx.stakes.recover(ctx.titleGames.stakeIds());
if (refunded.length > 0) console.log(`Refunded ${refunded.length} unfinished game stake(s).`);
const commands = loadCommands();
const GAME_COMMANDS = new Set(['flip', 'duel', 'slots', 'blackjack', 'highlow', 'poker', 'challenge']);
const cooldowns = new Map();

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

ctx.alerts = createAlerts(client, process.env.ALERT_CHANNEL_ID);
process.on('unhandledRejection', (err) => {
	console.error('Unhandled rejection:', err);
	ctx.alerts.error('unhandled rejection', err);
});

let schedulerTimer;
client.once(Events.ClientReady, async (c) => {
	console.log(`Logged in as ${c.user.tag} (${commands.size} commands)`);
	try {
		const loaded = emoji.load((await c.application.emojis.fetch()).values());
		console.log(`Loaded ${loaded} custom emoji`);
	}
	catch (err) {
		console.error('Could not load custom emoji (using defaults):', err.message);
	}
	if (refunded.length > 0) ctx.alerts.notice('startup', `Refunded ${refunded.length} unfinished game stake(s) after a restart.`);
	schedulerTimer = startScheduler(client, ctx);
});

client.on(Events.InteractionCreate, async (interaction) => {
	// Daily trivia answer buttons are persistent (stored in the database), so they are not tied to a command.
	if (interaction.isButton() && interaction.customId.startsWith('daily:')) {
		return handleDailyButton(interaction, ctx).catch((err) => {
			console.error('Daily button failed:', err);
			ctx.alerts.error('daily button', err);
		});
	}

	// Title challenge answers are persistent too (the pending challenge is a database row).
	if (interaction.isButton() && interaction.customId.startsWith('title:')) {
		return handleTitleButton(interaction, ctx).catch((err) => {
			console.error('Title button failed:', err);
			ctx.alerts.error('title button', err);
		});
	}

	if (interaction.isButton() && interaction.customId.startsWith('tpk:')) {
		return handlePokerButton(interaction, ctx).catch((err) => {
			console.error('Title poker button failed:', err);
			ctx.alerts.error('title poker button', err);
		});
	}

	const command = commands.get(interaction.commandName);
	if (!command) return;

	try {
		if (interaction.isAutocomplete()) return await command.autocomplete?.(interaction, ctx);
		if (!interaction.isChatInputCommand()) return;

		if (!interaction.inGuild()) {
			return await interaction.reply({ content: 'The casino only runs inside servers.', flags: MessageFlags.Ephemeral });
		}
		const last = cooldowns.get(interaction.user.id) ?? 0;
		if (Date.now() - last < COOLDOWN_MS) {
			return await interaction.reply({ content: 'Slow down a moment.', flags: MessageFlags.Ephemeral });
		}
		const only = ctx.settings.casinoChannel(interaction.guildId);
		if (only && GAME_COMMANDS.has(command.data.name) && interaction.channelId !== only && interaction.channel?.parentId !== only) {
			return await interaction.reply({ content: `Games are played in <#${only}>.`, flags: MessageFlags.Ephemeral });
		}
		cooldowns.set(interaction.user.id, Date.now());

		await command.execute(interaction, ctx);
	}
	catch (err) {
		console.error(`/${interaction.commandName} failed:`, err);
		ctx.alerts.error(`/${interaction.commandName}`, err);
		if (interaction.isAutocomplete()) return;
		const payload = { content: 'Something went wrong. Your Soulstones are safe.', flags: MessageFlags.Ephemeral };
		await (interaction.replied || interaction.deferred ? interaction.followUp(payload) : interaction.reply(payload)).catch(() => null);
	}
});

function shutdown() {
	clearInterval(schedulerTimer);
	client.destroy();
	db.close();
	process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

client.login(token);
