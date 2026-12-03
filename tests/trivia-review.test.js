const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { open } = require('../lib/db');
const { createEconomy } = require('../lib/economy');
const { createTrivia } = require('../lib/trivia');
const { createSubmissions, SubmissionError } = require('../lib/submissions');
const { START_BALANCE, SUBMISSION_REWARD } = require('../lib/constants');
const triviaadmin = require('../commands/triviaadmin');

function setup() {
	const db = open(':memory:');
	const economy = createEconomy(db);
	const trivia = createTrivia(db);
	return {
		db, economy, trivia, submissions: createSubmissions(db, { trivia, economy }),
	};
}

const question = (text) => ({ text, correct: 'Yes', wrong: ['No'] });

test('a central review sees every server\'s submissions, and a server-scoped one still sees only its own', () => {
	const { submissions } = setup();
	const a = Number(submissions.submit('server-a', 'u1', question('Question from server A?')));
	const b = Number(submissions.submit('server-b', 'u2', question('Question from server B?')));

	assert.equal(submissions.pending(null), 2);
	assert.equal(submissions.next(null).id, a);
	assert.equal(submissions.pending('server-a'), 1);
	assert.equal(submissions.next('server-b').id, b);
	assert.equal(submissions.approve('server-a', b, 'mod'), null, 'a server cannot approve another server\'s submission');
	assert.ok(submissions.approve(null, b, 'mod'));
});

test('approving centrally pays the author in the server they submitted from, not the reviewer\'s', () => {
	const { submissions, economy, trivia } = setup();
	const id = Number(submissions.submit('server-b', 'author', question('Is this paid at home?')));

	const approved = submissions.approve(null, id, 'moderator');
	assert.equal(approved.guild_id, 'server-b');
	assert.equal(economy.balance('server-b', 'author'), START_BALANCE + SUBMISSION_REWARD);
	assert.equal(economy.balance('server-a', 'author'), START_BALANCE, 'the review server\'s wallet is untouched');
	assert.equal(economy.balance('main', 'author'), START_BALANCE);

	for (const guild of ['server-a', 'server-b', 'main']) {
		assert.equal(trivia.ask(guild, 'community').question.text, 'Is this paid at home?', `asked in ${guild}`);
	}
	assert.equal(submissions.approve(null, id, 'moderator'), null, 'only paid once');
	assert.equal(economy.balance('server-b', 'author'), START_BALANCE + SUBMISSION_REWARD);
});

test('the same question cannot be queued twice, even from different servers', () => {
	const { submissions } = setup();
	submissions.submit('server-a', 'u1', question('Only once please?'));
	assert.throws(() => submissions.submit('server-b', 'u2', question('Only once please?')), SubmissionError);
});

function fakeReview(guildId, ctx, { guilds = {} } = {}) {
	const collector = new EventEmitter();
	collector.stop = (reason) => collector.emit('end', [], reason);
	const replies = [];
	const message = { createMessageComponentCollector: () => collector };
	const interaction = {
		guildId,
		user: { id: 'moderator' },
		memberPermissions: { has: () => true },
		client: { guilds: { cache: { get: (id) => (guilds[id] ? { name: guilds[id] } : undefined) } } },
		options: { getSubcommand: () => 'review', getInteger: () => 1 },
		reply: async (payload) => {
			replies.push(payload);
			return { resource: { message } };
		},
	};
	const click = (customId) => {
		const updates = [];
		collector.emit('collect', { customId, update: async (p) => updates.push(p) });
		return updates;
	};
	return {
		interaction, replies, click, run: () => triviaadmin.execute(interaction, ctx),
	};
}

test('with a review server set: only it can review, and it sees where each question came from', async () => {
	const { submissions, economy, trivia } = setup();
	const ctx = { submissions, trivia, reviewGuildId: 'main' };
	const id = Number(submissions.submit('server-b', 'author', question('Reviewed in the main server?')));

	const elsewhere = fakeReview('server-b', ctx);
	await elsewhere.run();
	assert.match(elsewhere.replies[0].content, /reviewed in the main server/);
	assert.equal(submissions.pending(null), 1, 'nothing was reviewed');

	const home = fakeReview('main', ctx, { guilds: { 'server-b': 'The Other Server' } });
	await home.run();
	const embed = home.replies[0].embeds[0].data;
	assert.deepEqual(embed.fields.find((f) => f.name === 'Server'), { name: 'Server', value: 'The Other Server', inline: true });

	home.click(`review:approve:${id}`);
	assert.equal(economy.balance('server-b', 'author'), START_BALANCE + SUBMISSION_REWARD);
	assert.equal(economy.balance('main', 'author'), START_BALANCE);
	assert.equal(submissions.pending(null), 0);
});

test('with a review server set, disabling or enabling a shared question works only there', async () => {
	const { submissions, trivia, db } = setup();
	trivia.seed([{ text: 'A shared question?', choices: ['a', 'b'], answer_index: 0 }]);
	const row = db.prepare('SELECT id FROM trivia_questions WHERE text = ?').get('A shared question?');
	const ctx = { submissions, trivia, reviewGuildId: 'main' };
	const run = async (guildId, sub) => {
		const replies = [];
		await triviaadmin.execute({
			guildId,
			memberPermissions: { has: () => true },
			options: { getSubcommand: () => sub, getInteger: () => row.id },
			reply: async (p) => replies.push(p),
		}, ctx);
		return replies[0].content;
	};
	const active = () => db.prepare('SELECT active FROM trivia_questions WHERE id = ?').get(row.id).active;

	assert.match(await run('server-b', 'disable'), /main server/);
	assert.equal(active(), 1);
	assert.match(await run('main', 'disable'), /disabled/);
	assert.equal(active(), 0);
	assert.match(await run('server-b', 'enable'), /main server/);
	assert.equal(active(), 0);
	assert.match(await run('main', 'enable'), /back in the pool/);
	assert.equal(active(), 1);
});

test('without a review server, every server reviews its own submissions as before', async () => {
	const { submissions, economy, trivia } = setup();
	const ctx = { submissions, trivia, reviewGuildId: null };
	const mine = Number(submissions.submit('server-a', 'author', question('Mine to review?')));
	submissions.submit('server-b', 'other', question('Not mine to review?'));

	const session = fakeReview('server-a', ctx);
	await session.run();
	assert.ok(!session.replies[0].embeds[0].data.fields.some((f) => f.name === 'Server'));
	session.click(`review:approve:${mine}`);
	assert.equal(economy.balance('server-a', 'author'), START_BALANCE + SUBMISSION_REWARD);
	assert.equal(submissions.pending('server-a'), 0);
	assert.equal(submissions.pending('server-b'), 1);
});
