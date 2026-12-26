// All admin side routes (mounted at /admin in server.js)
const router = require('express').Router();
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const db = require('../config/database');
const { requireAdmin, verifyCsrf } = require('../middleware/auth');
const { today, validDate, mealPrice, token } = require('../utils/helpers');

// Wallet balance of a student (credits - debits).
// "conn" is either the normal pool or a connection that is inside a transaction.
async function getBalance(id, conn = db) {
  const [[r]] = await conn.execute(
    "SELECT COALESCE(SUM(CASE WHEN transaction_type='credit' THEN amount ELSE -amount END),0) balance FROM wallet_transactions WHERE student_id=?",
    [id]
  );
  return Number(r.balance || 0);
}

/* ---------------------------------------------------------------
   Login / logout (public)
---------------------------------------------------------------- */

router.get('/login', (req, res) => res.render('admin/login', { error: null }));

router.post('/login', verifyCsrf, async (req, res, next) => {
  try {
    const [rows] = await db.execute(
      'SELECT id,name,username,password_hash FROM admins WHERE username=? LIMIT 1',
      [(req.body.username || '').trim()]
    );
    const adminRow = rows[0];

    // $2y$ (PHP) -> $2b$ so bcryptjs can read the old hashes
    const hash = adminRow?.password_hash?.replace('$2y$', '$2b$');

    // compare with a dummy hash when the username does not exist (same timing either way)
    if (!adminRow || !await bcrypt.compare(req.body.password || '', hash || '$2b$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalid')) {
      return res.status(401).render('admin/login', { error: 'Invalid username or password.' });
    }

    // fresh session id after login
    req.session.regenerate(err => {
      if (err) return next(err);
      req.session.adminId = adminRow.id;
      req.session.admin = { id: adminRow.id, name: adminRow.name };
      res.redirect('/admin/dashboard');
    });
  } catch (e) {
    next(e);
  }
});

router.get('/logout', (req, res) => req.session.destroy(() => res.redirect('/')));

/* ---------------------------------------------------------------
   Everything below needs an admin login
---------------------------------------------------------------- */
router.use(requireAdmin);

// ---------- Dashboard ----------
router.get('/dashboard', async (req, res, next) => {
  try {
    // numbers for the cards at the top
    const [[students]] = await db.query('SELECT COUNT(*) total FROM students');
    const [[meals]] = await db.query('SELECT COUNT(*) total FROM meals');
    const [[complaints]] = await db.query("SELECT COUNT(*) total FROM complaints WHERE status='pending'");
    const [[leaves]] = await db.query("SELECT COUNT(*) total FROM leave_applications WHERE status='pending'");

    // latest 8 attendance records
    const [recent] = await db.query(
      'SELECT a.attendance_date,a.status,s.roll_no,s.name,m.meal_name FROM attendance a JOIN students s ON s.id=a.student_id JOIN meals m ON m.id=a.meal_id ORDER BY a.attendance_date DESC,a.id DESC LIMIT 8'
    );

    res.render('admin/dashboard', {
      stats: { students: students.total, meals: meals.total, complaints: complaints.total, leaves: leaves.total },
      recent
    });
  } catch (e) {
    next(e);
  }
});

// ---------- Students ----------
router.get('/students', async (req, res, next) => {
  try {
    const [rows] = await db.query('SELECT id,roll_no,name,email,phone,room_no,created_at,is_active FROM students ORDER BY name');
    res.render('admin/students', { rows });
  } catch (e) {
    next(e);
  }
});

