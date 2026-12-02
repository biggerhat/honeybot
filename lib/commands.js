const fs = require('node:fs');
const path = require('node:path');

/** Loads every file in commands/; each exports `{ data, execute, autocomplete? }`. */
function loadCommands(dir = path.join(__dirname, '..', 'commands')) {
	const commands = new Map();
	for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.js'))) {
		const command = require(path.join(dir, file));
		commands.set(command.data.name, command);
	}
	return commands;
}

module.exports = { loadCommands };
