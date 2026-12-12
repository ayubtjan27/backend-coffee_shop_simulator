-- Run in game_db. The key is the authenticated player UUID from roleplay.players.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$ BEGIN
    IF current_database() <> 'game_db' THEN
        RAISE EXCEPTION 'Connect to game_db before running this migration';
    END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS roleplay_cafe;
REVOKE ALL ON SCHEMA roleplay_cafe FROM PUBLIC;

CREATE TABLE IF NOT EXISTS roleplay_cafe.profiles (
    roleplay_player_id uuid PRIMARY KEY,
    revision integer NOT NULL CHECK (revision > 0),
    progress jsonb NOT NULL CHECK (jsonb_typeof(progress) = 'object'),
    updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE roleplay_cafe.profiles FROM PUBLIC;

ALTER TABLE roleplay_cafe.profiles
    ADD COLUMN IF NOT EXISTS username text CHECK (username ~ '^[a-z0-9_]{3,24}$');

CREATE TABLE IF NOT EXISTS roleplay_cafe.public_profiles (
    roleplay_player_id uuid PRIMARY KEY REFERENCES roleplay_cafe.profiles(roleplay_player_id),
    player_biodata_id integer NOT NULL UNIQUE REFERENCES public.player_biodata(id),
    biodata_id integer NOT NULL UNIQUE REFERENCES public.biodata(id)
);
REVOKE ALL ON TABLE roleplay_cafe.public_profiles FROM PUBLIC;

CREATE OR REPLACE FUNCTION roleplay_cafe.update_public_profiles() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
    mirrored roleplay_cafe.public_profiles%ROWTYPE;
    cafe_category integer;
    display_business text := 'Coffee Shop ' || NEW.username;
    stats jsonb := NEW.progress;
    rupiah bigint := (NEW.progress->>'cash')::bigint;
BEGIN
    IF NEW.username IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT * INTO mirrored FROM roleplay_cafe.public_profiles
        WHERE roleplay_player_id = NEW.roleplay_player_id;
    IF NOT FOUND THEN
        SELECT id INTO STRICT cafe_category FROM public.game_categories WHERE code = 'coffee_shop';
        INSERT INTO public.player_biodata (game_category_id, avatar_name, business_name)
            VALUES (cafe_category, NEW.username, display_business) RETURNING id INTO mirrored.player_biodata_id;
        INSERT INTO public.biodata (game_category_id, player_code, display_name, business_name)
            VALUES (cafe_category, 'RPG_' || replace(NEW.roleplay_player_id::text, '-', ''), NEW.username, display_business)
            RETURNING id INTO mirrored.biodata_id;
        INSERT INTO roleplay_cafe.public_profiles (roleplay_player_id, player_biodata_id, biodata_id)
            VALUES (NEW.roleplay_player_id, mirrored.player_biodata_id, mirrored.biodata_id);
    END IF;

    UPDATE public.player_biodata SET
        avatar_name = NEW.username, level = (stats->>'player_level')::integer,
        cash = rupiah, reputation = (stats->>'reputation')::integer, updated_at = now()
        WHERE id = mirrored.player_biodata_id;
    UPDATE public.biodata SET
        display_name = NEW.username, level = (stats->>'player_level')::integer, exp = (stats->>'player_exp')::integer,
        cash = rupiah, reputation = (stats->>'reputation')::integer, updated_at = now()
        WHERE id = mirrored.biodata_id;
    INSERT INTO public.coffee_shop_profiles (
        biodata_id, player_exp, business_exp, gross_revenue, total_buyers, cups_sold, reputation,
        business_level, player_level, balance, day_count, stamina, max_stamina
    ) VALUES (
        mirrored.biodata_id, (stats->>'player_exp')::integer, (stats->>'business_exp')::integer,
        (stats->>'gross_revenue')::numeric, (stats->>'total_buyers')::integer, (stats->>'cups_sold')::integer,
        (stats->>'reputation')::integer, (stats->>'business_level')::integer, (stats->>'player_level')::integer,
        rupiah, (stats->>'day_count')::integer, (stats->>'stamina')::integer, (stats->>'max_stamina')::integer
    ) ON CONFLICT (biodata_id) DO UPDATE SET
        player_exp = EXCLUDED.player_exp, business_exp = EXCLUDED.business_exp, gross_revenue = EXCLUDED.gross_revenue,
        total_buyers = EXCLUDED.total_buyers, cups_sold = EXCLUDED.cups_sold, reputation = EXCLUDED.reputation,
        business_level = EXCLUDED.business_level, player_level = EXCLUDED.player_level, balance = EXCLUDED.balance,
        day_count = EXCLUDED.day_count, stamina = EXCLUDED.stamina, max_stamina = EXCLUDED.max_stamina, updated_at = now();

    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS update_roleplay_public_profiles ON roleplay_cafe.profiles;
CREATE TRIGGER update_roleplay_public_profiles
    AFTER INSERT OR UPDATE OF progress, username ON roleplay_cafe.profiles
    FOR EACH ROW EXECUTE FUNCTION roleplay_cafe.update_public_profiles();

COMMIT;
