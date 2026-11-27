const fs = require('fs');
const path = require('path');
const { createPersistence, validateDatabase } = require('./persistence');

const dataFile = process.env.VTT_DATA_FILE || path.join(__dirname, 'data', 'db.json');
const persistence = createPersistence({ dataFile });

async function main() {
  const [command, argument] = process.argv.slice(2);
  if (command === 'list') {
    const backups = await persistence.listBackups();
    if (!backups.length) console.log('No R2 database snapshots found.');
    else backups.forEach(item => console.log(`${item.last_modified?.toISOString?.() || ''}\t${item.size}\t${item.key}`));
    return;
  }
  if (command === 'verify') {
    const backup = await persistence.getBackup(argument);
    console.log(`Verified ${backup.key}`);
    console.log(`Checksum: ${backup.checksum}`);
    console.log(`Created: ${backup.envelope.created_at}`);
    console.log(`Collections: ${JSON.stringify(backup.envelope.collections)}`);
    return;
  }
  if (command === 'restore') {
    if (!argument) throw new Error('Restore requires an exact snapshot key. Run "node backup-cli.js list" first.');
    if (process.env.CONFIRM_RESTORE !== 'RESTORE VTT DATABASE') throw new Error('Set CONFIRM_RESTORE="RESTORE VTT DATABASE" to confirm an offline restore.');
    const backup = await persistence.restore(argument);
    console.log(`Restored ${backup.key} to ${dataFile}`);
    console.log(`Previous local data was retained in ${path.join(path.dirname(dataFile), 'backups')}`);
    return;
  }
  if (command === 'local-verify') {
    const text = fs.readFileSync(dataFile, 'utf8');
    validateDatabase(JSON.parse(text));
    console.log(`Local database is valid JSON (${Buffer.byteLength(text)} bytes).`);
    return;
  }
  console.log('Usage:');
  console.log('  node backup-cli.js list');
  console.log('  node backup-cli.js verify [snapshot-key]');
  console.log('  CONFIRM_RESTORE="RESTORE VTT DATABASE" node backup-cli.js restore <snapshot-key>');
  console.log('  node backup-cli.js local-verify');
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