// One route handles add / activate / deactivate / delete, the "action" field tells which one
router.post('/students', verifyCsrf, async (req, res, next) => {
  try {
    const { action, id, roll_no, name, email, phone, room_no, password } = req.body;

    if (action === 'add') {
      if (!roll_no || !name || !password || password.length < 8) {
        throw new Error('Roll number, name and password (minimum 8 characters) are required.');
      }
      const hash = await bcrypt.hash(password, 12);
      await db.execute(
        'INSERT INTO students(roll_no,name,email,phone,room_no,password_hash) VALUES(?,?,?,?,?,?)',
        [roll_no, name, email || null, phone || null, room_no || null, hash]
      );
    } else if (action === 'deactivate' || action === 'activate') {
      await db.execute('UPDATE students SET is_active=? WHERE id=?', [action === 'activate' ? 1 : 0, id]);
    } else if (action === 'delete') {
      await db.execute('DELETE FROM students WHERE id=?', [id]);
    }

    req.session.flash = 'Student information updated.';
    res.redirect('/admin/students');
  } catch (e) {
    req.session.flash = e.code === 'ER_DUP_ENTRY' ? 'Roll number or email already exists.' : e.message;
    res.redirect('/admin/students');
  }
});

// ---------- Attendance (manual entry by admin) ----------
router.get('/attendance', async (req, res, next) => {
  try {
    const date = validDate(req.query.date) ? req.query.date : today();
    const [students] = await db.query('SELECT id,roll_no,name FROM students ORDER BY name');
    const [meals] = await db.query('SELECT id,meal_name FROM meals ORDER BY id');
    const [rows] = await db.execute(
      'SELECT a.*,s.roll_no,s.name,m.meal_name FROM attendance a JOIN students s ON s.id=a.student_id JOIN meals m ON m.id=a.meal_id WHERE a.attendance_date=? ORDER BY m.id,s.name',
      [date]
    );
    res.render('admin/attendance', { date, students, meals, rows });
  } catch (e) {
    next(e);
  }
});

router.post('/attendance', verifyCsrf, async (req, res) => {
  const connection = await db.getConnection();
  try {
    const { student_id, meal_id, attendance_date, status, meal_category } = req.body;

    if (!student_id || !meal_id || !validDate(attendance_date) || !['present', 'absent', 'cancelled'].includes(status) || !['normal', 'special'].includes(meal_category)) {
      throw new Error('Please select valid student, meal, date and status.');
    }

    await connection.beginTransaction();

    // lock the student row while we change the wallet
    const [[student]] = await connection.execute('SELECT id FROM students WHERE id=? FOR UPDATE', [student_id]);
    if (!student) throw new Error('Selected student does not exist.');

    const [[meal]] = await connection.execute('SELECT id,meal_name FROM meals WHERE id=?', [meal_id]);
    if (!meal) throw new Error('Selected meal does not exist.');

    const [existing] = await connection.execute(
      'SELECT id,status,meal_category FROM attendance WHERE student_id=? AND meal_id=? AND attendance_date=?',
      [student_id, meal_id, attendance_date]
    );

    if (existing.length) {
      // record already there - only update it, no extra charge
      await connection.execute('UPDATE attendance SET status=?,meal_category=? WHERE id=?', [status, meal_category, existing[0].id]);
    } else if (status === 'present') {
      // new "present" entry: charge the meal price from the wallet
      const price = await mealPrice(connection, meal_id, attendance_date, meal_category, meal.meal_name);
      const available = await getBalance(student_id, connection);
      if (available < price) throw new Error(`Insufficient wallet balance. Required ₹${price.toFixed(2)}.`);

      await connection.execute(
        "INSERT INTO attendance(student_id,meal_id,attendance_date,status,meal_category) VALUES(?,?,?,'present',?)",
        [student_id, meal_id, attendance_date, meal_category]
      );
      await connection.execute(
        "INSERT INTO wallet_transactions(student_id,transaction_type,amount,description) VALUES(?,'debit',?,?)",
        [student_id, price, `${meal.meal_name} - ${meal_category} meal`]
      );
    } else {
      // absent / cancelled - no money involved
      await connection.execute(
        'INSERT INTO attendance(student_id,meal_id,attendance_date,status,meal_category) VALUES(?,?,?,?,?)',
        [student_id, meal_id, attendance_date, status, meal_category]
      );
    }

    await connection.commit();
    req.session.flash = 'Attendance saved successfully.';
    res.redirect('/admin/attendance?date=' + attendance_date);
  } catch (e) {
    await connection.rollback();
    req.session.flash = e.message;
    res.redirect('/admin/attendance');
  } finally {
    connection.release();
  }
});

