-- Run while connected to the dedicated Neon database roleplay.
BEGIN;

DO $$ BEGIN
    IF current_database() <> 'roleplay' THEN
        RAISE EXCEPTION 'Connect to the roleplay database before running this migration';
    END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS roleplay;
REVOKE ALL ON SCHEMA roleplay FROM PUBLIC;

CREATE TABLE IF NOT EXISTS roleplay.world_zones (
    zone_id text PRIMARY KEY,
    name text NOT NULL,
    spawn_x double precision NOT NULL,
    spawn_y double precision NOT NULL,
    spawn_z double precision NOT NULL,
    spawn_rotation_y double precision NOT NULL
);

INSERT INTO roleplay.world_zones (zone_id, name, spawn_x, spawn_y, spawn_z, spawn_rotation_y)
VALUES ('starter_hub', 'Central Hall', 0, 0.15, 0, pi()),
       ('city_district', 'Distrik Pusat', 28, 0.18, -16.85, 0),
       ('coffee_shop_district', 'Coffee Shop Simulator', 0, 0.12, 4.72, pi())
ON CONFLICT (zone_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS roleplay.jobs (
    job_code text PRIMARY KEY,
    name text NOT NULL,
    zone_id text NOT NULL REFERENCES roleplay.world_zones(zone_id)
);

INSERT INTO roleplay.jobs (job_code, name, zone_id)
VALUES ('bartender', 'Bartender / Barista', 'coffee_shop_district')
ON CONFLICT (job_code) DO NOTHING;

CREATE TABLE IF NOT EXISTS roleplay.players (
    id uuid PRIMARY KEY,
    token_hash text UNIQUE NOT NULL CHECK (token_hash ~ '^[a-f0-9]{64}$'),
    sync_revision integer NOT NULL CHECK (sync_revision > 0),
    player_level integer NOT NULL CHECK (player_level > 0),
    player_xp integer NOT NULL CHECK (player_xp >= 0),
    camera_mode text NOT NULL CHECK (camera_mode IN (
        'first_person_hands', 'second_person_back', 'third_person_follow'
    )),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS roleplay.player_job_contracts (
    player_id uuid NOT NULL REFERENCES roleplay.players(id) ON DELETE CASCADE,
    job_code text NOT NULL REFERENCES roleplay.jobs(job_code),
    signed_at timestamptz NOT NULL DEFAULT now(),
    job_level integer NOT NULL CHECK (job_level > 0),
    job_xp integer NOT NULL CHECK (job_xp >= 0),
    PRIMARY KEY (player_id, job_code)
);

CREATE TABLE IF NOT EXISTS roleplay.player_checkpoints (
    player_id uuid PRIMARY KEY REFERENCES roleplay.players(id) ON DELETE CASCADE,
    zone_id text NOT NULL REFERENCES roleplay.world_zones(zone_id),
    pos_x double precision NOT NULL,
    pos_y double precision NOT NULL,
    pos_z double precision NOT NULL,
    rotation_y double precision NOT NULL CHECK (rotation_y BETWEEN -7 AND 7),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (
        (zone_id = 'coffee_shop_district'
            AND abs(pos_x) < 80 AND abs(pos_z) < 80 AND pos_y > -1 AND pos_y < 9)
        OR
        (zone_id <> 'coffee_shop_district'
            AND abs(pos_x) <= 598 AND abs(pos_z) <= 598 AND pos_y > -1 AND pos_y < 30)
    )
);

COMMIT;
