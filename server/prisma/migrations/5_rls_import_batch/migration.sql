-- Enable Row-Level Security on ImportBatch so it is not reachable through the
-- public Supabase (PostgREST) API. The app connects as the table owner, which
-- bypasses RLS, so no policy is needed for the app to keep working — this only
-- locks out the anonymous/public API. Same pattern as WhatsAppAuth (migration 2).
-- Idempotent: ENABLE ROW LEVEL SECURITY is a no-op if already enabled.
ALTER TABLE "ImportBatch" ENABLE ROW LEVEL SECURITY;
