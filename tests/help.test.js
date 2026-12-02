const test = require('node:test');
const assert = require('node:assert/strict');
const { loadCommands } = require('../lib/commands');
const { TOPICS, visibleTopics } = require('../lib/help');

test('every slash command is explained somewhere in the help', () => {
	const text = TOPICS.flatMap((t) => t.text).join('\n');
	const missing = [...loadCommands().keys()].filter((name) => name !== 'help' && !text.includes(`/${name}`));
	assert.deepEqual(missing, []);
});

test('admin help is hidden from regular players, and topics fit Discord limits', () => {
	assert.ok(!visibleTopics(false).some((t) => t.adminOnly));
	assert.ok(visibleTopics(true).some((t) => t.adminOnly));
	assert.ok(TOPICS.length <= 25);
	for (const t of TOPICS) {
		assert.ok(t.label.length <= 100);
		assert.ok(t.text.join('\n\n').length <= 4000, `${t.id} is too long for an embed`);
	}
});
