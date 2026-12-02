const test = require('node:test');
const assert = require('node:assert/strict');
const { open } = require('../lib/db');
const { createEconomy, InsufficientFunds, dailyAmount } = require('../lib/economy');
const { START_BALANCE, DAILY_BASE, DAILY_STREAK_STEP, DAILY_STREAK_CAP } = require('../lib/constants');

function setup(start = '2026-12-01T12:00:00Z') {
	let current = new Date(start);
	const db = open(':memory:');
	const economy = createEconomy(db, () => current);
	return { db, economy, setNow: (iso) => (current = new Date(iso)) };
}

test('new wallets start with the welcome balance, per server', () => {
	const { economy } = setup();
	assert.equal(economy.balance('g1', 'u1'), START_BALANCE);
	economy.adjust('g1', 'u1', 25, 'test');
	assert.equal(economy.balance('g1', 'u1'), START_BALANCE + 25);
	assert.equal(economy.balance('g2', 'u1'), START_BALANCE);
});

test('balances cannot go negative and a failed spend changes nothing', () => {
	const { economy } = setup();
	assert.throws(() => economy.adjust('g', 'u', -(START_BALANCE + 1), 'bet'), InsufficientFunds);
	assert.equal(economy.balance('g', 'u'), START_BALANCE);
});

test('every change is written to the ledger', () => {
	const { db, economy } = setup();
	economy.adjust('g', 'u', -30, 'flip:bet');
	economy.adjust('g', 'u', 60, 'flip:win');
	const rows = db.prepare('SELECT delta, balance_after, reason FROM ledger ORDER BY id').all();
	assert.deepEqual(rows.map((r) => r.reason), ['welcome', 'flip:bet', 'flip:win']);
	assert.equal(rows.reduce((sum, r) => sum + r.delta, 0), rows.at(-1).balance_after);
});

test('daily: once per UTC day, streak grows on consecutive days and resets after a gap', () => {
	const { economy, setNow } = setup();
	const first = economy.claimDaily('g', 'u');
	assert.deepEqual([first.claimed, first.streak, first.amount], [true, 1, DAILY_BASE]);

	const again = economy.claimDaily('g', 'u');
	assert.equal(again.claimed, false);
	assert.equal(again.nextAt.toISOString(), '2026-12-02T00:00:00.000Z');

	setNow('2026-12-02T08:00:00Z');
	const second = economy.claimDaily('g', 'u');
	assert.deepEqual([second.streak, second.amount], [2, DAILY_BASE + DAILY_STREAK_STEP]);

	setNow('2026-12-05T08:00:00Z');
	assert.equal(economy.claimDaily('g', 'u').streak, 1);
});

test('the daily streak bonus is capped', () => {
	assert.equal(dailyAmount(1), DAILY_BASE);
	assert.equal(dailyAmount(DAILY_STREAK_CAP), dailyAmount(DAILY_STREAK_CAP + 10));
});

test('leaderboard and rank', () => {
	const { economy } = setup();
	economy.adjust('g', 'rich', 500, 't');
	economy.adjust('g', 'mid', 50, 't');
	economy.balance('g', 'poor');
	assert.deepEqual(economy.leaderboard('g', 2).map((r) => r.user_id), ['rich', 'mid']);
	assert.equal(economy.rank('g', 'rich'), 1);
	assert.equal(economy.rank('g', 'poor'), 3);
});