// ---------- Leave applications ----------
router.get('/leaves', async (req, res, next) => {
  try {
    const [rows] = await db.query('SELECT l.*,s.roll_no,s.name FROM leave_applications l JOIN students s ON s.id=l.student_id ORDER BY l.created_at DESC');
    res.render('admin/leaves', { rows });
  } catch (e) {
    next(e);
  }
});

router.post('/leaves', verifyCsrf, async (req, res) => {
  try {
    if (!['pending', 'approved', 'rejected'].includes(req.body.status)) throw new Error('Invalid status');
    await db.execute('UPDATE leave_applications SET status=? WHERE id=?', [req.body.status, req.body.leave_id]);
    req.session.flash = 'Leave application updated.';
  } catch (e) {
    req.session.flash = e.message;
  }
  res.redirect('/admin/leaves');
});

// ---------- Complaints ----------
router.get('/complaints', async (req, res, next) => {
  try {
    const [rows] = await db.query('SELECT c.*,s.roll_no,s.name FROM complaints c JOIN students s ON s.id=c.student_id ORDER BY c.created_at DESC');
    res.render('admin/complaints', { rows });
  } catch (e) {
    next(e);
  }
});

router.post('/complaints', verifyCsrf, async (req, res) => {
  try {
    if (!['pending', 'in_progress', 'resolved'].includes(req.body.status)) throw new Error('Invalid status');
    await db.execute('UPDATE complaints SET status=? WHERE id=?', [req.body.status, req.body.complaint_id]);
    req.session.flash = 'Complaint status updated.';
  } catch (e) {
    req.session.flash = e.message;
  }
  res.redirect('/admin/complaints');
});

// ---------- Weekly menu ----------
router.get('/menu', async (req, res, next) => {
  try {
    const date = validDate(req.query.week_start) ? req.query.week_start : today();
    const [meals] = await db.query('SELECT id,meal_name FROM meals ORDER BY id');

    // menu entries for 7 days starting from the selected date
    const [rows] = await db.execute(
      'SELECT menu.id,menu.meal_id,menu.menu_date,menu.items,menu.nutrition_info,meals.meal_name FROM menu JOIN meals ON meals.id=menu.meal_id WHERE menu.menu_date BETWEEN ? AND DATE_ADD(?,INTERVAL 6 DAY) ORDER BY menu.menu_date,meals.id',
      [date, date]
    );
    res.render('admin/menu', { meals, rows, date });
  } catch (e) {
    next(e);
  }
});

router.post('/menu', verifyCsrf, async (req, res) => {
  const connection = await db.getConnection();
  try {
    const start = req.body.week_start;
    if (!validDate(start)) throw new Error('Select a valid week start date.');

    await connection.beginTransaction();

    // each item of req.body.menu is one meal on one date
    for (const meal of (req.body.menu || [])) {
      const menuDate = meal.date;
      const menuMealId = Number(meal.meal_id);
      if (!validDate(menuDate) || !menuMealId) continue;

      // skip empty rows
      const items = (meal.items || '').trim();
      if (!items) continue;

      // insert new, or update if this meal+date already has a menu
      await connection.execute(
        'INSERT INTO menu(meal_id,menu_date,items,nutrition_info) VALUES(?,?,?,?) ON DUPLICATE KEY UPDATE items=VALUES(items),nutrition_info=VALUES(nutrition_info)',
        [menuMealId, menuDate, items, meal.nutrition_info || null]
      );
    }

    await connection.commit();
    req.session.flash = 'Menu saved successfully.';
  } catch (e) {
    await connection.rollback();
    req.session.flash = e.message;
  } finally {
    connection.release();
  }
  res.redirect('/admin/menu?week_start=' + encodeURIComponent(req.body.week_start || today()));
});

