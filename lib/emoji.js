// Custom emoji owned by the bot application (uploaded with `npm run emoji:upload`, loaded at startup).
// Anything not uploaded falls back to a plain unicode emoji, so the bot works with none, some or all of them.
const FALLBACK = { rams: '🐏', crows: '🐦', masks: '🎭', tomes: '📖', soulstone: '💎' };
const PREFIX = 'hb_';

let custom = {};

/** Replaces the loaded set. Takes any iterable of `{ id, name, animated }`; only `hb_*` names are used. */
function load(emojis) {
	custom = {};
	for (const e of emojis) {
		if (e.name?.startsWith(PREFIX)) custom[e.name.slice(PREFIX.length)] = `<${e.animated ? 'a' : ''}:${e.name}:${e.id}>`;
	}
	return Object.keys(custom).length;
}

/** The custom emoji for `key` (rams, crows, masks, tomes, soulstone), else its unicode fallback, else ''. */
const get = (key) => custom[key] ?? FALLBACK[key] ?? '';

module.exports = { load, get, FALLBACK, PREFIX };
