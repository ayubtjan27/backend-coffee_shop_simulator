# API Roleplay

Endpoint tersedia di `GET /api/roleplay/profile` dan `PUT /api/roleplay/profile`. Endpoint lama Coffee Shop tetap memakai konfigurasi dan tabel yang sama.

## PostgreSQL

Buat database Neon **roleplay** dengan `sql/create_roleplay_database.sql` atau menu Databases. Pilih database **roleplay** di SQL Editor dan jalankan `sql/roleplay.sql`. Isi `ROLEPLAY_DATABASE_URL` di environment backend dengan string koneksi PostgreSQL database **roleplay** dari menu Connect di Neon. Konfigurasi `DB_NAME=game_db` tetap melayani Coffee Shop.

Roleplay mengakses skema ini melalui backend. Pengaturan Exposed schemas dan Anonymous role di Data API **game_db** tidak diperlukan untuk koneksi tersebut.

| Tabel | Isi |
| --- | --- |
| `roleplay.players` | Identitas, hash token, Level dan XP global, kamera, revisi penyimpanan |
| `roleplay.world_zones` | Central Hall, distrik kota, dan Coffee Shop |
| `roleplay.jobs` | Pekerjaan Bartender / Barista dan zonanya |
| `roleplay.player_job_contracts` | Kontrak dan progres pekerjaan per pemain |
| `roleplay.player_checkpoints` | Zona, posisi XYZ, dan rotasi Y terakhir |

## Permintaan

Akses melalui HTTPS dengan `Authorization: Bearer <token>`. Klien menghasilkan token acak 32 byte dalam format 64 digit heksadesimal dan menyimpannya di perangkat. Token mengidentifikasi satu profil dan server hanya menyimpan hash. Jangan mencetak token ke log. `GET` mengembalikan snapshot terbaru atau HTTP 404 untuk profil baru. `PUT` menerima snapshot dan membuat profil pada unggahan pertama. Revisi naik setelah perubahan save lokal. Revisi yang sama mengembalikan snapshot yang sudah tersimpan. Revisi yang lebih lama menerima HTTP 409 dan snapshot terbaru. Kontrak yang sudah ditandatangani tidak dapat dibatalkan dengan mengunggah snapshot lama.

```json
{
  "schema_version": 1,
  "revision": 5,
  "fields": {
    "player_level": 1,
    "player_xp": 120,
    "bartender_level": 2,
    "bartender_xp": 0,
    "is_bartender_contract_signed": true,
    "has_checkpoint": true,
    "last_zone_id": "coffee_shop_district",
    "last_position": [0, 0.12, 4.72],
    "last_rotation": 3.14,
    "camera_mode": "third_person_follow"
  }
}
```
