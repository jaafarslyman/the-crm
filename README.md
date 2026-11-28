# Personal CRM

A small personal CRM for cold-email outreach: a spreadsheet-style leads table backed by Supabase, with your own columns, single and bulk lead entry, and drag-to-reorder rows.

## Stack

- Next.js 16 (App Router) + React 19 + TypeScript
- Tailwind CSS 4 and shadcn-style UI primitives in `components/_ui`
- Supabase (Postgres + Auth) with row-level security
- Motion for row reordering; papaparse-free CSV parsing in `lib/csv.ts`

## Setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Create a Supabase project, then run [`supabase/schema.sql`](supabase/schema.sql) in the SQL editor. It creates the `lead_columns` and `leads` tables, indexes, RLS policies, the `delete_lead_column` function, and the table grants the `authenticated` role needs.

3. Add a user under Supabase → Authentication → Users (email + password). There is no public sign-up; accounts are created by you.

4. Copy `.env.example` to `.env.local` and fill in your project values:

   ```
   NEXT_PUBLIC_SUPABASE_URL=https://<project>.supabase.co
   NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
   ```

5. Run the app:

   ```bash
   npm run dev
   ```

   `/` redirects to `/leads`, which requires a signed-in session.

## How it works

- `lead_columns` holds the table headers, each with a `name`, an `is_required` flag and a `position`.
- `leads` stores one row per lead; its `values` JSON object is keyed by column id.
- Columns and rows are scoped to `auth.uid()` by RLS, so each account only sees its own data.
- Bulk entry accepts a CSV file, pasted CSV text, or a Google Drive share link (fetched and parsed client-side). Columns are matched by header name, and the required ones are validated.

## Scripts

| Script            | What it does             |
| ----------------- | ------------------------ |
| `npm run dev`     | Start the dev server     |
| `npm run build`   | Production build         |
| `npm run start`   | Serve the production build |
| `npm run lint`    | ESLint                   |
