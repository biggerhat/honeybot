const { SHOP_JACKPOT_SHARE, SHOP_MAX_STOCK } = require('./constants');
const inventory = require('./inventory');

const KINDS = {
	title: { label: 'Titles', equippable: true },
	color: { label: 'Embed colors', equippable: true },
	reels: { label: 'Slot reels', equippable: true },
	cardback: { label: 'Card backs', equippable: true },
	unlock: { label: 'Unlocks', equippable: false },
	consumable: { label: 'Consumables', equippable: false },
};

const CATALOG = [
	{ id: 'collector', kind: 'title', emoji: '💎', name: 'Soulstone Collector', price: 500 },
	{ id: 'regular', kind: 'title', emoji: '🍯', name: 'Honeypot Regular', price: 1_000 },
	{ id: 'gambler', kind: 'title', emoji: '🎲', name: 'Fate\'s Gambler', price: 2_500 },
	{ id: 'high-roller', kind: 'title', emoji: '🎩', name: 'High Roller', price: 5_000 },
	{ id: 'fatemaster', kind: 'title', emoji: '🃏', name: 'Fatemaster', price: 10_000 },
	{ id: 'red-joker', kind: 'title', emoji: '♦️', name: 'The Red Joker', price: 25_000 },
	{
		id: 'champion', kind: 'title', challenge: true, emoji: '👑', name: 'Reigning Champion', price: 20_000, about: 'Only one holder per server: win it from them with `/challenge`',
	},
	{ id: 'bartender', kind: 'title', emoji: '🍸', name: 'Regular Human Bartender', price: 50_000 },
	{ id: 'witch-hat', kind: 'title', emoji: '🧙', name: 'Owns a Witch Skin Hat (Probably Cursed)', price: 100_000 },

	{ id: 'color-crimson', kind: 'color', emoji: '🟥', name: 'Crimson', price: 750, color: 0xc0392b },
	{ id: 'color-ocean', kind: 'color', emoji: '🟦', name: 'Ocean', price: 750, color: 0x2980b9 },
	{ id: 'color-emerald', kind: 'color', emoji: '🟩', name: 'Emerald', price: 750, color: 0x27ae60 },
	{ id: 'color-violet', kind: 'color', emoji: '🟪', name: 'Violet', price: 750, color: 0x8e44ad },
	{ id: 'color-gold', kind: 'color', emoji: '🟨', name: 'Soulstone Gold', price: 2_500, color: 0xf1b82d },
	{ id: 'color-brilliance', kind: 'color', emoji: '💠', name: 'Brilliance', price: 5_000, color: 0x5ef2d6 },
	{ id: 'color-black-joker', kind: 'color', emoji: '⬛', name: 'Black Joker', price: 7_500, color: 0x15151a },
	{ id: 'color-red-joker', kind: 'color', emoji: '♦️', name: 'Red Joker', price: 7_500, color: 0xe0102b },

	{ id: 'reels-neverborn', kind: 'reels', emoji: '👹', name: 'Neverborn reels', price: 1_500, symbols: { rams: '👹', crows: '🕷️', masks: '🦇', tomes: '🌙' } },
	{ id: 'reels-classic', kind: 'reels', emoji: '🍒', name: 'Classic fruit reels', price: 1_500, symbols: { rams: '🍒', crows: '🍋', masks: '🍇', tomes: '🔔' } },
	{ id: 'reels-gilded', kind: 'reels', emoji: '🏆', name: 'Gilded reels', price: 2_500, symbols: { rams: '🥇', crows: '🥈', masks: '🥉', tomes: '🏆' } },

	{ id: 'back-rose', kind: 'cardback', emoji: '🌹', name: 'Rose card back', price: 800, glyph: '🌹' },
	{ id: 'back-raven', kind: 'cardback', emoji: '🪶', name: 'Raven card back', price: 800, glyph: '🪶' },
	{ id: 'back-skull', kind: 'cardback', emoji: '💀', name: 'Skull card back', price: 800, glyph: '💀' },

	{ id: 'winline', kind: 'unlock', emoji: '📣', name: 'Victory line', price: 1_500, about: 'Set a line the casino shouts when you win big (`/profile winline`)' },

	{ id: 'shield', kind: 'consumable', emoji: '🛡️', name: 'Streak shield', price: 150, about: 'Saves your `/daily` or daily-trivia streak if you miss one day. Used automatically' },
	{ id: 'fifty', kind: 'consumable', emoji: '✂️', name: 'Trivia 50/50', price: 60, about: 'Hides two wrong answers on today\'s daily question (`/trivia fifty`); the answer pays half points' },
	{
		id: 'ticket', kind: 'consumable', retired: true, emoji: '🎟️', name: 'Jackpot ticket', price: 30, about: 'One free 10-Soulstone spin that can hit the jackpot (`/slots ticket:true`)',
	},
];

class ShopError extends Error {
	constructor(code, message) {
		super(message);
		this.name = 'ShopError';
		this.code = code;
	}
}

const label = (item) => `${item.emoji} ${item.name}`;
const isConsumable = (item) => item.kind === 'consumable';

