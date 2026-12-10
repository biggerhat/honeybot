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
	`
	CREATE TABLE guild_settings (
		guild_id TEXT PRIMARY KEY,
		trivia_channel_id TEXT,
		trivia_hour INTEGER NOT NULL DEFAULT 18,
		last_trivia_day TEXT
	);

	CREATE TABLE daily_trivia (
		asked_id INTEGER PRIMARY KEY REFERENCES trivia_asked (id),
		guild_id TEXT NOT NULL,
		channel_id TEXT NOT NULL,
		message_id TEXT,
		day TEXT NOT NULL,
		choices TEXT NOT NULL,
		correct_index INTEGER NOT NULL,
		closed INTEGER NOT NULL DEFAULT 0
	);
	CREATE INDEX daily_trivia_open ON daily_trivia (guild_id, closed);

	CREATE TABLE trivia_streaks (
		guild_id TEXT NOT NULL,
		user_id TEXT NOT NULL,
		streak INTEGER NOT NULL,
		last_day TEXT NOT NULL,
		PRIMARY KEY (guild_id, user_id)
	);

	CREATE TABLE trivia_submissions (
		id INTEGER PRIMARY KEY,
		guild_id TEXT NOT NULL,
		user_id TEXT NOT NULL,
		text TEXT NOT NULL,
		choices TEXT NOT NULL,
		answer_index INTEGER NOT NULL,
		category TEXT NOT NULL DEFAULT 'community',
		status TEXT NOT NULL DEFAULT 'pending',
		reviewed_by TEXT,
		created_at TEXT NOT NULL
	);
	CREATE INDEX trivia_submissions_status ON trivia_submissions (guild_id, status);
	`,
	`
	CREATE TABLE purchases (
		guild_id TEXT NOT NULL,
		user_id TEXT NOT NULL,
		item_id TEXT NOT NULL,
		price INTEGER NOT NULL,
		equipped INTEGER NOT NULL DEFAULT 0,
		bought_at TEXT NOT NULL,
		PRIMARY KEY (guild_id, user_id, item_id)
	);
	`,
	`
	CREATE TABLE inventory (
		guild_id TEXT NOT NULL,
		user_id TEXT NOT NULL,
		item_id TEXT NOT NULL,
		qty INTEGER NOT NULL CHECK (qty >= 0),
		PRIMARY KEY (guild_id, user_id, item_id)
	);

	CREATE TABLE profiles (
		guild_id TEXT NOT NULL,
		user_id TEXT NOT NULL,
		blurb TEXT,
		win_line TEXT,
		PRIMARY KEY (guild_id, user_id)
	);

	CREATE TABLE daily_hints (
		asked_id INTEGER NOT NULL,
		user_id TEXT NOT NULL,
		removed TEXT NOT NULL,
		PRIMARY KEY (asked_id, user_id)
	);
	`,
	`
	CREATE TABLE stakes (
		id INTEGER PRIMARY KEY,
		guild_id TEXT NOT NULL,
		user_id TEXT NOT NULL,
		amount INTEGER NOT NULL,
		reason TEXT NOT NULL,
		created_at TEXT NOT NULL
	);

	ALTER TABLE guild_settings ADD COLUMN casino_channel_id TEXT;
	ALTER TABLE guild_settings ADD COLUMN last_season_paid TEXT;
	`,
	`
	ALTER TABLE trivia_questions ADD COLUMN blocked INTEGER NOT NULL DEFAULT 0;
	`,
	`
	ALTER TABLE trivia_submissions ADD COLUMN difficulty INTEGER NOT NULL DEFAULT 2;
	`,
	`
	ALTER TABLE profiles ADD COLUMN favorite_bet INTEGER;
	`,
	`
	CREATE TABLE title_challenges (
		id INTEGER PRIMARY KEY,
		guild_id TEXT NOT NULL,
		item_id TEXT NOT NULL,
		challenger_id TEXT NOT NULL,
		holder_id TEXT NOT NULL,
		game TEXT NOT NULL,
		created_at TEXT NOT NULL
	);
	CREATE INDEX title_challenges_lookup ON title_challenges (guild_id, item_id, challenger_id, id);
	`,
	`
	CREATE TABLE pending_challenges (
		id INTEGER PRIMARY KEY,
		guild_id TEXT NOT NULL,
		item_id TEXT NOT NULL,
		challenger_id TEXT NOT NULL,
		holder_id TEXT NOT NULL,
		game TEXT NOT NULL,
		bet INTEGER NOT NULL,
		channel_id TEXT,
		message_id TEXT,
		created_at TEXT NOT NULL,
		expires_at TEXT NOT NULL,
		reminded INTEGER NOT NULL DEFAULT 0
	);
	CREATE INDEX pending_challenges_guild ON pending_challenges (guild_id, holder_id);
	`,
	`
	CREATE TABLE title_games (
		id INTEGER PRIMARY KEY,
		guild_id TEXT NOT NULL,
		item_id TEXT NOT NULL,
		challenger_id TEXT NOT NULL,
		holder_id TEXT NOT NULL,
		bet INTEGER NOT NULL,
		challenger_stake INTEGER NOT NULL,
		holder_stake INTEGER NOT NULL,
		deck TEXT NOT NULL,
		hands TEXT NOT NULL,
		held TEXT NOT NULL,
		drawn TEXT NOT NULL,
		channel_id TEXT,
		message_id TEXT,
		created_at TEXT NOT NULL,
		expires_at TEXT NOT NULL
	);
	CREATE INDEX title_games_item ON title_games (guild_id, item_id);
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
