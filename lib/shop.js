const { SHOP_JACKPOT_SHARE } = require('./constants');

const TITLES = [
	{ id: 'collector', emoji: '💎', name: 'Soulstone Collector', price: 500 },
	{ id: 'regular', emoji: '🍯', name: 'Honeypot Regular', price: 1_000 },
	{ id: 'gambler', emoji: '🎲', name: 'Fate\'s Gambler', price: 2_500 },
	{ id: 'high-roller', emoji: '🎩', name: 'High Roller', price: 5_000 },
	{ id: 'fatemaster', emoji: '🃏', name: 'Fatemaster', price: 10_000 },
	{ id: 'red-joker', emoji: '♦️', name: 'The Red Joker', price: 25_000 },
];

class ShopError extends Error {
	constructor(code, message) {
		super(message);
		this.name = 'ShopError';
		this.code = code;
	}
}

const label = (item) => `${item.emoji} ${item.name}`;

/** Cosmetic titles bought with Soulstones. Spending is real (it leaves the wallet) and half of it feeds the jackpot. */
function createShop(db, { economy, now = () => new Date() }) {
	const find = (id) => TITLES.find((t) => t.id === id) ?? null;
	const insert = db.prepare('INSERT INTO purchases (guild_id, user_id, item_id, price, bought_at) VALUES (?, ?, ?, ?, ?)');
	const owned = db.prepare('SELECT item_id FROM purchases WHERE guild_id = ? AND user_id = ?');
	const hasItem = db.prepare('SELECT 1 FROM purchases WHERE guild_id = ? AND user_id = ? AND item_id = ?');
	const clearEquipped = db.prepare('UPDATE purchases SET equipped = 0 WHERE guild_id = ? AND user_id = ?');
	const setEquipped = db.prepare('UPDATE purchases SET equipped = 1 WHERE guild_id = ? AND user_id = ? AND item_id = ?');
	const equippedFor = db.prepare('SELECT user_id, item_id FROM purchases WHERE guild_id = ? AND equipped = 1');

	const buy = db.transaction((guildId, userId, itemId) => {
		const item = find(itemId);
		if (!item) throw new ShopError('unknown', 'That item does not exist.');
		if (hasItem.get(guildId, userId, itemId)) throw new ShopError('owned', 'You already own that.');
		economy.adjust(guildId, userId, -item.price, `shop:${item.id}`);
		economy.feedJackpot(guildId, Math.floor(item.price * SHOP_JACKPOT_SHARE));
		insert.run(guildId, userId, item.id, item.price, now().toISOString());
		return item;
	});

	const equip = db.transaction((guildId, userId, itemId) => {
		clearEquipped.run(guildId, userId);
		if (itemId === null) return null;
		const item = find(itemId);
		if (!item || !hasItem.get(guildId, userId, itemId)) throw new ShopError('not-owned', 'You don\'t own that title.');
		setEquipped.run(guildId, userId, itemId);
		return item;
	});

	/** Map of userId -> equipped title for everyone in the guild who has one. */
	function titles(guildId) {
		return new Map(equippedFor.all(guildId).map((r) => [r.user_id, find(r.item_id)]));
	}

	return {
		catalog: TITLES,
		find,
		buy,
		equip,
		titles,
		titleOf: (guildId, userId) => titles(guildId).get(userId) ?? null,
		owned: (guildId, userId) => owned.all(guildId, userId).map((r) => r.item_id),
	};
}

module.exports = { createShop, ShopError, TITLES, label };
