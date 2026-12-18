-- Centralized Global Avatar Registry & Venue Distribution (Neon DB: roleplay)
-- Manages all Roleplay NPCs across Coffee Shop and future shops/districts
-- with database-enforced unique display names (case-insensitive).

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.schemata WHERE schema_name = 'roleplay') THEN
    CREATE SCHEMA roleplay;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS roleplay.global_avatars (
  avatar_code TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  avatar_group TEXT NOT NULL DEFAULT 'bekasi_citizen',
  gender TEXT NOT NULL DEFAULT 'male',
  age INTEGER NOT NULL DEFAULT 25,
  area TEXT NOT NULL DEFAULT 'bekasi',
  category TEXT NOT NULL DEFAULT 'CAFE',
  glb_path TEXT NOT NULL DEFAULT '',
  height_m NUMERIC(4, 2) NOT NULL DEFAULT 1.66,
  footwear TEXT NOT NULL DEFAULT 'shoes',
  visual_seed INTEGER NOT NULL DEFAULT 1001,
  appearance_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS global_avatars_display_name_lower_idx
  ON roleplay.global_avatars (LOWER(display_name));

CREATE TABLE IF NOT EXISTS roleplay.avatar_venue_assignments (
  id BIGSERIAL PRIMARY KEY,
  avatar_code TEXT NOT NULL REFERENCES roleplay.global_avatars (avatar_code) ON DELETE CASCADE,
  venue_code TEXT NOT NULL,
  role_in_venue TEXT NOT NULL DEFAULT 'visitor',
  spawn_weight SMALLINT NOT NULL DEFAULT 100,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (avatar_code, venue_code, role_in_venue)
);

CREATE INDEX IF NOT EXISTS avatar_venue_assignments_venue_idx
  ON roleplay.avatar_venue_assignments (venue_code, enabled);

INSERT INTO roleplay.global_avatars
  (avatar_code, display_name, avatar_group, gender, age, area, category, glb_path, height_m, footwear, visual_seed)
VALUES
  ('npc_01_fajar', 'Fajar', 'bekasi_citizen', 'male', 22, 'bekasi_utara', 'CAFE', '', 1.72, 'shoes', 1001),
  ('npc_02_rina', 'Rina', 'bekasi_citizen', 'female', 19, 'babelan', 'CAFE', '', 1.60, 'shoes', 1098),
  ('npc_03_pak_jatmiko', 'Pak Jatmiko', 'bekasi_citizen', 'male', 52, 'bekasi_timur', 'BUILDING', '', 1.68, 'sandals', 1195),
  ('npc_04_bagas', 'Bagas', 'bekasi_citizen', 'male', 28, 'bekasi_barat', 'MOTOR', 'res://avatar/bekasi_npcs/npc_04_bagas_28_bekasibarat_motor.glb', 1.70, 'shoes', 1292),
  ('npc_05_bu_warsih', 'Bu Warsih', 'bekasi_citizen', 'female', 48, 'babelan', 'BUILDING', '', 1.56, 'sandals', 1389),
  ('npc_06_eka', 'Eka', 'bekasi_citizen', 'male', 16, 'bekasi_utara', 'STREET', 'res://avatar/bekasi_npcs/npc_06_eka_16_bekasiutara_street.glb', 1.65, 'shoes', 1486),
  ('npc_07_siti', 'Siti', 'bekasi_citizen', 'female', 20, 'babelan', 'CAFE', '', 1.59, 'shoes', 1583),
  ('npc_08_dika', 'Dika', 'bekasi_citizen', 'male', 24, 'bekasi_timur', 'CAFE', 'res://avatar/bekasi_npcs/npc_08_dika_24_bekasitimur_cafe.glb', 1.73, 'shoes', 1680),
  ('npc_09_amel', 'Amel', 'bekasi_citizen', 'female', 21, 'bekasi_barat', 'CAFE', '', 1.61, 'shoes', 1777),
  ('npc_10_pak_slamet', 'Pak Slamet', 'bekasi_citizen', 'male', 58, 'bekasi_utara', 'STREET', '', 1.65, 'sandals', 1874),
  ('npc_11_ningsih', 'Ningsih', 'bekasi_citizen', 'female', 35, 'babelan', 'BUILDING', '', 1.58, 'sandals', 1971),
  ('npc_12_aris', 'Aris', 'bekasi_citizen', 'male', 31, 'bekasi_timur', 'STREET', '', 1.71, 'shoes', 2068),
  ('npc_13_ryan', 'Ryan', 'bekasi_citizen', 'male', 17, 'bekasi_utara', 'STREET', '', 1.67, 'shoes', 2165),
  ('npc_14_bu_fatimah', 'Bu Fatimah', 'bekasi_citizen', 'female', 54, 'bekasi_barat', 'BUILDING', 'res://avatar/bekasi_npcs/npc_14_bu_fatimah_54_bekasibarat_building.glb', 1.55, 'sandals', 2262),
  ('npc_15_reza', 'Reza', 'bekasi_citizen', 'male', 26, 'babelan', 'MOTOR', '', 1.72, 'shoes', 2359),
  ('npc_16_chintya', 'Chintya', 'bekasi_citizen', 'female', 22, 'bekasi_timur', 'CAFE', '', 1.62, 'shoes', 2456),
  ('npc_17_hendra', 'Hendra', 'bekasi_citizen', 'male', 33, 'bekasi_utara', 'BUILDING', '', 1.70, 'shoes', 2553),
  ('npc_18_pak_budi', 'Pak Budi', 'bekasi_citizen', 'male', 45, 'bekasi_barat', 'BUILDING', '', 1.69, 'sandals', 2650),
  ('npc_19_putri', 'Putri', 'bekasi_citizen', 'female', 18, 'babelan', 'STREET', '', 1.58, 'shoes', 2747),
  ('npc_20_indra', 'Indra', 'bekasi_citizen', 'male', 29, 'bekasi_timur', 'MOTOR', '', 1.71, 'shoes', 2844),
  ('npc_21_bu_lina', 'Bu Lina', 'bekasi_citizen', 'female', 42, 'bekasi_utara', 'BUILDING', '', 1.57, 'shoes', 2941),
  ('npc_22_gerry', 'Gerry', 'bekasi_citizen', 'male', 23, 'bekasi_barat', 'CAFE', '', 1.74, 'shoes', 3038),
  ('npc_23_dewi', 'Dewi', 'bekasi_citizen', 'female', 25, 'bekasi_timur', 'BUILDING', '', 1.60, 'shoes', 3135),
  ('npc_24_pak_kusnadi', 'Pak Kusnadi', 'bekasi_citizen', 'male', 61, 'babelan', 'STREET', '', 1.64, 'sandals', 3232),
  ('npc_25_aldi', 'Aldi', 'bekasi_citizen', 'male', 15, 'bekasi_utara', 'STREET', '', 1.63, 'shoes', 3329),
  ('npc_26_maya', 'Maya', 'bekasi_citizen', 'female', 27, 'bekasi_barat', 'CAFE', '', 1.62, 'shoes', 3426),
  ('npc_27_dimas', 'Dimas', 'bekasi_citizen', 'male', 15, 'bekasi_utara', 'STREET', '', 1.61, 'shoes', 3523),
  ('npc_28_kevin', 'Kevin', 'bekasi_citizen', 'male', 24, 'bekasi_barat', 'STREET', '', 1.72, 'shoes', 3620),
  ('npc_29_rangga', 'Rangga', 'bekasi_citizen', 'male', 28, 'bekasi_timur', 'BUILDING', '', 1.72, 'shoes', 3717),
  ('npc_30_tiara', 'Tiara', 'bekasi_citizen', 'female', 27, 'bekasi_barat', 'BUILDING', '', 1.61, 'shoes', 3814),
  ('npc_31_budi_santoso', 'Budi Santoso', 'bekasi_citizen', 'male', 34, 'bekasi_timur', 'BUILDING', '', 1.70, 'shoes', 3911),
  ('npc_32_bu_linda', 'Bu Linda', 'bekasi_citizen', 'female', 31, 'babelan', 'BUILDING', '', 1.59, 'shoes', 4008),
  ('npc_33_bang_rizal', 'Bang Rizal', 'bekasi_citizen', 'male', 38, 'bekasi_utara', 'STREET', '', 1.72, 'shoes', 4105),
  ('npc_34_bu_neneng', 'Bu Neneng', 'bekasi_citizen', 'female', 45, 'bekasi_utara', 'CAFE', '', 1.57, 'sandals', 4202),
  ('npc_35_pak_joko', 'Pak Joko', 'bekasi_citizen', 'male', 47, 'babelan', 'BUILDING', '', 1.67, 'sandals', 4299),
  ('npc_36_mpok_yuli', 'Mpok Yuli', 'bekasi_citizen', 'female', 42, 'bekasi_barat', 'STREET', '', 1.58, 'sandals', 4396),
  ('npc_37_kang_asep', 'Kang Asep', 'bekasi_citizen', 'male', 40, 'bekasi_timur', 'STREET', '', 1.68, 'sandals', 4493),
  ('npc_38_bu_ratih', 'Bu Ratih', 'bekasi_citizen', 'female', 48, 'bekasi_barat', 'BUILDING', '', 1.58, 'sandals', 4590),
  ('npc_39_h_rahmat', 'H. Rahmat', 'bekasi_citizen', 'male', 62, 'bekasi_timur', 'BUILDING', '', 1.66, 'sandals', 4687),
  ('npc_40_nek_aminah', 'Nek Aminah', 'bekasi_citizen', 'female', 65, 'babelan', 'CAFE', '', 1.54, 'sandals', 4784),
  ('npc_41_bu_sumiyati', 'Bu Sumiyati', 'bekasi_citizen', 'female', 55, 'bekasi_utara', 'CAFE', '', 1.56, 'sandals', 4881),
  ('npc_42_mbah_sukardi', 'Mbah Sukardi', 'bekasi_citizen', 'male', 65, 'babelan', 'STREET', '', 1.62, 'sandals', 4978),
  ('npc_43_bagus', 'Bagus', 'bekasi_citizen', 'male', 20, 'bekasi_barat', 'CAFE', '', 1.71, 'shoes', 5075),
  ('npc_44_rafi', 'Rafi', 'bekasi_citizen', 'male', 14, 'bekasi_utara', 'STREET', '', 1.58, 'shoes', 5172),
  ('npc_45_bu_yanti', 'Bu Yanti', 'bekasi_citizen', 'female', 44, 'bekasi_timur', 'BUILDING', '', 1.57, 'sandals', 5269),
  ('npc_46_kakek_hasan', 'Kakek Hasan', 'bekasi_citizen', 'male', 64, 'babelan', 'STREET', '', 1.63, 'sandals', 5366),
  ('npc_47_nenek_rohayah', 'Nenek Rohayah', 'bekasi_citizen', 'female', 65, 'babelan', 'STREET', '', 1.55, 'sandals', 5463),
  ('npc_48_nadia', 'Nadia', 'bekasi_citizen', 'female', 32, 'bekasi_barat', 'BUILDING', '', 1.61, 'shoes', 5560),
  ('npc_49_laras', 'Laras', 'bekasi_citizen', 'female', 29, 'bekasi_timur', 'CAFE', '', 1.60, 'shoes', 5657),
  ('special_ayub_tjan', 'Ayub Tjan', 'special', 'male', 27, 'galaxy', 'SPECIAL', 'res://avatar/special/ayub_tjan.glb', 1.73, 'shoes', 9001),
  ('special_sara_gabriella', 'Sara Gabriella', 'special', 'female', 26, 'galaxy', 'SPECIAL', 'res://avatar/special/sara_gabriella.glb', 1.64, 'shoes', 9032),
  ('special_dr_rio', 'Dokter Rio', 'special', 'male', 54, 'galaxy', 'SPECIAL', 'res://avatar/special/dr_rio.glb', 1.72, 'shoes', 9063),
  ('special_mom_illa', 'Moms Illa', 'special', 'female', 50, 'galaxy', 'SPECIAL', 'res://avatar/special/mom_illa.glb', 1.60, 'shoes', 9094),
  ('special_balto', 'Balto', 'special', 'male', 4, 'galaxy', 'SPECIAL', 'res://avatar/special/balto.glb', 0.65, 'shoes', 9125),
  ('tni_pos_guard', 'Prajurit TNI', 'tni_guard', 'male', 28, 'galaxy', 'GUARD', 'res://avatar/special/tni_soldier.glb', 1.75, 'shoes', 9501)
ON CONFLICT (avatar_code) DO NOTHING;

-- Seed default venue assignments (easily editable in Neon / via PUT /api/roleplay/avatars/:code/venues)
INSERT INTO roleplay.avatar_venue_assignments (avatar_code, venue_code, role_in_venue, spawn_weight, enabled)
SELECT avatar_code, 'coffee_shop', 'visitor', 100, TRUE
FROM roleplay.global_avatars
WHERE avatar_group = 'bekasi_citizen' AND avatar_code NOT IN ('npc_10_pak_slamet', 'npc_31_budi_santoso', 'npc_33_bang_rizal')
ON CONFLICT (avatar_code, venue_code, role_in_venue) DO NOTHING;

INSERT INTO roleplay.avatar_venue_assignments (avatar_code, venue_code, role_in_venue, spawn_weight, enabled)
SELECT avatar_code, 'street_corridor', 'pedestrian', 100, TRUE
FROM roleplay.global_avatars
WHERE avatar_group = 'bekasi_citizen' AND category IN ('CAFE', 'STREET', 'MOTOR')
ON CONFLICT (avatar_code, venue_code, role_in_venue) DO NOTHING;

INSERT INTO roleplay.avatar_venue_assignments (avatar_code, venue_code, role_in_venue, spawn_weight, enabled)
SELECT avatar_code, 'building_district', 'visitor', 100, TRUE
FROM roleplay.global_avatars
WHERE avatar_group = 'bekasi_citizen' AND (category = 'BUILDING' OR avatar_code IN ('npc_10_pak_slamet', 'npc_33_bang_rizal'))
ON CONFLICT (avatar_code, venue_code, role_in_venue) DO NOTHING;

INSERT INTO roleplay.avatar_venue_assignments (avatar_code, venue_code, role_in_venue, spawn_weight, enabled)
VALUES
  ('special_ayub_tjan', 'kosan_komplek', 'resident', 100, TRUE),
  ('special_ayub_tjan', 'coffee_shop', 'vip_visitor', 100, TRUE),
  ('special_sara_gabriella', 'taman_melati', 'resident', 100, TRUE),
  ('special_sara_gabriella', 'coffee_shop', 'vip_visitor', 100, TRUE),
  ('special_balto', 'taman_melati', 'companion', 100, TRUE),
  ('special_balto', 'coffee_shop', 'companion', 100, TRUE),
  ('special_dr_rio', 'kosan_komplek', 'resident', 100, TRUE),
  ('special_dr_rio', 'coffee_shop', 'vip_visitor', 100, TRUE),
  ('special_mom_illa', 'kosan_komplek', 'resident', 100, TRUE),
  ('special_mom_illa', 'coffee_shop', 'vip_visitor', 100, TRUE),
  ('tni_pos_guard', 'pos_blokade', 'guard', 100, TRUE)
ON CONFLICT (avatar_code, venue_code, role_in_venue) DO NOTHING;