// ---------- Notices ----------
router.get('/notices', async (req, res, next) => {
  try {
    const [rows] = await db.query('SELECT * FROM notices ORDER BY created_at DESC');
    res.render('admin/notices', { rows });
  } catch (e) {
    next(e);
  }
});

// action = publish / toggle (show or hide) / delete
router.post('/notices', verifyCsrf, async (req, res) => {
  try {
    const { action, title, content, priority, expires_at, id, active } = req.body;

    if (action === 'publish') {
      if (!title?.trim() || !content?.trim() || !['normal', 'important', 'emergency'].includes(priority)) {
        throw new Error('Enter title, content and valid priority.');
      }
      await db.execute(
        'INSERT INTO notices(title,content,posted_by,priority,expires_at,is_active) VALUES(?,?,?,?,?,1)',
        [title.trim(), content.trim(), req.session.adminId, priority, expires_at || null]
      );
    } else if (action === 'toggle') {
      await db.execute('UPDATE notices SET is_active=? WHERE id=?', [Number(active) ? 1 : 0, id]);
    } else if (action === 'delete') {
      await db.execute('DELETE FROM notices WHERE id=?', [id]);
    }

    req.session.flash = 'Notice updated.';
  } catch (e) {
    req.session.flash = e.message;
  }
  res.redirect('/admin/notices');
});

// ---------- Meal categories (Breakfast, Lunch...) ----------
router.get('/meal-categories', async (req, res, next) => {
  try {
    const [rows] = await db.query('SELECT * FROM meals ORDER BY id');
    res.render('admin/meal-categories', { rows });
  } catch (e) {
    next(e);
  }
});

router.post('/meal-categories', verifyCsrf, async (req, res) => {
  try {
    const { action, id, meal_name, start_time, end_time } = req.body;

    if (action === 'add') {
      await db.execute('INSERT INTO meals(meal_name,start_time,end_time) VALUES(?,?,?)', [meal_name, start_time || null, end_time || null]);
    } else if (action === 'update') {
      await db.execute('UPDATE meals SET meal_name=?,start_time=?,end_time=? WHERE id=?', [meal_name, start_time || null, end_time || null, id]);
    } else if (action === 'delete') {
      await db.execute('DELETE FROM meals WHERE id=?', [id]);
    }

    req.session.flash = 'Meal category updated.';
  } catch (e) {
    req.session.flash = 'Could not update meal category. It may already be used elsewhere or the name may exist.';
  }
  res.redirect('/admin/meal-categories');
});

// ---------- Meal pricing ----------
router.get('/pricing', async (req, res, next) => {
  try {
    const [meals] = await db.query('SELECT id,meal_name FROM meals ORDER BY id');
    const [rows] = await db.query('SELECT p.*,m.meal_name FROM meal_pricing p JOIN meals m ON m.id=p.meal_id ORDER BY p.effective_from DESC,m.id');
    res.render('admin/pricing', { meals, rows });
  } catch (e) {
    next(e);
  }
});

router.post('/pricing', verifyCsrf, async (req, res) => {
  try {
    const { action, meal_id, price, effective_from, id } = req.body;

    if (action === 'save') {
      if (!meal_id || Number(price) < 0 || !validDate(effective_from)) throw new Error('Select meal, date and valid price.');
      // same meal + same date -> just update the price
      await db.execute(
        'INSERT INTO meal_pricing(meal_id,price,effective_from) VALUES(?,?,?) ON DUPLICATE KEY UPDATE price=VALUES(price)',
        [meal_id, price, effective_from]
      );
    } else if (action === 'delete') {
      await db.execute('DELETE FROM meal_pricing WHERE id=?', [id]);
    }

    req.session.flash = 'Pricing updated.';
  } catch (e) {
    req.session.flash = e.message;
  }
  res.redirect('/admin/pricing');
});

