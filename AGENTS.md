* Peta 2 database (`roleplay` via `ROLEPLAY_DATABASE_URL` vs `game_db` via `db.js`, abaikan `neondb`),
* Daftar tabel di kedua DB, dan
* Aturan agar tidak mengubah kontrak endpoint existing (`/health`, `/api/biodata`, `/api/businesses`, `/api/roleplay/profile`) secara breaking.