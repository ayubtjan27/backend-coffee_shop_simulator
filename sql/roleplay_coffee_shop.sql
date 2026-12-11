-- Run in game_db. The key is the authenticated player UUID from roleplay.players.
BEGIN;

CREATE SCHEMA IF NOT EXISTS roleplay_cafe;
REVOKE ALL ON SCHEMA roleplay_cafe FROM PUBLIC;

CREATE TABLE IF NOT EXISTS roleplay_cafe.profiles (
    roleplay_player_id uuid PRIMARY KEY,
    revision integer NOT NULL CHECK (revision > 0),
    progress jsonb NOT NULL CHECK (jsonb_typeof(progress) = 'object'),
    updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE roleplay_cafe.profiles FROM PUBLIC;

COMMIT;
