-- Apply to the roleplay database after roleplay.sql, roleplay_cloud.sql, and roleplay_character.sql.
-- Stores all 32 character attributes, 7-tab inventory items, 10 equipment slots,
-- 13 costume visual slots (with Eye visibility), 5 physical holster slots (with Eye visibility),
-- and Quick-Bag pins per player in schema roleplay.

BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$ BEGIN
    IF current_database() <> 'roleplay' THEN
        RAISE EXCEPTION 'Connect to the roleplay database before running this migration';
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS roleplay.player_attributes (
    player_id               uuid PRIMARY KEY REFERENCES roleplay.players(id) ON DELETE CASCADE,
    avatar_id               text NOT NULL DEFAULT 'ayub_tjan',
    character_name          text NOT NULL DEFAULT 'Ayub Tjan',

    -- 32 Character Attributes
    kecepatan_gerak         double precision NOT NULL DEFAULT 100.0,
    movement_spd            double precision NOT NULL DEFAULT 100.0,
    kekuatan                double precision NOT NULL DEFAULT 50.0,
    massa_otot              double precision NOT NULL DEFAULT 48.0,
    berat_badan             double precision NOT NULL DEFAULT 68.0,
    tinggi_badan            double precision NOT NULL DEFAULT 173.0,
    stamina                 double precision NOT NULL DEFAULT 100.0,
    recovery                double precision NOT NULL DEFAULT 100.0,
    daya_tahan_tubuh        double precision NOT NULL DEFAULT 80.0,
    hp                      double precision NOT NULL DEFAULT 100.0,
    mana                    double precision NOT NULL DEFAULT 50.0,
    rasa_lapar              double precision NOT NULL DEFAULT 100.0,
    rasa_haus               double precision NOT NULL DEFAULT 100.0,
    rasa_kantuk             double precision NOT NULL DEFAULT 100.0,
    exp                     double precision NOT NULL DEFAULT 0.0,
    skill_exp               double precision NOT NULL DEFAULT 0.0,
    knowledge_exp           double precision NOT NULL DEFAULT 0.0,
    pertahanan_fisik        double precision NOT NULL DEFAULT 20.0,
    pertahanan_sihir        double precision NOT NULL DEFAULT 15.0,
    kecerdasan              double precision NOT NULL DEFAULT 60.0,
    mentalitas              double precision NOT NULL DEFAULT 65.0,
    kebaikan                double precision NOT NULL DEFAULT 70.0,
    kejahatan               double precision NOT NULL DEFAULT 0.0,
    kemampuan_menembak      double precision NOT NULL DEFAULT 25.0,
    kemampuan_pedang        double precision NOT NULL DEFAULT 20.0,
    kemampuan_alat          double precision NOT NULL DEFAULT 30.0,
    kemampuan_teknologi     double precision NOT NULL DEFAULT 35.0,
    kemampuan_rohani        double precision NOT NULL DEFAULT 40.0,
    pengalaman_bisnis       double precision NOT NULL DEFAULT 15.0,
    pengalaman_berjualan    double precision NOT NULL DEFAULT 20.0,
    kemampuan_strategi      double precision NOT NULL DEFAULT 25.0,
    kemampuan_taktik        double precision NOT NULL DEFAULT 25.0,

    created_at              timestamptz NOT NULL DEFAULT now(),
    updated_at              timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS roleplay.player_inventory_items (
    player_id               uuid NOT NULL REFERENCES roleplay.players(id) ON DELETE CASCADE,
    item_id                 text NOT NULL,
    tab_group               text NOT NULL DEFAULT 'items',
    qty                     integer NOT NULL DEFAULT 1 CHECK (qty >= 0),
    favorite                boolean NOT NULL DEFAULT false,
    acquired_at             bigint NOT NULL DEFAULT 0,
    updated_at              timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (player_id, item_id)
);

CREATE TABLE IF NOT EXISTS roleplay.player_gear_slots (
    player_id               uuid NOT NULL REFERENCES roleplay.players(id) ON DELETE CASCADE,
    slot_kind               text NOT NULL CHECK (slot_kind IN ('equipment', 'costume', 'holster', 'quick_bag')),
    slot_key                text NOT NULL,
    item_id                 text NOT NULL DEFAULT '',
    is_visible              boolean NOT NULL DEFAULT true,
    updated_at              timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (player_id, slot_kind, slot_key)
);

CREATE INDEX IF NOT EXISTS idx_rp_inv_items_player_tab
    ON roleplay.player_inventory_items (player_id, tab_group);
CREATE INDEX IF NOT EXISTS idx_rp_gear_slots_player_kind
    ON roleplay.player_gear_slots (player_id, slot_kind);
CREATE INDEX IF NOT EXISTS idx_rp_attrs_updated
    ON roleplay.player_attributes (updated_at DESC);

DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'roleplay_backend') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON roleplay.player_attributes,
            roleplay.player_inventory_items, roleplay.player_gear_slots TO roleplay_backend;
    END IF;
END $$;

COMMIT;
