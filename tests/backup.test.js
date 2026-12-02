const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');
const { open } = require('../lib/db');
const { createEconomy } = require('../lib/economy');
const { backup } = require('../lib/backup');

test('backup is a restorable copy and old copies are pruned', async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'honeybot-backup-'));
	const db = open(path.join(dir, 'live.sqlite'));
	createEconomy(db).wallet('g', 'u');

	for (let day = 1; day <= 4; day++) {
		await backup(db, path.join(dir, 'b'), { now: new Date(`2026-12-0${day}T03:00:00Z`), keep: 2 });
	}
	const files = fs.readdirSync(path.join(dir, 'b')).sort();
	assert.deepEqual(files, ['honeybot-2026-12-03.sqlite', 'honeybot-2026-12-04.sqlite']);

	const copy = new Database(path.join(dir, 'b', files[1]), { readonly: true });
	assert.equal(copy.prepare('SELECT COUNT(*) AS n FROM wallets').get().n, 1);
	copy.close();
	db.close();
	fs.rmSync(dir, { recursive: true, force: true });
});
