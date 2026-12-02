const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

// Append-only list; a database's PRAGMA user_version is how many have been applied.
const MIGRATIONS = [
	`
	CREATE TABLE wallets (
		guild_id TEXT NOT NULL,
		user_id TEXT NOT NULL,
		balance INTEGER NOT NULL CHECK (balance >= 0),
		last_daily TEXT,
		daily_streak INTEGER NOT NULL DEFAULT 0,
		created_at TEXT NOT NULL,
		PRIMARY KEY (guild_id, user_id)
	);

	CREATE TABLE ledger (
		id INTEGER PRIMARY KEY,
		guild_id TEXT NOT NULL,
		user_id TEXT NOT NULL,
		delta INTEGER NOT NULL,
		balance_after INTEGER NOT NULL,
		reason TEXT NOT NULL,
		created_at TEXT NOT NULL
	);
	CREATE INDEX ledger_user ON ledger (guild_id, user_id, id);
	`,
	`
	CREATE TABLE trivia_questions (
		id INTEGER PRIMARY KEY,
		text TEXT NOT NULL UNIQUE,
		choices TEXT NOT NULL,
		answer_index INTEGER NOT NULL,
		category TEXT NOT NULL DEFAULT 'general',
		difficulty INTEGER NOT NULL DEFAULT 1,
		edition TEXT,
		source TEXT,
		active INTEGER NOT NULL DEFAULT 1
	);

	CREATE TABLE trivia_asked (
		id INTEGER PRIMARY KEY,
		guild_id TEXT NOT NULL,
		question_id INTEGER NOT NULL REFERENCES trivia_questions (id),
		asked_at TEXT NOT NULL
	);
	CREATE INDEX trivia_asked_guild ON trivia_asked (guild_id, question_id);

	CREATE TABLE trivia_answers (
		asked_id INTEGER NOT NULL REFERENCES trivia_asked (id),
		user_id TEXT NOT NULL,
		correct INTEGER NOT NULL,
		points INTEGER NOT NULL,
		answered_at TEXT NOT NULL,
		PRIMARY KEY (asked_id, user_id)
	);
	`,
	`
	CREATE TABLE house (
		guild_id TEXT PRIMARY KEY,
		jackpot INTEGER NOT NULL CHECK (jackpot >= 0)
	);
	`,
];

function migrate(db) {
	const applied = db.pragma('user_version', { simple: true });
	for (let i = applied; i < MIGRATIONS.length; i++) {
		db.transaction(() => {
			db.exec(MIGRATIONS[i]);
			db.pragma(`user_version = ${i + 1}`);
		})();
	}
}

function open(file = process.env.DATABASE_PATH || path.join(__dirname, '..', 'data', 'honeybot.sqlite')) {
	if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
	const db = new Database(file);
	db.pragma('journal_mode = WAL');
	db.pragma('foreign_keys = ON');
	migrate(db);
	return db;
}

module.exports = { open, migrate, MIGRATIONS };
