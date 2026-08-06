const fs = require('fs');
const { spawn } = require('child_process');

const target = '/app/server.js';
let child;
let modified = 0;

function start() {
  child = spawn(process.execPath, [target], { stdio: 'inherit' });
  child.on('exit', code => { if (code && code !== 0) console.error(`VTT server exited with code ${code}; waiting for a file change.`); });
}

function restart() {
  if (!child || child.killed) return start();
  child.once('exit', start);
  child.kill('SIGTERM');
}

modified = fs.statSync(target).mtimeMs;
start();
setInterval(() => {
  try {
    const next = fs.statSync(target).mtimeMs;
    if (next !== modified) { modified = next; console.log('Backend source changed; restarting…'); restart(); }
  } catch (error) { console.error('Backend watch error', error.message); }
}, 750);

process.on('SIGTERM', () => { child?.kill('SIGTERM'); process.exit(0); });