// ---------- Wallet ----------
router.get('/wallet', async (req, res, next) => {
  try {
    const [students] = await db.query('SELECT id,roll_no,name FROM students ORDER BY name');

    // balance of every student
    const [rows] = await db.query(
      "SELECT s.id,s.roll_no,s.name,COALESCE(SUM(CASE WHEN w.transaction_type='credit' THEN w.amount ELSE -w.amount END),0) balance FROM students s LEFT JOIN wallet_transactions w ON w.student_id=s.id GROUP BY s.id,s.roll_no,s.name ORDER BY s.name"
    );

    // last 100 transactions
    const [transactions] = await db.query(
      'SELECT w.*,s.roll_no,s.name FROM wallet_transactions w JOIN students s ON s.id=w.student_id ORDER BY w.created_at DESC LIMIT 100'
    );

    res.render('admin/wallet', { students, rows, transactions });
  } catch (e) {
    next(e);
  }
});

// Add money (credit) or take money (debit) from a student's wallet
router.post('/wallet', verifyCsrf, async (req, res) => {
  const connection = await db.getConnection();
  try {
    const sid = Number(req.body.student_id);
    const amount = Number(req.body.amount);
    const type = req.body.transaction_type;

    if (!sid || !(amount > 0) || !['credit', 'debit'].includes(type)) {
      throw new Error('Select a student and enter a valid amount and transaction type.');
    }

    await connection.beginTransaction();

    // lock the row so the balance cannot change while we are checking it
    const [[s]] = await connection.execute('SELECT id FROM students WHERE id=? FOR UPDATE', [sid]);
    if (!s) throw new Error('Student not found.');

    // a debit is not allowed to push the balance below zero
    const available = await getBalance(sid, connection);
    if (type === 'debit' && available < amount) {
      throw new Error(`Insufficient wallet balance. Available ₹${available.toFixed(2)}.`);
    }

    await connection.execute(
      'INSERT INTO wallet_transactions(student_id,transaction_type,amount,description) VALUES(?,?,?,?)',
      [sid, type, amount, req.body.description || null]
    );

    await connection.commit();
    req.session.flash = 'Wallet transaction recorded.';
  } catch (e) {
    await connection.rollback();
    req.session.flash = e.message;
  } finally {
    connection.release();
  }
  res.redirect('/admin/wallet');
});

// ---------- Guest meals ----------
router.get('/guests', async (req, res, next) => {
  try {
    const [students] = await db.query('SELECT id,roll_no,name FROM students ORDER BY name');
    const [meals] = await db.query('SELECT id,meal_name FROM meals ORDER BY id');
    const [rows] = await db.query(
      'SELECT g.*,s.roll_no,s.name host_name,m.meal_name FROM guests g JOIN students s ON s.id=g.student_id LEFT JOIN meals m ON m.id=g.meal_id ORDER BY g.created_at DESC'
    );
    res.render('admin/guests', { students, meals, rows });
  } catch (e) {
    next(e);
  }
});

