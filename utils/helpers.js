// Common helper functions used by both the student and admin routes.
const crypto = require('crypto');

// Fallback prices (in rupees) if no price is set in the meal_pricing table
const DEFAULTS = { Breakfast: 50, Lunch: 70, Dinner: 70 };

// Today's date as YYYY-MM-DD (server's local time)
function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Checks that a string is a real calendar date in YYYY-MM-DD format
// (so something like 2026-02-31 is rejected)
function validDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))) return false;
  const [y, m, d] = s.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

// Format a number with 2 decimals, e.g. 70 -> "70.00"
function money(n) {
  return Number(n || 0).toFixed(2);
}

// Finds the price of a meal on a given date.
// It takes the latest price whose effective_from date is on or before that day.
// Special meals cost double the normal price.
async function mealPrice(db, mealId, date, category = 'normal', mealName = '') {
  const [rows] = await db.execute(
    'SELECT price FROM meal_pricing WHERE meal_id=? AND effective_from<=? ORDER BY effective_from DESC LIMIT 1',
    [mealId, date]
  );
  const normal = rows.length ? Number(rows[0].price) : (DEFAULTS[mealName] ?? 70);
  return category === 'special' ? normal * 2 : normal;
}

// Random 64 character hex string (used for QR tokens)
function token() {
  return crypto.randomBytes(32).toString('hex');
}

module.exports = { today, validDate, money, mealPrice, token, DEFAULTS };
