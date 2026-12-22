# DABMS — Doctor Appointment Booking & Management System

A full-stack web app built with React, Express, Node.js and Supabase that lets patients book appointments with doctors, doctors manage their schedules, and admins keep an eye on everything.

---

## Before you start

You'll need accounts on these free services:

- **Supabase** — https://supabase.com (free tier, for the database)
- **Cloudinary** — https://cloudinary.com (free tier, for profile photos)

---

## Getting it running

### 1. Install dependencies

```bash
cd backend
npm install

cd ../frontend
npm install
```

### 2. Set up your environment variables

```bash
cd backend
copy .env.example .env
```

Open `.env` and fill in your real values. At minimum you need:

```env
PORT=5000
NODE_ENV=development
DATABASE_URL=postgresql://postgres.<project-ref>:<password>@<pooler-host>.pooler.supabase.com:5432/postgres
JWT_SECRET=makethisalongrandomstring
FRONTEND_URL=http://localhost:5173
```

To get `DATABASE_URL`, open your project in Supabase, click **Connect**, choose **Session pooler**, and copy the
address. Put your database password in place of `[YOUR-PASSWORD]`. Keep it in `.env` only, never in a file you commit.

The rest (Cloudinary, PayPal, Email) can be added later — the app will run without them, just without image uploads, payments, or emails.

### 3. Set up the frontend env

```bash
cd frontend
copy .env.example .env
```

```env
VITE_API_BASE_URL=http://localhost:5000/api
VITE_PAYPAL_CLIENT_ID=your_paypal_sandbox_client_id
```

### 4. Create the tables and an admin account

In a new Supabase project, open the **SQL Editor**, paste in the contents of
`backend/supabase/migrations/20261222100000_create_dabms_schema.sql`, and run it once.

Then set `ADMIN_EMAIL` and `ADMIN_PASSWORD` in `backend/.env` and run:

```bash
cd backend
node seed.js
```

In development this also adds two demo doctors.

### 5. Start both servers

**Terminal 1 — Backend:**

```bash
cd backend
npm run dev
```

**Terminal 2 — Frontend:**

```bash
cd frontend
npm run dev
```

Then open **http://localhost:5173** in your browser.

---

## What each user can do

### Patient

- Create an account and log in
- Search for doctors by name or speciality
- Pick a date and time slot and book an appointment
- Pay the consultation fee through PayPal
- Cancel an appointment if needed
- Edit their profile

### Doctor

- Log in (account is created by admin)
- Set their available dates and time slots
- Confirm, complete, or cancel appointments
- See their earnings on the dashboard
- Update their profile and professional info

### Admin

- Add new doctors to the system
- Verify or unverify doctor accounts
- Enable or disable any user
- Cancel any appointment
- See revenue stats and recent activity on the dashboard

---

## Tech stack

| Part          | Technology                                    |
| ------------- | --------------------------------------------- |
| Frontend      | React 18, Vite, Tailwind CSS, React Router v6 |
| Backend       | Node.js, Express.js                           |
| Database      | Supabase (Postgres)                           |
| Auth          | JWT + bcryptjs                                |
| Image storage | Cloudinary                                    |


---

## A few things to know

- Node.js v18 or later is required (the project uses native `fetch`)
- Doctor accounts can only be created by an admin — they can't self-register
