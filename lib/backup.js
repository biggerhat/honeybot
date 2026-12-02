const fs = require('node:fs');
const path = require('node:path');

const KEEP = 14;
const PATTERN = /^honeybot-\d{4}-\d{2}-\d{2}\.sqlite$/;

/** Writes a consistent copy of the live database (safe while the bot is running) and prunes old copies. */
async function backup(db, dir, { now = new Date(), keep = KEEP } = {}) {
	fs.mkdirSync(dir, { recursive: true });
	const file = path.join(dir, `honeybot-${now.toISOString().slice(0, 10)}.sqlite`);
	await db.backup(file);

	const old = fs.readdirSync(dir).filter((name) => PATTERN.test(name)).sort().slice(0, -keep);
	for (const name of old) fs.rmSync(path.join(dir, name));
	return { file, pruned: old.length };
}

module.exports = { backup, KEEP };
