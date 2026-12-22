-- DABMS tables. They live in their own "dabms" schema, which Supabase does not publish
-- through its Data API, and row level security is on with no policies. So only the backend
-- (which connects as the table owner) can read or change anything here.
create schema dabms;
revoke all on schema dabms from public;

create table dabms.users (
  id                    uuid primary key default gen_random_uuid(),
  name                  text not null check (char_length(name) between 2 and 50),
  email                 text not null check (email = lower(email)),
  password_hash         text not null,
  role                  text not null default 'patient' check (role in ('patient', 'doctor', 'admin')),
  phone                 text,
  gender                text not null default '' check (gender in ('Male', 'Female', 'Other', '')),
  dob                   date,
  address_line1         text not null default '',
  address_line2         text not null default '',
  profile_image         text not null default '',
  is_active             boolean not null default true,
  reset_password_token  text,
  reset_password_expire timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint users_email_key unique (email)
);
create index users_role_created_at_idx on dabms.users (role, created_at desc);
create index users_reset_password_token_idx on dabms.users (reset_password_token)
  where reset_password_token is not null;

create table dabms.doctors (
  id                     uuid primary key default gen_random_uuid(),
  user_id                uuid not null references dabms.users (id) on delete restrict,
  speciality             text not null check (speciality <> ''),
  degree                 text not null check (degree <> ''),
  experience             numeric(5, 2) not null check (experience >= 0),
  about                  text check (char_length(about) <= 1000),
  fees                   numeric(10, 2) not null check (fees >= 0),
  address_line1          text not null default '',
  address_line2          text not null default '',
  available              boolean not null default true,
  is_verified            boolean not null default false,
  total_earnings         numeric(12, 2) not null default 0,
  completed_appointments integer not null default 0,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  constraint doctors_user_id_key unique (user_id)
);
create index doctors_created_at_idx on dabms.doctors (created_at desc);

create table dabms.doctor_slots (
  id         uuid primary key default gen_random_uuid(),
  doctor_id  uuid not null references dabms.doctors (id) on delete cascade,
  slot_date  date not null,
  start_time time not null,
  end_time   time not null,
  is_booked  boolean not null default false,
  check (end_time > start_time),
  constraint doctor_slots_unique_start unique (doctor_id, slot_date, start_time)
);

create table dabms.appointments (
  id              uuid primary key default gen_random_uuid(),
  patient_id      uuid not null references dabms.users (id) on delete restrict,
  doctor_id       uuid not null references dabms.doctors (id) on delete restrict,
  slot_date       date not null,
  slot_time       time not null,
  status          text not null default 'pending'
                  check (status in ('pending', 'confirmed', 'completed', 'cancelled')),
  amount          numeric(10, 2) not null check (amount >= 0),
  payment_status  text not null default 'pending' check (payment_status in ('pending', 'paid', 'refunded')),
  payment_method  text not null default '',
  transaction_id  text not null default '',
  paypal_order_id text not null default '',
  paid_at         timestamptz,
  notes           text not null default '' check (char_length(notes) <= 500),
  cancel_reason   text,
  cancelled_by    text not null default '' check (cancelled_by in ('patient', 'doctor', 'admin', '')),
  -- copies of the patient's and doctor's details as they were when the visit was booked
  patient_data    jsonb not null default '{}',
  doctor_data     jsonb not null default '{}',
  is_read         boolean not null default false,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index appointments_patient_idx on dabms.appointments (patient_id, created_at desc);
create index appointments_doctor_idx  on dabms.appointments (doctor_id, slot_date desc);
create index appointments_status_idx  on dabms.appointments (status, created_at desc);
create index appointments_created_at_idx on dabms.appointments (created_at desc);
-- the database itself refuses two live bookings for the same doctor and time
create unique index appointments_one_live_booking on dabms.appointments (doctor_id, slot_date, slot_time)
  where status in ('pending', 'confirmed');

create function dabms.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
create trigger users_touch before update on dabms.users
  for each row execute function dabms.touch_updated_at();
create trigger doctors_touch before update on dabms.doctors
  for each row execute function dabms.touch_updated_at();
create trigger appointments_touch before update on dabms.appointments
  for each row execute function dabms.touch_updated_at();

alter table dabms.users        enable row level security;
alter table dabms.doctors      enable row level security;
alter table dabms.doctor_slots enable row level security;
alter table dabms.appointments enable row level security;
