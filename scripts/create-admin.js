// Run with: npm run admin:create
// Asks for a name, username and password in the terminal and adds a new admin to the DB.
require('dotenv').config();
const readline = require('readline');
const bcrypt = require('bcryptjs');
const db = require('../config/database');

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

// Wraps rl.question in a promise so we can use await
const ask = q => new Promise(resolve => rl.question(q, resolve));

(async () => {
  try {
    const name = (await ask('Admin display name: ')).trim();
    const username = (await ask('Admin username: ')).trim();
    const password = await ask('Admin password (minimum 8 characters): ');

    if (!name || !username || password.length < 8) {
      throw new Error('Name/username required; password must be at least 8 characters.');
    }

    // never store the plain password, only the bcrypt hash
    const hash = await bcrypt.hash(password, 12);
    await db.execute(
      'INSERT INTO admins(name,username,email,password_hash) VALUES(?,?,NULL,?)',
      [name, username, hash]
    );
    console.log('Administrator created. You can now log in at /admin/login.');
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  } finally {
    // close terminal input and the DB pool so the script can exit
    rl.close();
    await db.end();
  }
})();
