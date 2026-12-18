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

## Biodata warga dan Google

Gunakan database Neon `roleplay` melalui Vercel dan `ROLEPLAY_DATABASE_URL`. Jalankan `sql/roleplay_character.sql` setelah `sql/roleplay.sql` dan `sql/roleplay_cloud.sql`, lalu deploy backend. Server memakai token perangkat yang sudah dipakai progres Roleplay. Guest bermain dari save perangkat dan belum memiliki biodata server.

| Operasi | Permintaan di `/api/roleplay` |
| --- | --- |
| Lihat biodata milik akun aktif | `GET /character`. Mengembalikan `{ username, last_sync, email, character }`. `character` bernilai `null` untuk akun dengan biodata kosong. |
| Buat biodata | `POST /character` dengan `username`, `gender`, `age`, dan `religion`. Setelah verifikasi Google pertama kali, sertakan `google_attempt`. |
| Ubah biodata | `PUT /character` dengan `gender`, `age`, `religion`, dan `revision` terakhir. Username tetap dipakai akun dan kode tautan. |
| Hapus biodata | `DELETE /character?revision=<revision>`. Akun, tautan perangkat, dan progres permainan tetap tersedia. |

Umur dan agama di sini adalah atribut karakter. `gender` menerima `male`, `female`, atau `other`. Umur karakter harus berupa angka bulat 18–120. `religion` menerima `islam`, `protestant`, `catholic`, `hindu`, `buddhist`, `confucian`, `other`, atau `none`. Perubahan dengan revisi usang menerima HTTP 409. Biodata hanya dibaca melalui Bearer token akun. Tabel publik Coffee Shop tidak menerima biodata ini.

Login Google memakai klien OAuth jenis **Web application**. Atur `ROLEPLAY_GOOGLE_CLIENT_ID`, `ROLEPLAY_GOOGLE_CLIENT_SECRET`, dan `ROLEPLAY_GOOGLE_REDIRECT_URI` di Vercel. Callback produksi adalah `https://backend-coffeeshopsimulator.vercel.app/api/roleplay/auth/google/callback`. Daftarkan URI persis sama di Google Cloud Console. Alur Godot membuka browser melalui `POST /auth/google/start`, lalu memeriksa hasil melalui `POST /auth/google/finish` saat pemain kembali. Google memberi identitas stabil `sub` dan email terverifikasi dengan scope `openid email`. Username dan biodata karakter dipilih di Warga Indo. Akun Google yang sudah tertaut memakai mekanisme pemulihan save saat masuk dari perangkat baru.

Uji kontrak tanpa menyentuh data Neon produksi dengan `node --test test/roleplay_character.test.js` dan `ROLEPLAY_TEST_DATABASE_URL` yang menunjuk ke fixture PostgreSQL localhost bernama `roleplay` dengan ketiga migrasi di atas.
