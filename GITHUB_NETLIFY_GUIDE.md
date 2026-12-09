# Panduan Pembaruan M3CAR BUS ke GitHub & Netlify (Tanpa Membuat Site Baru)

Dokumen ini menjelaskan cara memperbarui website **M3CAR BUS** yang sudah aktif di **Netlify** melalui **repository GitHub yang sudah terhubung**, tanpa membuat website baru, tanpa membuat Netlify Site baru, dan tanpa mengganti domain aktif.

---

## 1. Pengaturan Netlify (Otomatis dari `netlify.toml`)

Pastikan di **Netlify Dashboard → Site configuration → Build & deploy → Build settings** tetap menunjuk ke repository GitHub lama Anda dengan konfigurasi berikut:

| Pengaturan | Nilai |
|---|---|
| **Repository GitHub** | Repository lama yang sudah terhubung ke Site Netlify aktif |
| **Branch to deploy** | `main` (atau branch produksi lama Anda) |
| **Build command** | `npm run build` |
| **Publish directory** | `dist` |
| **Functions directory** | `netlify/functions` |
| **Node.js version** | `20` |

> File `netlify.toml` sudah mengatur seluruh opsi di atas serta aturan redirect `/* -> /index.html (200)` agar memuat ulang halaman `/`, `/admin`, `/bos`, atau `/kondektur` tidak pernah menghasilkan error `404`.

---

## 2. Daftar Environment Variables di Netlify

Buka **Netlify Dashboard → Site configuration → Environment variables**, lalu tambahkan variabel berikut (**JANGAN** simpan nilainya di GitHub):

### A. Firebase Client SDK (diperlukan saat `vite build` & login Google)
Ambil dari **Firebase Console → Project settings → Your apps (Web app)**:
- `VITE_FIREBASE_API_KEY`
- `VITE_FIREBASE_AUTH_DOMAIN`
- `VITE_FIREBASE_PROJECT_ID`
- `VITE_FIREBASE_STORAGE_BUCKET`
- `VITE_FIREBASE_MESSAGING_SENDER_ID`
- `VITE_FIREBASE_APP_ID`
- `VITE_FIREBASE_DATABASE_ID` *(isi: `ai-studio-remixremixm3carb-f2244539-46a3-4a0c-9785-dbf631a762ed`)*

### B. Firebase Service Account (diperlukan Netlify Functions `/api/*` untuk Firestore REST API)
Ambil dari **Firebase Console → Project settings → Service accounts → Generate new private key**:
- `FIREBASE_PROJECT_ID` *(sama dengan `VITE_FIREBASE_PROJECT_ID`)*
- `FIREBASE_DATABASE_ID` *(isi: `ai-studio-remixremixm3carb-f2244539-46a3-4a0c-9785-dbf631a762ed`)*
- `FIREBASE_CLIENT_EMAIL` *(email `firebase-adminsdk-...`)*
- `FIREBASE_PRIVATE_KEY` *(salin seluruh blok `-----BEGIN PRIVATE KEY----- ... -----END PRIVATE KEY-----`)*

### C. Pembayaran Midtrans & Keamanan Webhook
- `MIDTRANS_SERVER_KEY` *(Sandbox: `SB-Mid-server-...` / Produksi: `Mid-server-...`)*
- `MIDTRANS_CLIENT_KEY` *(Opsional untuk Snap popup)*
- `MIDTRANS_IS_PRODUCTION` *(`false` untuk Sandbox, `true` untuk Produksi)*
- `PAYMENT_WEBHOOK_SECRET` *(Secret random kuat untuk verifikasi HMAC-SHA256 webhook custom)*
- `APP_URL` *(URL domain Netlify lama Anda yang aktif)*

---

## 3. Izinkan Domain Netlify di Firebase Authentication

Agar Login Google pada portal **Admin**, **Bos**, dan **Kondektur** berfungsi di domain Netlify aktif:
1. Buka **Firebase Console → Authentication → Settings → Authorized domains**.
2. Pastikan domain Netlify Anda (contoh `nama-site-anda.netlify.app` dan custom domain seperti `bus.m3car.id`, `bos.m3car.id`, `admin.m3car.id`) sudah terdaftar.
3. Jalankan deploy Firestore Rules terbaru jika ada perubahan pada `firestore.rules`:
   ```bash
   firebase deploy --only firestore:rules
   ```

---

## 4. Cara Mengunggah Pembaruan ke Repository GitHub Lama

1. Pastikan `.gitignore` aktif (sudah otomatis mengecualikan `.env`, `firebase-applet-config.json`, `node_modules/`, `dist/`, `*.zip`).
2. Ekstrak isi file ZIP cadangan ke folder lokal clone repository GitHub lama Anda (timpa file sumber tanpa menghapus folder `.git`).
3. Periksa bahwa tidak ada file rahasia yang ikut terbaca Git:
   ```bash
   git status
   ```
   Pastikan `.env` dan `firebase-applet-config.json` **TIDAK** muncul pada daftar untracked/staged.
4. Commit dan push ke branch produksi repository lama:
   ```bash
   git add .
   git commit -m "Update M3CAR BUS siap Netlify Functions & perbaikan kabin 3D"
   git push origin main
   ```
5. Buka **Netlify Dashboard → Deploys**: Netlify otomatis membangun dan menerbitkan pembaruan pada **Site dan domain lama Anda** tanpa membuat site baru.

---

## 5. Verifikasi Setelah Deploy Netlify Selesai

1. Buka `https://<domain-netlify-lama-anda>/api/health` — pastikan JSON mengembalikan `"ok": true`, `"runtime": "netlify-functions"`, dan `"storageMode": "firestore"`.
2. Buka `/` dan pastikan kabin bus 3D (20 kursi + posisi sopir menghadap ke depan) tampil normal.
3. Muat ulang (F5 / Refresh) di `/admin`, `/bos`, dan `/kondektur` — pastikan tidak ada error 404.
4. Uji Login Google di `/admin` (`kodingapliksi@gmail.com`), `/bos`, dan `/kondektur`.