// action = add / approve / reject / delete
router.post('/guests', verifyCsrf, async (req, res) => {
  const connection = await db.getConnection();
  try {
    const { action, id, guest_name, student_id, visit_date, meal_id, guest_count, meal_category, notes } = req.body;

    if (action === 'add') {
      if (!guest_name || !student_id || !validDate(visit_date) || !meal_id) throw new Error('Complete all guest fields.');
      await connection.execute(
        "INSERT INTO guests(guest_name,student_id,visit_date,meal_id,guest_count,notes,status,meal_category) VALUES(?,?,?,?,?,?,'pending',?)",
        [guest_name, student_id, visit_date, meal_id, guest_count || 1, notes || null, meal_category || 'normal']
      );
    } else if (action === 'approve') {
      // approving charges the host student's wallet, so it all runs inside a transaction
      await connection.beginTransaction();

      const [[guest]] = await connection.execute(
        'SELECT g.*,m.meal_name FROM guests g LEFT JOIN meals m ON m.id=g.meal_id WHERE g.id=? FOR UPDATE',
        [id]
      );
      // only pending requests that are not already charged can be approved
      if (!guest || guest.status !== 'pending' || guest.wallet_transaction_id) {
        throw new Error('Guest request is not available for approval.');
      }

      await connection.execute('SELECT id FROM students WHERE id=? FOR UPDATE', [guest.student_id]);

      // price = meal price x number of guests
      const price = await mealPrice(connection, guest.meal_id, guest.visit_date, guest.meal_category, guest.meal_name) * Number(guest.guest_count);
      const available = await getBalance(guest.student_id, connection);
      if (available < price) throw new Error(`Insufficient wallet balance. Required ₹${price.toFixed(2)}.`);

      const [tx] = await connection.execute(
        "INSERT INTO wallet_transactions(student_id,transaction_type,amount,description) VALUES(?,'debit',?,?)",
        [guest.student_id, price, `Guest meals: ${guest.guest_name} (${guest.guest_count})`]
      );
      await connection.execute(
        "UPDATE guests SET status='approved',charged_amount=?,wallet_transaction_id=? WHERE id=? AND wallet_transaction_id IS NULL",
        [price, tx.insertId, id]
      );

      await connection.commit();
    } else if (action === 'reject') {
      await connection.execute("UPDATE guests SET status='rejected' WHERE id=? AND status='pending' AND wallet_transaction_id IS NULL", [id]);
    } else if (action === 'delete') {
      // already charged guests can not be deleted
      await connection.execute('DELETE FROM guests WHERE id=? AND wallet_transaction_id IS NULL', [id]);
    }

    req.session.flash = 'Guest record updated.';
  } catch (e) {
    try { await connection.rollback(); } catch {}
    req.session.flash = e.message;
  } finally {
    connection.release();
  }
  res.redirect('/admin/guests');
});

// ---------- QR codes for attendance ----------
router.get('/qr-codes', async (req, res, next) => {
  try {
    const [meals] = await db.query('SELECT id,meal_name FROM meals ORDER BY id');

    // QR codes that are still valid
    const [active] = await db.query(
      'SELECT q.id,q.meal_category,q.expires_at,m.meal_name FROM attendance_qr_sessions q JOIN meals m ON m.id=q.meal_id WHERE q.expires_at>UTC_TIMESTAMP() ORDER BY q.created_at DESC LIMIT 10'
    );
    res.render('admin/qr-codes', { meals, active, qrData: null });
  } catch (e) {
    next(e);
  }
});

// Generate a new QR code for a meal (valid for 3 hours)
router.post('/qr-codes', verifyCsrf, async (req, res, next) => {
  try {
    const mealId = Number(req.body.meal_id);
    const category = req.body.meal_category || 'normal';

    const [[meal]] = await db.execute('SELECT id,meal_name FROM meals WHERE id=?', [mealId]);

    // breakfast has no special category
    if (!meal || !['normal', 'special'].includes(category) || (meal.meal_name === 'Breakfast' && category !== 'normal')) {
      throw new Error('Select a valid meal and category.');
    }

    // the plain token goes into the QR image, only its hash is saved in the database
    const plain = token();
    const hash = crypto.createHash('sha256').update(plain).digest('hex');
    const expires = new Date(Date.now() + 3 * 60 * 60 * 1000);

    const [result] = await db.execute(
      'INSERT INTO attendance_qr_sessions(token_hash,meal_id,meal_category,expires_at,created_by) VALUES(?,?,?,?,?)',
      [hash, mealId, category, expires.toISOString().slice(0, 19).replace('T', ' '), req.session.adminId]
    );

    // turn the token into a QR image (base64 data url)
    const qrData = await require('qrcode').toDataURL(plain);

    // reload the lists for the page
    const [meals] = await db.query('SELECT id,meal_name FROM meals ORDER BY id');
    const [active] = await db.query(
      'SELECT q.id,q.meal_category,q.expires_at,m.meal_name FROM attendance_qr_sessions q JOIN meals m ON m.id=q.meal_id WHERE q.expires_at>UTC_TIMESTAMP() ORDER BY q.created_at DESC LIMIT 10'
    );

    res.render('admin/qr-codes', { meals, active, qrData, plain, meal, category, expires });
  } catch (e) {
    req.session.flash = e.message;
    res.redirect('/admin/qr-codes');
  }
});

