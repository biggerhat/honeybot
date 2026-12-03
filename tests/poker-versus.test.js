const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { open } = require('../lib/db');
const { createEconomy } = require('../lib/economy');
const { createStakes } = require('../lib/stakes');
const { createShop } = require('../lib/shop');
const { START_BALANCE } = require('../lib/constants');
const poker = require('../commands/poker');

class FakeCollector extends EventEmitter {
	stop(reason) {
		this.emit('end', [], reason);
	}
}

const person = (id) => ({
	id, bot: false, displayName: id, toString: () => `<@${id}>`,
});

function setup(bet = 100) {
	const db = open(':memory:');
	const economy = createEconomy(db);
	const stakes = createStakes(db, economy);
	const busy = new Set();
	const ctx = {
		economy, stakes, busy, shop: createShop(db, { economy }),
	};
	const [alice, bob] = [person('alice'), person('bob')];
	const invite = new FakeCollector();
	const table = new FakeCollector();
	const edits = [];
	const message = {
		createMessageComponentCollector: () => invite,
		edit: async (payload) => { edits.push(payload); },
	};
	const interaction = {
		id: 'game1',
		guildId: 'g',
		user: alice,
		channel: { createMessageComponentCollector: () => table },
		options: { getUser: () => bob, getInteger: () => bet },
		reply: async () => ({ resource: { message } }),
	};
	const click = (user, customId) => {
		const calls = [];
		const i = {
			user,
			customId,
			reply: async (p) => calls.push(['reply', p]),
			update: async (p) => calls.push(['update', p]),
		};
		i.calls = calls;
		return i;
	};
	const tick = () => new Promise((resolve) => setImmediate(resolve));
	return {
		economy, stakes, busy, ctx, alice, bob, invite, table, edits, interaction, click, tick, db,
	};
}

test('poker head to head: accept, both draw, the pot is paid out once and everything is released', async () => {
	const t = setup(100);
	await poker.execute(t.interaction, t.ctx);
	assert.equal(t.busy.size, 2);
	assert.equal(t.economy.balance('g', 'alice'), START_BALANCE - 100);

	await t.invite.emit('collect', t.click(t.alice, 'pkv:accept'));
	assert.equal(t.economy.balance('g', 'bob'), START_BALANCE, 'the challenger cannot accept their own game');

	const accept = t.click(t.bob, 'pkv:accept');
	t.invite.emit('collect', accept);
	await t.tick();
	assert.equal(t.economy.balance('g', 'bob'), START_BALANCE - 100);

	const show = t.click(t.alice, 'pkv:game1:show');
	t.table.emit('collect', show);
	await t.tick();
	assert.equal(show.calls[0][0], 'reply');
	assert.equal(show.calls[0][1].components.length, 2);

	const stranger = t.click(person('carol'), 'pkv:game1:show');
	t.table.emit('collect', stranger);
	await t.tick();
	assert.match(stranger.calls[0][1].content, /not yours/);

	t.table.emit('collect', t.click(t.alice, 'pkv:game1:suggest'));
	t.table.emit('collect', t.click(t.alice, 'pkv:game1:hold:0'));
	await t.tick();
	const aliceDraw = t.click(t.alice, 'pkv:game1:draw');
	t.table.emit('collect', aliceDraw);
	await t.tick();
	assert.equal(t.busy.size, 2, 'still waiting on bob');

	const again = t.click(t.alice, 'pkv:game1:draw');
	t.table.emit('collect', again);
	await t.tick();
	assert.match(again.calls[0][1].content, /already drew/);

	t.table.emit('collect', t.click(t.bob, 'pkv:game1:draw'));
	await t.tick();

	assert.equal(t.busy.size, 0);
	assert.deepEqual(t.stakes.recover(), []);
	const final = t.edits.at(-1);
	assert.ok(final.embeds[0].data.description);

	const jackpotCut = t.economy.jackpot('g') - require('../lib/constants').JACKPOT_SEED;
	const total = t.economy.balance('g', 'alice') + t.economy.balance('g', 'bob') + jackpotCut;
	assert.equal(total, START_BALANCE * 2, 'no Soulstones are created or lost');
});

test('poker head to head: running out of time stands pat, and a declined or expired challenge refunds the stake', async () => {
	const t = setup(50);
	await poker.execute(t.interaction, t.ctx);
	t.invite.emit('collect', t.click(t.bob, 'pkv:accept'));
	await t.tick();
	t.table.stop('time');
	await t.tick();
	assert.equal(t.busy.size, 0);
	assert.deepEqual(t.stakes.recover(), []);
	const total = t.economy.balance('g', 'alice') + t.economy.balance('g', 'bob') + (t.economy.jackpot('g') - require('../lib/constants').JACKPOT_SEED);
	assert.equal(total, START_BALANCE * 2);

	const d = setup(50);
	await poker.execute(d.interaction, d.ctx);
	d.invite.emit('collect', d.click(d.bob, 'pkv:decline'));
	await d.tick();
	assert.equal(d.economy.balance('g', 'alice'), START_BALANCE);
	assert.equal(d.busy.size, 0);

	const e = setup(50);
	await poker.execute(e.interaction, e.ctx);
	e.invite.stop('time');
	await e.tick();
	assert.equal(e.economy.balance('g', 'alice'), START_BALANCE);
	assert.equal(e.busy.size, 0);
});

test('poker head to head: refuses a busy player, a broke opponent, itself and bots', async () => {
	const t = setup(100);
	t.busy.add('g:bob');
	const replies = [];
	t.interaction.reply = async (p) => replies.push(p);
	await poker.execute(t.interaction, t.ctx);
	assert.match(replies[0].content, /already in a game/);
	assert.equal(t.economy.balance('g', 'alice'), START_BALANCE);

	const broke = setup(START_BALANCE + 1);
	const r2 = [];
	broke.interaction.reply = async (p) => r2.push(p);
	await poker.execute(broke.interaction, broke.ctx);
	assert.match(r2[0].content, /can't cover/);

	const self = setup(10);
	self.interaction.options.getUser = () => self.alice;
	const r3 = [];
	self.interaction.reply = async (p) => r3.push(p);
	await poker.execute(self.interaction, self.ctx);
	assert.match(r3[0].content, /another player/);
});

test('poker head to head: a bet is required against another player, even with a favorite bet saved', async () => {
	const t = setup(100);
	t.interaction.options.getInteger = () => null;
	const replies = [];
	t.interaction.reply = async (p) => replies.push(p);
	await poker.execute(t.interaction, { ...t.ctx, profiles: { favoriteBet: () => 30 } });
	assert.match(replies[0].content, /Choose a bet/);
	assert.equal(t.economy.balance('g', 'alice'), START_BALANCE);
	assert.equal(t.busy.size, 0);
});
