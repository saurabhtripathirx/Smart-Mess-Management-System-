// All student side routes (mounted at /student in server.js)
const router = require('express').Router();
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const db = require('../config/database');
const { requireStudent, verifyCsrf } = require('../middleware/auth');
const { today, validDate, mealPrice, token } = require('../utils/helpers');
const QRCode = require('qrcode');

// Wallet balance = all credits minus all debits for that student.
// "conn" can be a normal pool or a transaction connection.
async function balance(id, conn = db) {
  const [[r]] = await conn.execute(
    "SELECT COALESCE(SUM(CASE WHEN transaction_type='credit' THEN amount ELSE -amount END),0) balance FROM wallet_transactions WHERE student_id=?",
    [id]
  );
  return Number(r.balance || 0);
}

/* ---------------------------------------------------------------
   Public routes (no login needed): login, register, logout
---------------------------------------------------------------- */

router.get('/login', (req, res) => res.render('student/login', { title: 'Student Login', error: null }));

router.post('/login', verifyCsrf, async (req, res, next) => {
  try {
    // student can log in with either roll number or email
    const identity = (req.body.identity || '').trim();
    const pass = req.body.password || '';
    const [rows] = await db.execute('SELECT * FROM students WHERE roll_no=? OR email=? LIMIT 1', [identity, identity]);
    const s = rows[0];

    // old PHP hashes start with $2y$, bcryptjs needs $2b$ so we swap the prefix
    const hash = s?.password_hash?.replace('$2y$', '$2b$');

    // If the user does not exist we still compare against a dummy hash,
    // so the response time is similar for wrong username and wrong password
    if (!s || !await bcrypt.compare(pass, hash || '$2b$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalid')) {
      return res.status(401).render('student/login', { title: 'Student Login', error: 'Invalid roll number/email or password.' });
    }

    if (Number(s.is_active) === 0) {
      return res.status(403).render('student/login', { title: 'Student Login', error: 'Your account is inactive. Contact the administrator.' });
    }

    req.session.studentId = s.id;
    req.session.student = { id: s.id, name: s.name, rollNo: s.roll_no };

    // new session id after login (prevents session fixation), so we set the data again
    req.session.regenerate(err => {
      if (err) return next(err);
      req.session.studentId = s.id;
      req.session.student = { id: s.id, name: s.name, rollNo: s.roll_no };
      res.redirect('/student/dashboard');
    });
  } catch (e) {
    next(e);
  }
});

router.get('/register', (req, res) => res.render('student/register', { error: null }));

router.post('/register', verifyCsrf, async (req, res, next) => {
  try {
    const { roll_no, name, email, phone, room_no, password, confirm_password } = req.body;

    // basic validation
    if (!roll_no?.trim() || !name?.trim() || !password || password.length < 8 || password !== confirm_password) {
      return res.status(400).render('student/register', {
        error: 'Enter all required details. Password must be at least 8 characters and both passwords must match.'
      });
    }

    const hash = await bcrypt.hash(password, 12);
    const qr = crypto.randomBytes(32).toString('hex');
    await db.execute(
      'INSERT INTO students(roll_no,name,email,phone,password_hash,room_no,qr_token) VALUES(?,?,?,?,?,?,?)',
      [roll_no.trim(), name.trim(), email || null, phone || null, hash, room_no || null, qr]
    );

    req.session.flash = 'Registration successful. Please log in.';
    res.redirect('/student/login');
  } catch (e) {
    // duplicate roll number / email
    if (e.code === 'ER_DUP_ENTRY') {
      return res.status(409).render('student/register', { error: 'Roll number or email already exists.' });
    }
    next(e);
  }
});

router.get('/logout', (req, res) => req.session.destroy(() => res.redirect('/')));

/* ---------------------------------------------------------------
   Everything below this line needs a logged in student
---------------------------------------------------------------- */
router.use(requireStudent);

// Load the student's row on every request (and kick them out if the account was deleted)
router.use(async (req, res, next) => {
  try {
    const [[s]] = await db.execute('SELECT * FROM students WHERE id=?', [req.session.studentId]);
    if (!s) {
      req.session.destroy(() => {});
      return res.redirect('/student/login');
    }
    res.locals.currentStudent = s;
    next();
  } catch (e) {
    next(e);
  }
});

