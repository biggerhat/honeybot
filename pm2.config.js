module.exports = {
	apps: [{
		name: 'honeybot',
		script: 'index.js',
		watch: false,
		exp_backoff_restart_delay: 5000,
		env: {
			NODE_ENV: 'production',
		},
	}, {
		name: 'honeybot-backup',
		script: 'scripts/backup.js',
		cron_restart: '15 3 * * *',
		autorestart: false,
		watch: false,
	}],
};
