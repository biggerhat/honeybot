// Uploads assets/emoji/*.png (from `npm run emoji:build`) as application emoji for the bot. Existing names are skipped.
// Application emoji belong to the bot, so every server it is in can show them. Restart the bot to pick up new ones.
require('dotenv').config({ quiet: true });
const fs = require('node:fs');
const path = require('node:path');
const { REST, Routes } = require('discord.js');
const { PREFIX } = require('../lib/emoji');

const { DISCORD_TOKEN: token, DISCORD_CLIENT_ID: appId } = process.env;
const dir = path.join(__dirname, '..', 'assets', 'emoji');

(async () => {
	if (!token || !appId) throw new Error('DISCORD_TOKEN and DISCORD_CLIENT_ID are required in .env');
	const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.startsWith(PREFIX) && f.endsWith('.png')) : [];
	if (files.length === 0) throw new Error('No emoji found in assets/emoji. Run `npm run emoji:build` first.');

	const rest = new REST().setToken(token);
	const existing = new Set(((await rest.get(Routes.applicationEmojis(appId))).items ?? []).map((e) => e.name));

	for (const file of files) {
		const name = path.basename(file, '.png');
		if (existing.has(name)) {
			console.log(`${name}: already uploaded, skipped`);
			continue;
		}
		const image = `data:image/png;base64,${fs.readFileSync(path.join(dir, file)).toString('base64')}`;
		const created = await rest.post(Routes.applicationEmojis(appId), { body: { name, image } });
		console.log(`${name}: uploaded (${created.id})`);
	}
})().catch((err) => {
	console.error(err.message);
	process.exit(1);
});