// Old URLs from the PHP version, redirect them to the new pages
router.get('/meals', (req, res) => res.redirect('/student/attendance'));
router.get('/qr-code', (req, res) => res.redirect('/student/scan-qr'));
router.get('/leave', (req, res) => res.redirect('/student/leaves'));

// ---------- Dashboard ----------
router.get('/dashboard', async (req, res, next) => {
  try {
    const id = req.session.studentId;

    // upcoming menu
    const [menus] = await db.execute(
      "SELECT m.meal_name,mu.menu_date,mu.items,mu.nutrition_info FROM menu mu JOIN meals m ON m.id=mu.meal_id WHERE mu.menu_date>=CURDATE() ORDER BY mu.menu_date,m.id LIMIT 12"
    );

    // active notices, emergency first, then important, then normal
    const [notices] = await db.execute(
      "SELECT id,title,content,priority,created_at FROM notices WHERE is_active=1 AND (expires_at IS NULL OR expires_at>=NOW()) ORDER BY FIELD(priority,'emergency','important','normal'),created_at DESC LIMIT 10"
    );

    // last 8 attendance entries
    const [attendance] = await db.execute(
      'SELECT a.attendance_date,a.status,a.meal_category,m.meal_name FROM attendance a JOIN meals m ON m.id=a.meal_id WHERE a.student_id=? ORDER BY a.attendance_date DESC,a.id DESC LIMIT 8',
      [id]
    );

    res.render('student/dashboard', { menus, notices, attendance, balance: await balance(id) });
  } catch (e) {
    next(e);
  }
});

// ---------- Attendance history ----------
router.get('/attendance', async (req, res, next) => {
  try {
    const [rows] = await db.execute(
      'SELECT a.attendance_date,a.status,a.meal_category,m.meal_name FROM attendance a JOIN meals m ON m.id=a.meal_id WHERE a.student_id=? ORDER BY a.attendance_date DESC,a.id DESC LIMIT 100',
      [req.session.studentId]
    );
    res.render('student/attendance', { rows });
  } catch (e) {
    next(e);
  }
});

// ---------- Wallet ----------
router.get('/wallet', async (req, res, next) => {
  try {
    const [rows] = await db.execute(
      'SELECT transaction_type,amount,description,created_at FROM wallet_transactions WHERE student_id=? ORDER BY created_at DESC LIMIT 100',
      [req.session.studentId]
    );
    res.render('student/wallet', { rows, balance: await balance(req.session.studentId) });
  } catch (e) {
    next(e);
  }
});

// ---------- Leave (mess off) ----------
router.get('/leaves', async (req, res, next) => {
  try {
    const [rows] = await db.execute(
      'SELECT from_date,to_date,reason,status,created_at FROM leave_applications WHERE student_id=? ORDER BY created_at DESC',
      [req.session.studentId]
    );
    res.render('student/leaves', { rows, message: null });
  } catch (e) {
    next(e);
  }
});

router.post('/leaves', verifyCsrf, async (req, res, next) => {
  try {
    const from_date = req.body.from_date;
    const to_date = req.body.to_date;
    const reason = (req.body.reason || '').trim();
    const remarks = (req.body.remarks || '').trim();

    // checkboxes: one value comes as a string, many come as an array, so wrap it in an array first
    const skip = [].concat(req.body.meal || []).filter(x => ['Breakfast', 'Lunch', 'Snacks', 'Dinner'].includes(x));

    if (!validDate(from_date) || !validDate(to_date) || from_date < today() || from_date > to_date || !reason) {
      throw new Error('Enter valid future leave dates and a reason.');
    }

    // there is no separate column for skipped meals / remarks, so everything is saved inside the reason text
    let stored = reason;
    if (skip.length) stored += ' | Meals skipped: ' + skip.join(', ');
    if (remarks) stored += ' | Remarks: ' + remarks;

    await db.execute(
      'INSERT INTO leave_applications(student_id,from_date,to_date,reason) VALUES(?,?,?,?)',
      [req.session.studentId, from_date, to_date, stored]
    );

    req.session.flash = 'Mess off request submitted for admin approval.';
    res.redirect('/student/leaves');
  } catch (e) {
    // database errors have a code, those go to the error page. Our own validation errors are shown as a flash message
    if (e.code) return next(e);
    req.session.flash = e.message;
    res.redirect('/student/leaves');
  }
});

