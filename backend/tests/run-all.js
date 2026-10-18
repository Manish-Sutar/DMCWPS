// Runs every tests/*.test.js with Node's built-in runner. (`node --test tests/` fails on Node 22+, which no longer accepts a directory.)
const fs = require('fs'), path = require('path'), { spawnSync } = require('child_process');
const files = fs.readdirSync(__dirname).filter(f => f.endsWith('.test.js')).map(f => path.join(__dirname, f));
process.exit(spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' }).status || 0);
