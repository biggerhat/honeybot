const inventory = require('./inventory');
const { START_BALANCE, DAILY_BASE, DAILY_STREAK_STEP, DAILY_STREAK_CAP, JACKPOT_SEED } = require('./constants');

class InsufficientFunds extends Error {
	constructor(balance, needed) {
		super(`Needs ${needed} but only has ${balance}`);
		this.name = 'InsufficientFunds';
		this.balance = balance;
		this.needed = needed;
	}
}

class GiftLimit extends Error {
	constructor(remaining) {
		super(`Gift limit reached; ${remaining} left today`);
		this.name = 'GiftLimit';
		this.remaining = remaining;
	}
}

const utcDay = (date) => date.toISOString().slice(0, 10);

function dailyAmount(streak) {
	return DAILY_BASE + (Math.min(streak, DAILY_STREAK_CAP) - 1) * DAILY_STREAK_STEP;
}

/**
 * Soulstone wallets. Every balance change goes through `adjust`, which is atomic
 * (better-sqlite3 is synchronous) and writes the ledger, so balances can always be audited.
 */
function createEconomy(db, now = () => new Date()) {
	const insertWallet = db.prepare('INSERT OR IGNORE INTO wallets (guild_id, user_id, balance, created_at) VALUES (?, ?, ?, ?)');
	const selectWallet = db.prepare('SELECT * FROM wallets WHERE guild_id = ? AND user_id = ?');
	const updateBalance = db.prepare('UPDATE wallets SET balance = ? WHERE guild_id = ? AND user_id = ?');
	const insertLedger = db.prepare('INSERT INTO ledger (guild_id, user_id, delta, balance_after, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)');
	const topBalances = db.prepare('SELECT user_id, balance FROM wallets WHERE guild_id = ? ORDER BY balance DESC, created_at ASC LIMIT ?');
	const rankOf = db.prepare('SELECT COUNT(*) + 1 AS rank FROM wallets WHERE guild_id = ? AND balance > ?');

	function wallet(guildId, userId) {
		const at = now().toISOString();
		const created = insertWallet.run(guildId, userId, START_BALANCE, at).changes === 1;
		if (created) insertLedger.run(guildId, userId, START_BALANCE, START_BALANCE, 'welcome', at);
		return selectWallet.get(guildId, userId);
	}

	const adjust = db.transaction((guildId, userId, delta, reason) => {
		const current = wallet(guildId, userId);
		const next = current.balance + delta;
		if (next < 0) throw new InsufficientFunds(current.balance, -delta);
		updateBalance.run(next, guildId, userId);
		insertLedger.run(guildId, userId, delta, next, reason, now().toISOString());
		return next;
	});

	/** One claim per UTC day; claiming on consecutive days builds a streak. */
	const claimDaily = db.transaction((guildId, userId) => {
		const current = wallet(guildId, userId);
		const date = now();
		const today = utcDay(date);
		if (current.last_daily === today) {
			const tomorrow = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1));
			return { claimed: false, streak: current.daily_streak, nextAt: tomorrow };
		}
		const yesterday = utcDay(new Date(date.getTime() - 86_400_000));
		const twoDaysAgo = utcDay(new Date(date.getTime() - 2 * 86_400_000));
		let streak = 1;
		let shielded = false;
		if (current.last_daily === yesterday) {
			streak = current.daily_streak + 1;
		}
		else if (current.last_daily === twoDaysAgo && inventory.consume(db, guildId, userId, 'shield')) {
			streak = current.daily_streak + 1;
			shielded = true;
		}
		const amount = dailyAmount(streak);
		const balance = adjust(guildId, userId, amount, 'daily');
		db.prepare('UPDATE wallets SET last_daily = ?, daily_streak = ? WHERE guild_id = ? AND user_id = ?').run(today, streak, guildId, userId);
		return { claimed: true, amount, streak, balance, shielded };
	});

	const sentToday = db.prepare('SELECT COALESCE(-SUM(delta), 0) AS total FROM ledger WHERE guild_id = ? AND user_id = ? AND reason LIKE \'gift:out:%\' AND created_at >= ?');

	/** Gives Soulstones to another player, up to `cap` per sender per UTC day. */
	const transfer = db.transaction((guildId, fromId, toId, amount, cap) => {
		if (fromId === toId || !Number.isInteger(amount) || amount < 1) throw new RangeError('Invalid gift');
		const since = `${utcDay(now())}T00:00:00.000Z`;
		const sent = sentToday.get(guildId, fromId, since).total;
		if (sent + amount > cap) throw new GiftLimit(Math.max(0, cap - sent));
		adjust(guildId, fromId, -amount, `gift:out:${toId}`);
		adjust(guildId, toId, amount, `gift:in:${fromId}`);
	});

	const selectPot = db.prepare('SELECT jackpot FROM house WHERE guild_id = ?');
	const insertPot = db.prepare('INSERT OR IGNORE INTO house (guild_id, jackpot) VALUES (?, ?)');
	const setPot = db.prepare('UPDATE house SET jackpot = ? WHERE guild_id = ?');

	function jackpot(guildId) {
		insertPot.run(guildId, JACKPOT_SEED);
		return selectPot.get(guildId).jackpot;
	}

	/** Adds to the server jackpot (used by game fees; the money has already left a wallet). */
	function feedJackpot(guildId, amount) {
		if (amount <= 0) return jackpot(guildId);
		const next = jackpot(guildId) + amount;
		setPot.run(next, guildId);
		return next;
	}

	/** Pays the whole pot to a player and reseeds it. Returns the amount won. */
	const winJackpot = db.transaction((guildId, userId) => {
		const amount = jackpot(guildId);
		adjust(guildId, userId, amount, 'jackpot');
		setPot.run(JACKPOT_SEED, guildId);
		return amount;
	});

	return {
		jackpot,
		feedJackpot,
		winJackpot,
		wallet,
		balance: (guildId, userId) => wallet(guildId, userId).balance,
		adjust,
		claimDaily,
		transfer,
		leaderboard: (guildId, limit = 10) => topBalances.all(guildId, limit),
		rank: (guildId, userId) => rankOf.get(guildId, wallet(guildId, userId).balance).rank,
	};
}

module.exports = { createEconomy, InsufficientFunds, GiftLimit, dailyAmount };
