/** Stackable consumables (shields, hints, tickets). All functions take the db so any module can use them. */
function qty(db, guildId, userId, itemId) {
	return db.prepare('SELECT qty FROM inventory WHERE guild_id = ? AND user_id = ? AND item_id = ?').get(guildId, userId, itemId)?.qty ?? 0;
}

function add(db, guildId, userId, itemId, amount = 1) {
	db.prepare(`
		INSERT INTO inventory (guild_id, user_id, item_id, qty) VALUES (?, ?, ?, ?)
		ON CONFLICT (guild_id, user_id, item_id) DO UPDATE SET qty = qty + excluded.qty
	`).run(guildId, userId, itemId, amount);
}

/** Uses up one. Returns false (and changes nothing) when the player has none. */
function consume(db, guildId, userId, itemId) {
	return db.prepare('UPDATE inventory SET qty = qty - 1 WHERE guild_id = ? AND user_id = ? AND item_id = ? AND qty > 0').run(guildId, userId, itemId).changes === 1;
}

function all(db, guildId, userId) {
	const rows = db.prepare('SELECT item_id, qty FROM inventory WHERE guild_id = ? AND user_id = ? AND qty > 0').all(guildId, userId);
	return Object.fromEntries(rows.map((r) => [r.item_id, r.qty]));
}

module.exports = { qty, add, consume, all };
