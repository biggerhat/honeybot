require('dotenv').config();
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
const { createProfiles } = require('./lib/profile');
const { startScheduler, handleDailyButton } = require('./lib/scheduler');
const { loadCommands } = require('./lib/commands');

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
const ctx = {
	db,
	economy,
	shop: createShop(db, { economy }),
	profiles: createProfiles(db),
	trivia,
	daily: createDaily(db, { trivia, economy }),
	submissions: createSubmissions(db, { trivia, economy }),
	busy: new Set(),
};
const commands = loadCommands();
const cooldowns = new Map();

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

let schedulerTimer;
client.once(Events.ClientReady, (c) => {
	console.log(`Logged in as ${c.user.tag} (${commands.size} commands)`);
	schedulerTimer = startScheduler(client, ctx);
});

client.on(Events.InteractionCreate, async (interaction) => {
	// Daily trivia answer buttons are persistent (stored in the database), so they are not tied to a command.
	if (interaction.isButton() && interaction.customId.startsWith('daily:')) {
		return handleDailyButton(interaction, ctx).catch((err) => console.error('Daily button failed:', err));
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
		cooldowns.set(interaction.user.id, Date.now());

		await command.execute(interaction, ctx);
	}
	catch (err) {
		console.error(`/${interaction.commandName} failed:`, err);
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
