module.exports = {
	apps: [{
		name: 'honeybot',
		script: 'index.js',
		watch: false,
		exp_backoff_restart_delay: 5000,
		env: {
			NODE_ENV: 'production',
		},
	}],
};
