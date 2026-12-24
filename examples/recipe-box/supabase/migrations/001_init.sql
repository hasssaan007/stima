create table profiles (
  id uuid primary key references auth.users,
  paid boolean default false
);
alter table profiles enable row level security;
create policy "own profile" on profiles for select using (auth.uid() = id);

-- Gap: no row level security on this table.
create table recipes (
  id bigint generated always as identity primary key,
  owner uuid references auth.users,
  title text,
  body text
);
