require('dotenv').config({ quiet: true });
const path = require('node:path');
const { open } = require('../lib/db');
const { backup } = require('../lib/backup');

const db = open();
const dir = process.env.BACKUP_DIR || path.join(__dirname, '..', 'data', 'backups');

backup(db, dir)
	.then(({ file, pruned }) => console.log(`Backup written to ${file} (${pruned} old removed)`))
	.catch((err) => {
		console.error('Backup failed:', err.message);
		process.exitCode = 1;
	})
	.finally(() => db.close());
