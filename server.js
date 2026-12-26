// Smart Mess Management System - main entry point
// Start with: npm start (or npm run dev while developing)
require('dotenv').config();

const express = require('express');
const session = require('express-session');
const MySQLStore = require('express-mysql-session')(session);
const helmet = require('helmet');
const path = require('path');

const db = require('./config/database');
const { csrf } = require('./middleware/auth');

const app = express();

// Sessions are saved in MySQL (sessions table) so users stay logged in after a server restart
const sessionStore = new MySQLStore({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'smart_mess_db',
  createDatabaseTable: true,
  schema: {
    tableName: 'sessions',
    columnNames: { session_id: 'session_id', expires: 'expires', data: 'data' }
  }
});

// EJS is used for all the pages
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Security headers. unpkg is allowed because the QR scanner library loads from there.
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'", "https://unpkg.com"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "blob:"],
      connectSrc: ["'self'"],
      mediaSrc: ["'self'", "blob:"]
    }
  }
}));

// Body parsers (form posts and JSON), css/js/images from /public
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Login session cookie - lasts 8 hours
app.use(session({
  name: 'smartmess.sid',
  secret: process.env.SESSION_SECRET || 'development-secret-change-me',
  store: sessionStore,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 8 * 60 * 60 * 1000
  }
}));

// Adds the CSRF token to every request
app.use(csrf);

// Makes the logged in user and the flash message available in all views.
// A flash message is shown only once, so we delete it from the session after reading it.
app.use((req, res, next) => {
  res.locals.student = req.session.student || null;
  res.locals.admin = req.session.admin || null;
  res.locals.flash = req.session.flash || null;
  delete req.session.flash;
  next();
});

// Routes
app.get('/', (req, res) => res.render('home'));
app.use('/student', require('./routes/student'));
app.use('/admin', require('./routes/admin'));

// Quick check to see if the app and database are working
app.get('/health', async (req, res) => {
  try {
    await db.query('SELECT 1');
    res.json({ status: 'ok', database: 'connected' });
  } catch (e) {
    res.status(503).json({ status: 'error', database: 'disconnected' });
  }
});

// 404 page for anything that did not match above
app.use((req, res) => res.status(404).render('error', { message: 'Page not found' }));

// Error handler - hide the real error message in production
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).render('error', {
    message: process.env.NODE_ENV === 'production' ? 'Something went wrong.' : err.message
  });
});

// Only start the server if MySQL is reachable
const port = Number(process.env.PORT || 3000);
(async () => {
  try {
    await db.query('SELECT 1');
    console.log('MySQL connected');
    app.listen(port, () => console.log(`Smart Mess running at http://localhost:${port}`));
  } catch (e) {
    console.error('Unable to connect to MySQL:', e.message);
    process.exit(1);
  }
})();