/** Cosmetics, unlocks and consumables bought with Soulstones. Half of all spending feeds the jackpot. */
function createShop(db, { economy, now = () => new Date() }) {
	const find = (id) => CATALOG.find((t) => t.id === id) ?? null;
	const insert = db.prepare('INSERT INTO purchases (guild_id, user_id, item_id, price, bought_at) VALUES (?, ?, ?, ?, ?)');
	const owned = db.prepare('SELECT item_id FROM purchases WHERE guild_id = ? AND user_id = ?');
	const hasItem = db.prepare('SELECT 1 FROM purchases WHERE guild_id = ? AND user_id = ? AND item_id = ?');
	const setEquipped = db.prepare('UPDATE purchases SET equipped = 1 WHERE guild_id = ? AND user_id = ? AND item_id = ?');
	const holderRow = db.prepare('SELECT user_id, bought_at FROM purchases WHERE guild_id = ? AND item_id = ?');
	const dropItem = db.prepare('DELETE FROM purchases WHERE guild_id = ? AND item_id = ?');
	const equippedRows = db.prepare('SELECT user_id, item_id FROM purchases WHERE guild_id = ? AND equipped = 1');

	function unequip(guildId, userId, kind) {
		const ids = CATALOG.filter((i) => i.kind === kind).map((i) => i.id);
		const marks = ids.map(() => '?').join(',');
		db.prepare(`UPDATE purchases SET equipped = 0 WHERE guild_id = ? AND user_id = ? AND item_id IN (${marks})`).run(guildId, userId, ...ids);
	}

	/** `quantity` above 1 is for consumables only; the whole order is charged in one step or not at all. */
	const buy = db.transaction((guildId, userId, itemId, quantity = 1) => {
		const item = find(itemId);
		if (!item) throw new ShopError('unknown', 'That item does not exist.');
		if (item.retired) throw new ShopError('retired', 'That item is no longer sold.');
		if (!Number.isInteger(quantity) || quantity < 1) throw new ShopError('quantity', 'Pick a whole number of 1 or more.');
		if (isConsumable(item)) {
			const have = inventory.qty(db, guildId, userId, item.id);
			if (have + quantity > SHOP_MAX_STOCK) {
				throw new ShopError('full', have >= SHOP_MAX_STOCK
					? `You can hold at most ${SHOP_MAX_STOCK} of those.`
					: `You can hold at most ${SHOP_MAX_STOCK} of those and already have ${have}, so you can buy ${SHOP_MAX_STOCK - have} more.`);
			}
		}
		else if (quantity > 1) {
			throw new ShopError('single', 'You can only buy one of those.');
		}
		else if (hasItem.get(guildId, userId, itemId)) {
			throw new ShopError('owned', 'You already own that.');
		}
		else if (item.challenge && holderRow.get(guildId, itemId)) {
			throw new ShopError('held', 'Someone already holds that title. Win it from them with `/challenge`.');
		}
		const total = item.price * quantity;
		economy.adjust(guildId, userId, -total, `shop:${item.id}`);
		economy.feedJackpot(guildId, Math.floor(total * SHOP_JACKPOT_SHARE));
		if (isConsumable(item)) inventory.add(db, guildId, userId, item.id, quantity);
		else insert.run(guildId, userId, item.id, item.price, now().toISOString());
		return item;
	});

	const equip = db.transaction((guildId, userId, itemId) => {
		const item = find(itemId);
		if (!item || !KINDS[item.kind].equippable || !hasItem.get(guildId, userId, itemId)) throw new ShopError('not-owned', 'You don\'t own that.');
		unequip(guildId, userId, item.kind);
		setEquipped.run(guildId, userId, itemId);
		return item;
	});

	/** Moves a challenge title from its holder to `toUserId` and wears it. Returns false if nobody holds it or they already do. */
	const transferTitle = db.transaction((guildId, itemId, toUserId) => {
		const item = find(itemId);
		if (!item?.challenge) throw new ShopError('unknown', 'That is not a challenge title.');
		const row = holderRow.get(guildId, itemId);
		if (!row || row.user_id === toUserId) return false;
		dropItem.run(guildId, itemId);
		insert.run(guildId, toUserId, itemId, 0, now().toISOString());
		unequip(guildId, toUserId, 'title');
		setEquipped.run(guildId, toUserId, itemId);
		return true;
	});

	function equippedItems(guildId) {
		return equippedRows.all(guildId).map((r) => ({ userId: r.user_id, item: find(r.item_id) }));
	}

	return {
		catalog: CATALOG.filter((i) => !i.retired),
		find,
		buy,
		equip,
		unequip,
		transferTitle,
		/** Who holds a challenge title in this server: { userId, since } or null. */
		holder(guildId, itemId) {
			const row = holderRow.get(guildId, itemId);
			return row ? { userId: row.user_id, since: new Date(row.bought_at) } : null;
		},
		owned: (guildId, userId) => owned.all(guildId, userId).map((r) => r.item_id),
		stock: (guildId, userId) => inventory.all(db, guildId, userId),
		/** What a player is currently wearing, by kind: { title, color, reels, cardback }. */
		worn(guildId, userId) {
			const out = {};
			for (const { userId: id, item } of equippedItems(guildId)) {
				if (id === userId && item) out[item.kind] = item;
			}
			return out;
		},
		titles: (guildId) => new Map(equippedItems(guildId).filter((e) => e.item?.kind === 'title').map((e) => [e.userId, e.item])),
		titleOf: (guildId, userId) => equippedItems(guildId).find((e) => e.userId === userId && e.item?.kind === 'title')?.item ?? null,
	};
}

module.exports = { createShop, ShopError, CATALOG, KINDS, label, isConsumable };
