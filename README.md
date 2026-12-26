# Smart Mess Management System

A web-based solution designed to digitize and simplify college mess operations through centralized management, QR-based meal attendance, student wallet management and automated record keeping.

## Overview

The **Smart Mess Management System** is designed to make college mess operations more efficient, transparent and organized. It provides separate interfaces for students and administrators to manage daily mess activities through a centralized platform.

The system reduces manual paperwork, simplifies attendance tracking and provides students with easy access to their mess-related information.

## Key Features

### Student Portal
- Student registration and secure login.
- Personalized student dashboard.
- Profile management.
- Daily and weekly mess menu.
- QR-based meal attendance.
- Wallet balance and transaction history.
- Meal attendance history.
- Online mess leave applications.
- Guest meal requests.
- Feedback and complaint submission.
- Notices and announcements.

### Admin Portal
- Admin authentication and dashboard.
- Student record management.
- Menu and meal pricing management.
- QR code generation for meal sessions.
- Attendance monitoring and correction.
- Student wallet and transaction management.
- Leave request approval and rejection.
- Guest meal request management.
- Feedback and complaint management.
- Notices and reports.

## Technology Stack

| Category | Technologies |
|---|---|
| Frontend | HTML, CSS, JavaScript |
| Backend | Node.js, Express.js |
| Template Engine | EJS |
| Database | MySQL |
| Database Driver | MySQL2 |
| Authentication | Express Session, bcryptjs |
| QR Generation | QRCode |
| QR Scanning | HTML5-QRCode |
| Security | Helmet, parameterized SQL queries |
| Development Tools | Visual Studio Code, Git, GitHub |

## How It Works

1. Students register and log in to their accounts.
2. Students access their dashboard to check menus, wallet balance and attendance.
3. Administrators manage menus, prices and meal sessions.
4. Administrators generate QR codes for meal attendance.
5. Students scan the active QR code to mark their attendance.
6. The server validates the attendance request and processes the applicable wallet deduction.
7. Attendance and transaction records are stored in the database.
8. Students and administrators can access their respective records.

## Project Structure

```text
Smart-Mess-Management-System/
│
├── admin/
├── student/
├── public/
│   ├── css/
│   ├── js/
│   └── images/
│
├── views/
├── routes/
├── config/
├── middleware/
├── database/
│
├── server.js
├── package.json
├── package-lock.json
├── .env.example
├── .gitignore
└── README.md
```

*Note: Update this structure to match the actual folders and files in the repository.*

## Installation and Setup

### Prerequisites

- Node.js
- npm
- MySQL Server
- Git

### 1. Clone the repository

```bash
git clone https://github.com/YOUR-USERNAME/Smart-Mess-Management-System.git
```

### 2. Navigate to the project directory

```bash
cd Smart-Mess-Management-System
```

### 3. Install dependencies

```bash
npm install
```

### 4. Configure environment variables

Create a `.env` file in the root directory using `.env.example` as a reference.

Configure your database credentials and other required environment variables.

### 5. Configure the database

- Start your MySQL server.
- Create the required database.
- Import the provided SQL database file, if included.
- Configure the database connection.

### 6. Start the application

Run the appropriate start command defined in `package.json`.

Open the local application URL in your browser.

## Security Features

- Password hashing.
- Session-based authentication.
- Protected routes.
- Parameterized database queries.
- Server-side input validation.
- QR session validation and expiry.

## Future Enhancements

- Online payment gateway integration.
- Dedicated Android and iOS application.
- AI-based food demand prediction.
- Smart food waste monitoring.
- Advanced analytics and reporting.
- Automated email and SMS notifications.
- Multi-language support.
- Cloud deployment and scalability.

## Contributors

- **Saurabhpati Tripathi**
- **Anya Yadav**
- **Khushi Yadav**

## Project Information

**Project Type:** Mini Project

**Department:** Computer Science and Engineering

**Institute:** Institute of Engineering and Technology (IET), Lucknow

**Academic Year:** [Add your academic year]

## License

This project is developed for academic and educational purposes.

---

**Smart Mess Management System — Manage Mess, Smarter!**
