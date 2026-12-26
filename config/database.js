// MySQL connection pool - the whole app shares this one pool.
// All DB settings come from the .env file (see .env.example), with local defaults.
const mysql = require('mysql2/promise');

const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'smart_mess_db',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  timezone: 'Z',          // keep everything in UTC
  decimalNumbers: true,   // return DECIMAL columns as numbers, not strings
  dateStrings: true,      // return dates as plain strings (easier to show in views)
  charset: 'utf8mb4'
});

module.exports = pool;
