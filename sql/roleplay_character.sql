-- Apply to the roleplay database after roleplay.sql and roleplay_cloud.sql.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$ BEGIN
    IF current_database() <> 'roleplay' THEN
        RAISE EXCEPTION 'Connect to the roleplay database before running this migration';
    END IF;
END $$;

CREATE SEQUENCE IF NOT EXISTS roleplay.character_revision_seq AS integer;

CREATE TABLE IF NOT EXISTS roleplay.character_profiles (
    player_id uuid PRIMARY KEY REFERENCES roleplay.cloud_accounts(player_id) ON DELETE CASCADE,
    gender text NOT NULL CHECK (gender IN ('male', 'female', 'other')),
    age smallint NOT NULL CHECK (age BETWEEN 18 AND 120),
    religion text NOT NULL CHECK (religion IN ('islam', 'protestant', 'catholic', 'hindu', 'buddhist', 'confucian', 'other', 'none')),
    revision integer NOT NULL DEFAULT nextval('roleplay.character_revision_seq') CHECK (revision > 0)
);

CREATE TABLE IF NOT EXISTS roleplay.google_identities (
    player_id uuid PRIMARY KEY REFERENCES roleplay.cloud_accounts(player_id) ON DELETE CASCADE,
    google_sub text UNIQUE NOT NULL,
    email text NOT NULL
);

CREATE TABLE IF NOT EXISTS roleplay.google_signins (
    id uuid PRIMARY KEY,
    state_hash text UNIQUE NOT NULL,
    source_hash text NOT NULL,
    session_hash text NOT NULL,
    verifier text,
    google_sub text,
    email text,
    failed boolean NOT NULL DEFAULT false,
    expires_at timestamptz NOT NULL DEFAULT (now() + interval '5 minutes')
);

CREATE INDEX IF NOT EXISTS google_signins_expiry ON roleplay.google_signins(expires_at);

DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'roleplay_backend') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON roleplay.character_profiles,
            roleplay.google_identities, roleplay.google_signins TO roleplay_backend;
        GRANT USAGE ON SEQUENCE roleplay.character_revision_seq TO roleplay_backend;
    END IF;
END $$;

COMMIT;
