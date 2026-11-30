require('dotenv').config({ path: require('path').join(__dirname, '../../.env') });
const db = require('./index');

async function run() {
  try {
    await db.migrate();
    console.log('Migration completed.');
    process.exit(0);
  } catch (err) {
    console.error('Migration failed:', err);
    process.exit(1);
  }
}

run();
