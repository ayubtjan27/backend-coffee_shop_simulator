-- Apply to the dedicated roleplay database after sql/roleplay.sql.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$ BEGIN
    IF current_database() <> 'roleplay' THEN
        RAISE EXCEPTION 'Connect to the roleplay database before running this migration';
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS roleplay.cloud_accounts (
    player_id uuid PRIMARY KEY REFERENCES roleplay.players(id) ON DELETE CASCADE,
    username text UNIQUE NOT NULL CHECK (username ~ '^[a-z0-9_]{3,24}$'),
    pairing_hash text CHECK (pairing_hash ~ '^[a-f0-9]{64}$'),
    pairing_expires timestamptz,
    backup jsonb,
    last_sync timestamptz
);

ALTER TABLE roleplay.players
    ADD COLUMN IF NOT EXISTS username text CHECK (username ~ '^[a-z0-9_]{3,24}$');

UPDATE roleplay.players p
SET username = a.username
FROM roleplay.cloud_accounts a
WHERE a.player_id = p.id AND p.username IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS players_username_unique
    ON roleplay.players(username) WHERE username IS NOT NULL;

CREATE TABLE IF NOT EXISTS roleplay.cloud_devices (
    token_hash text PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
    player_id uuid NOT NULL REFERENCES roleplay.cloud_accounts(player_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS roleplay.cloud_player_extensions (
    player_id uuid PRIMARY KEY REFERENCES roleplay.players(id) ON DELETE CASCADE,
    clock_minute integer CHECK (clock_minute >= 0 AND clock_minute < 1440),
    equipment jsonb
);

ALTER TABLE roleplay.cloud_player_extensions ADD COLUMN IF NOT EXISTS job_state jsonb;

COMMIT;