// ---------- Guest meals ----------
router.get('/guests', async (req, res, next) => {
  try {
    const [meals] = await db.execute('SELECT id,meal_name FROM meals ORDER BY id');
    const [rows] = await db.execute(
      'SELECT g.*,m.meal_name FROM guests g LEFT JOIN meals m ON m.id=g.meal_id WHERE g.student_id=? ORDER BY g.created_at DESC',
      [req.session.studentId]
    );
    res.render('student/guests', { meals, rows, balance: await balance(req.session.studentId) });
  } catch (e) {
    next(e);
  }
});

router.post('/guests', verifyCsrf, async (req, res, next) => {
  try {
    const { guest_name, visit_date, meal_id, guest_count, meal_category, notes } = req.body;

    if (!guest_name?.trim() || !validDate(visit_date) || !meal_id || !['normal', 'special'].includes(meal_category) || !Number.isInteger(Number(guest_count)) || Number(guest_count) < 1) {
      throw new Error('Enter valid guest details.');
    }

    // request stays "pending" until the admin approves it (money is charged at that time)
    await db.execute(
      "INSERT INTO guests(guest_name,student_id,visit_date,meal_id,guest_count,notes,status,meal_category) VALUES(?,?,?,?,?,?, 'pending',?)",
      [guest_name.trim(), req.session.studentId, visit_date, meal_id, guest_count, notes || null, meal_category]
    );

    req.session.flash = 'Guest meal request submitted.';
    res.redirect('/student/guests');
  } catch (e) {
    req.session.flash = e.message;
    res.redirect('/student/guests');
  }
});

// ---------- Feedback / complaints ----------
router.get('/feedback', async (req, res, next) => {
  try {
    const [rows] = await db.execute(
      'SELECT subject,message,status,created_at FROM complaints WHERE student_id=? ORDER BY created_at DESC',
      [req.session.studentId]
    );
    res.render('student/feedback', { rows });
  } catch (e) {
    next(e);
  }
});

router.post('/feedback', verifyCsrf, async (req, res, next) => {
  try {
    const { subject, message, meal, comments, food_quality, taste, hygiene, service } = req.body;
    let finalSubject, finalMessage;

    if (meal) {
      // meal feedback form: 4 ratings out of 5
      const ratings = [food_quality, taste, hygiene, service].map(Number);
      if (!['Breakfast', 'Lunch', 'Snacks', 'Dinner'].includes(meal) || ratings.some(v => !Number.isInteger(v) || v < 1 || v > 5)) {
        throw new Error('Select a meal and give all ratings (1-5).');
      }
      finalSubject = 'Feedback: ' + meal;
      finalMessage = `Food Quality: ${ratings[0]}/5, Taste: ${ratings[1]}/5, Hygiene: ${ratings[2]}/5, Staff Service: ${ratings[3]}/5` + (comments?.trim() ? '\\n' + comments.trim() : '');
    } else {
      // normal complaint form
      finalSubject = (subject || '').trim();
      finalMessage = (message || '').trim();
      if (!finalSubject || !finalMessage) throw new Error('Subject and message are required.');
    }

    await db.execute(
      'INSERT INTO complaints(student_id,subject,message) VALUES(?,?,?)',
      [req.session.studentId, finalSubject, finalMessage]
    );

    req.session.flash = 'Thank you! Your feedback has been submitted.';
    res.redirect('/student/feedback');
  } catch (e) {
    req.session.flash = e.message;
    res.redirect('/student/feedback');
  }
});

// ---------- Profile ----------
router.get('/profile', async (req, res, next) => {
  try {
    const [[s]] = await db.execute('SELECT * FROM students WHERE id=?', [req.session.studentId]);
    res.render('student/profile', { s });
  } catch (e) {
    next(e);
  }
});

router.post('/profile', verifyCsrf, async (req, res, next) => {
  try {
    const { name, email, phone, course, year_of_study, hostel_name, room_no } = req.body;
    if (!name?.trim()) throw new Error('Name is required.');

    await db.execute(
      'UPDATE students SET name=?,email=?,phone=?,course=?,year_of_study=?,hostel_name=?,room_no=? WHERE id=?',
      [name.trim(), email || null, phone || null, course || null, year_of_study || null, hostel_name || null, room_no || null, req.session.studentId]
    );

    // keep the name in the session in sync (it is shown in the header)
    req.session.student.name = name.trim();
    req.session.flash = 'Profile updated successfully.';
    res.redirect('/student/profile');
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') {
      req.session.flash = 'This email may already be used by another account.';
      return res.redirect('/student/profile');
    }
    req.session.flash = e.message;
    res.redirect('/student/profile');
  }
});