// ---------- Reports ----------
router.get('/reports', async (req, res, next) => {
  try {
    // ?date=YYYY-MM-DD for the daily report, ?month=YYYY-MM for the monthly one (default: today / this month)
    const date = validDate(req.query.date) ? req.query.date : today();
    const month = /^\d{4}-\d{2}$/.test(req.query.month || '') ? req.query.month : today().slice(0, 7);

    // attendance summary of the selected day
    const [[summary]] = await db.execute(
      "SELECT COUNT(*) total,SUM(status='present') present_count,SUM(status='absent') absent_count,SUM(status='cancelled') cancelled_count,COUNT(DISTINCT CASE WHEN status='present' THEN student_id END) unique_present FROM attendance WHERE attendance_date=?",
      [date]
    );

    // meal wise count (normal / special) of the selected day
    const [breakdown] = await db.execute(
      "SELECT m.meal_name,SUM(CASE WHEN a.status='present' AND a.meal_category='normal' THEN 1 ELSE 0 END) normal_count,SUM(CASE WHEN a.status='present' AND a.meal_category='special' THEN 1 ELSE 0 END) special_count FROM meals m LEFT JOIN attendance a ON a.meal_id=m.id AND a.attendance_date=? GROUP BY m.id,m.meal_name ORDER BY m.id",
      [date]
    );

    // wallet credits and debits of the selected day
    const [[wallet]] = await db.execute(
      "SELECT COALESCE(SUM(CASE WHEN transaction_type='credit' THEN amount ELSE 0 END),0) credits,COALESCE(SUM(CASE WHEN transaction_type='debit' THEN amount ELSE 0 END),0) debits FROM wallet_transactions WHERE DATE(created_at)=?",
      [date]
    );

    // same wallet numbers for the whole month
    const [[monthly]] = await db.execute(
      "SELECT COALESCE(SUM(CASE WHEN transaction_type='credit' THEN amount ELSE 0 END),0) credits,COALESCE(SUM(CASE WHEN transaction_type='debit' THEN amount ELSE 0 END),0) debits FROM wallet_transactions WHERE DATE_FORMAT(created_at,'%Y-%m')=?",
      [month]
    );

    // attendance summary of the whole month
    const [[monthlyAttendance]] = await db.execute(
      "SELECT COUNT(*) total_meals,SUM(status='present') present_count,SUM(status='absent') absent_count,SUM(status='cancelled') cancelled_count,SUM(CASE WHEN status='present' AND meal_category='normal' THEN 1 ELSE 0 END) normal_count,SUM(CASE WHEN status='present' AND meal_category='special' THEN 1 ELSE 0 END) special_count FROM attendance WHERE DATE_FORMAT(attendance_date,'%Y-%m')=?",
      [month]
    );

    // overall complaint and leave numbers (not filtered by date)
    const [[complaintSummary]] = await db.execute(
      "SELECT COUNT(*) total,SUM(status='pending') pending_count,SUM(status='resolved') resolved_count FROM complaints"
    );
    const [[leaveSummary]] = await db.execute(
      "SELECT COUNT(*) total,SUM(status='pending') pending_count,SUM(status='approved') approved_count FROM leave_applications"
    );

    res.render('admin/reports', { date, month, summary, breakdown, wallet, monthly, monthlyAttendance, complaintSummary, leaveSummary });
  } catch (e) {
    next(e);
  }
});

module.exports = router;
