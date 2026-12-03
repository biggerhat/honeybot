require('dotenv').config({ quiet: true });
const { REST, Routes } = require('discord.js');
const { loadCommands } = require('./lib/commands');

const token = process.env.DISCORD_TOKEN;
const clientId = process.env.DISCORD_CLIENT_ID;
const guildId = process.env.DISCORD_GUILD_ID;

if (!token || !clientId) {
	console.error('DISCORD_TOKEN and DISCORD_CLIENT_ID are required in .env');
	process.exit(1);
}

const body = [...loadCommands().values()].map((c) => c.data.toJSON());
const rest = new REST().setToken(token);
const route = guildId ? Routes.applicationGuildCommands(clientId, guildId) : Routes.applicationCommands(clientId);

(async () => {
	try {
		console.log(`Registering ${body.length} slash commands ${guildId ? `to guild ${guildId}` : 'globally'}...`);
		await rest.put(route, { body });
		console.log('Slash commands registered.');
	}
	catch (err) {
		console.error('Failed to register slash commands:', err);
		process.exitCode = 1;
	}
})();