// ---------- Menu for a selected day ----------
router.get('/menu', async (req, res, next) => {
  try {
    const date = validDate(req.query.date) ? req.query.date : today();
    const [rows] = await db.execute(
      'SELECT m.id,m.meal_name,m.start_time,m.end_time,mu.items,mu.nutrition_info FROM meals m LEFT JOIN menu mu ON mu.meal_id=m.id AND mu.menu_date=? ORDER BY m.start_time,m.id',
      [date]
    );
    res.render('student/menu', { rows, date });
  } catch (e) {
    next(e);
  }
});

// ---------- Scan the QR shown by the admin to mark attendance ----------
router.get('/scan-qr', (req, res) => res.render('student/scan-qr'));

router.post('/scan-qr', verifyCsrf, async (req, res) => {
  const conn = await db.getConnection();
  try {
    // the QR contains a 64 character hex token, reject anything else
    const raw = String(req.body.token || '');
    if (!/^[a-f0-9]{64}$/i.test(raw)) throw new Error('Invalid QR code.');

    // whole thing runs in one transaction so attendance and wallet deduction happen together or not at all
    await conn.beginTransaction();

    // lock the student row so two scans at the same time cannot overspend the wallet
    const [students] = await conn.execute('SELECT id FROM students WHERE id=? FOR UPDATE', [req.session.studentId]);
    if (!students.length) throw new Error('Student account not found.');

    // only the hash of the token is stored in the DB, so hash what we received and look it up
    const hash = crypto.createHash('sha256').update(raw).digest('hex');
    const [qrRows] = await conn.execute(
      "SELECT q.meal_id,q.meal_category,q.expires_at,m.meal_name FROM attendance_qr_sessions q JOIN meals m ON m.id=q.meal_id WHERE q.token_hash=? AND q.expires_at>UTC_TIMESTAMP() FOR UPDATE",
      [hash]
    );
    if (!qrRows.length) throw new Error('QR code is invalid or expired.');

    const q = qrRows[0];
    const date = today();

    // no attendance if the student has an approved leave today
    const [leave] = await conn.execute(
      "SELECT id FROM leave_applications WHERE student_id=? AND status='approved' AND from_date<=? AND to_date>=? LIMIT 1",
      [req.session.studentId, date, date]
    );
    if (leave.length) throw new Error('Attendance is blocked because your leave is approved for today.');

    // already marked for this meal today?
    const [dup] = await conn.execute(
      'SELECT id FROM attendance WHERE student_id=? AND meal_id=? AND attendance_date=? LIMIT 1',
      [req.session.studentId, q.meal_id, date]
    );
    if (dup.length) throw new Error('Attendance for this meal has already been marked.');

    // check the wallet has enough money
    const price = await mealPrice(conn, q.meal_id, date, q.meal_category, q.meal_name);
    const available = await balance(req.session.studentId, conn);
    if (available < price) {
      throw new Error(`Insufficient wallet balance. Required ₹${price.toFixed(2)}, available ₹${available.toFixed(2)}.`);
    }

    // mark present and charge the wallet
    await conn.execute(
      "INSERT INTO attendance(student_id,meal_id,attendance_date,status,meal_category) VALUES(?,?,?,'present',?)",
      [req.session.studentId, q.meal_id, date, q.meal_category]
    );
    await conn.execute(
      "INSERT INTO wallet_transactions(student_id,transaction_type,amount,description) VALUES(?,'debit',?,?)",
      [req.session.studentId, price, `${q.meal_name} - ${q.meal_category} meal`]
    );

    await conn.commit();
    res.json({ success: true, message: `Attendance marked successfully. ₹${price.toFixed(2)} deducted.` });
  } catch (e) {
    // undo everything if any step failed
    await conn.rollback();
    res.status(400).json({ success: false, message: e.message });
  } finally {
    // always give the connection back to the pool
    conn.release();
  }
});

module.exports = router;
