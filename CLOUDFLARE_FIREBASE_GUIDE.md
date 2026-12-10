# Panduan Deployment Produksi M3CAR BUS — Cloudflare Pages & Firebase

Dokumen ini menjelaskan langkah lengkap untuk mengunggah, menghubungkan database **Firebase (Auth + Firestore)**, dan mengaktifkan sistem pembayaran **Midtrans / QRIS** pada **Cloudflare Pages**.

---

## 1. Persiapan Proyek & Struktur Cloudflare Pages

Aplikasi ini sudah diadaptasi penuh agar berjalan 100% di **Cloudflare Pages + Cloudflare Pages Functions** tanpa server Node persisten dan tanpa file JSON lokal:

- **Frontend SPA (React + Vite + Three.js 3D)**: hasil build berada di folder `./dist`.
- **Backend API (`/api/*`)**: ditangani oleh Cloudflare Pages Function di `functions/api/[[route]].ts` yang memanggil Web-standard handler (`src/backend/apiHandler.ts`) dengan Web Crypto (`crypto.subtle`) + Firestore REST API (`src/backend/store.ts`).
- **Routing & Security Headers**: diatur oleh `public/_routes.json` (`/api/*` -> Pages Functions) dan `public/_headers`.
- **Real-Time Sync**: menggunakan dokumen Firestore `public_sync/state` (`onSnapshot`) sehingga portal Penumpang, Kondektur, Bos, dan Admin tetap tersinkronisasi di Cloudflare Pages tanpa SSE persisten.

---

## 2. Menghubungkan Firebase (Auth & Firestore)

1. Buka **Firebase Console** untuk proyek `gifted-brand-zv9wh`.
2. **Aktifkan Google Sign-In**:
   - Masuk ke **Authentication → Sign-in method** → pastikan **Google** aktif.
   - Masuk ke **Authentication → Settings → Authorized domains** dan tambahkan domain Cloudflare Pages Anda:
     - `<nama-proyek>.pages.dev`
     - `bus.m3car.id`
     - `bos.m3car.id`
     - `admin.m3car.id`
3. **Deploy Firestore Security Rules**:
   - Deploy isi file `firestore.rules` ke database Firestore `ai-studio-remixremixm3carb-f2244539-46a3-4a0c-9785-dbf631a762ed` (melalui Firebase CLI `firebase deploy --only firestore:rules` atau copy-paste di tab **Firestore Database → Rules**).
4. **Buat Service Account Key (untuk Cloudflare Pages Functions)**:
   - Buka **Project Settings → Service accounts → Generate new private key** (unduh JSON).
   - Catat nilai `project_id`, `client_email`, dan `private_key` (jangan unggah file JSON ini ke Git/ZIP publik!).

---

## 3. Deploy ke Cloudflare Pages

### Opsi A: Upload Langsung via Dashboard Cloudflare Pages
1. Buka **Cloudflare Dashboard → Workers & Pages → Create application → Pages → Direct Upload** (atau hubungkan repositori GitHub).
2. Jika menggunakan **Git Integration**:
   - **Build command**: `npm run build`
   - **Build output directory**: `dist`
   - **Node version** (Environment variable `NODE_VERSION`): `22`
3. Jika menggunakan **Wrangler CLI**:
   ```bash
   npm install
   npm run build
   npx wrangler pages deploy dist
   ```

---

## 4. Konfigurasi Environment Variables & Encrypted Secrets di Cloudflare

Masuk ke **Cloudflare Pages Project → Settings → Environment variables** (Production & Preview), lalu tambahkan variabel berikut sebagai **Encrypted Secrets**:

| Nama Variabel | Wajib | Keterangan |
|---|---|---|
| `FIREBASE_PROJECT_ID` | Ya | `gifted-brand-zv9wh` |
| `FIREBASE_DATABASE_ID` | Ya | `ai-studio-remixremixm3carb-f2244539-46a3-4a0c-9785-dbf631a762ed` |
| `FIREBASE_CLIENT_EMAIL` | Ya | `client_email` dari Firebase Service Account JSON |
| `FIREBASE_PRIVATE_KEY` | Ya | `private_key` dari Firebase Service Account JSON (simpan dengan `\n` atau multi-line PEM asli) |
| `MIDTRANS_SERVER_KEY` | Opsional* | Server Key Midtrans (`SB-Mid-server-...` Sandbox atau `Mid-server-...` Production) |
| `MIDTRANS_CLIENT_KEY` | Opsional | Client Key Midtrans untuk popup Snap |
| `MIDTRANS_IS_PRODUCTION` | Opsional | `"false"` untuk Sandbox, `"true"` untuk Production |
| `PAYMENT_WEBHOOK_SECRET` | Opsional | Secret HMAC-SHA256 jika menggunakan webhook pembayaran kustom |

> *Catatan: Jika `MIDTRANS_SERVER_KEY` belum diisi, tombol Midtrans di frontend otomatis memberi info bahwa pembayaran dilakukan melalui QRIS resmi + unggah bukti transfer untuk diverifikasi Admin. Setelah menambah Secrets di Cloudflare, lakukan **Retry deployment** agar Pages Function membaca variabel terbaru.*

---

## 5. Pengaturan Webhook Midtrans (Agar Status Lunas Otomatis)

1. Masuk ke **Midtrans Dashboard → Settings → Configuration**.
2. Set **Payment Notification URL** ke:
   ```text
   https://<domain-anda>/api/payments/webhook
   ```
3. Endpoint ini memverifikasi `signature_key` SHA-512 Midtrans, mencegah manipulasi nominal, menerbitkan kode booking unik `M3C-...` & QR tiket, serta mengkreditkan pendapatan bersih tiket dan top-up saldo armada secara atomik ke Firestore.

---

## 6. Verifikasi Pasca-Deploy

1. Buka `https://<domain-anda>/api/health`: pastikan respons JSON mengembalikan `"ok": true` dan `"storageMode": "firestore"`.
2. Buka `/admin` dan login dengan email Administrator Pusat (`kodingaplikasi@gmail.com`) untuk memeriksa status gateway, QRIS aktif, serta data armada.
3. Buka `/bos` dengan email pemilik bus terdaftar untuk menguji pengajuan top-up, bukti transfer, pemotongan saldo, dan manajemen sopir/jadwal.
