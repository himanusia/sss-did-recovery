# Skrip demo (±12 menit)

Naskah presentasi untuk IF4035. Ditulis dalam Bahasa Indonesia karena dibawakan secara lisan;
dokumen teknis lain tetap berbahasa Inggris (ADR-10). Semua label tombol di bawah sama persis
dengan yang ada di konsol, dan alurnya sama dengan `scripts/stack.sh ui`, jadi kalau test itu
lulus, demo ini jalan.

## Persiapan (sebelum masuk ruangan)

```bash
scripts/stack.sh boot          # 4 validator, Postgres, registry, token guardian, API, konsol
scripts/stack.sh ui            # gladi bersih otomatis (~2 menit), harus "UI RUN PASSED"
```

- Buka `http://127.0.0.1:8080`. Di tab **Identitas**, klik **Reset demo** supaya mulai bersih.
- Buka `.guardian-tokens` di editor (jangan ditampilkan ke layar): token g1–g5 dipakai saat
  memerankan guardian.
- Siapkan satu terminal untuk "penyerang" (langkah 5). Perintahnya ada di bawah.
- Timelock demo 20 detik; satu IP dibatasi 6 transaksi relayer per menit. Kalau muncul
  `429`, tunggu 10 detik lalu klik lagi; itu rate limiter, bukan error.

## 1. Masalahnya (1 menit, tanpa klik)

> "Login berbasis DID artinya kunci privat adalah identitas. Kalau HP hilang, identitas ikut
> hilang. Kami memisahkan dua kunci: **auth key** untuk login sehari-hari, dan **recovery
> secret** yang dipecah dengan Shamir's Secret Sharing ke beberapa guardian. Chain hanya
> menyimpan alamat publik dan root Merkle dari share, tidak pernah share atau secret."

## 2. Terbitkan identitas (1 menit) — tab **Identitas**

Klik **Buat identitas 3-of-5**.

> "Semua kripto jalan di browser: kunci dibuat, secret dipecah 3-of-5, tiap share disegel ke
> kunci publik satu guardian dengan urutan acak, lalu perangkat membuang share-nya. Server
> hanya menerima ciphertext dan signature."

Tunjuk: *Share di perangkat 0*, *Envelope tersimpan 5*, dan *Recovery key* yang berbeda
dari *Auth key*.

## 3. Satu DID, dua aplikasi (1 menit) — tab **Autentikasi**

Klik **Masuk ke Portal Klinik**, lalu **Masuk ke Pasar Digital**.

> "Server mengirim challenge EIP-712 yang terikat ke app, chain, dan alamat registry. Signature
> untuk Klinik tidak bisa dipakai di Pasar. Login tidak menunggu transaksi; ±50 ms."

## 4. Perangkat hilang (30 detik) — tab **Identitas**

Klik **Simulasikan perangkat hilang** → **Ya, hilang**. Auth key dihapus dari perangkat.

## 5. Serangan: penyerang membuka permintaan pemulihan (2 menit)

Jalankan di terminal (ganti DID dengan yang tampil di pojok kanan atas):

```bash
curl -s -X POST localhost:8788/api/recovery/initiate -H 'content-type: application/json' -d '{
  "did":"did:sss:0x…","newAuthKey":"0x1111111111111111111111111111111111111111",
  "newRecoveryKey":"0x2222222222222222222222222222222222222222",
  "newShareRoot":"0x3333333333333333333333333333333333333333333333333333333333333333",
  "threshold":2,"shareCount":3}'
```

> "Membuka permintaan memang terbuka untuk siapa saja, karena pemilik yang kehilangan semua
> kunci juga harus bisa. Tapi coba lihat apa yang **tidak** bisa dilakukan penyerang:"

Buka tab **Pemulihan**: muncul kartu *Ada permintaan pemulihan yang bukan dari perangkat
ini*, dan tombol **Mulai permintaan pemulihan** terkunci.

> "Penyerang tidak bisa mengeksekusi, karena eksekusi butuh tanda tangan recovery key. Dia
> juga tidak bisa mengambil share. Di versi awal kami, API melepas share ke siapa saja; itu
> temuan audit kami sendiri, dan sekarang share hanya keluar lewat tiket yang disetujui k
> guardian. Permintaan ini juga kedaluwarsa sendiri, jadi tidak bisa mengunci pemilik
> selamanya. Tapi pemilik tidak perlu menunggu:"

Klik **Batalkan lewat guardian (recovery key)**. Muncul *Kode verifikasi tiket*.

## 6. Pemilik menelepon guardian (2 menit) — tab **Guardian**

Masuk sebagai tiga guardian: tempel token g1, **Masuk**; ulangi untuk g2 dan g4.

> "Setiap guardian punya token sendiri. Server tidak menyimpan token itu; kunci privat
> guardian disegel dengan token tersebut, jadi tanpa guardian yang menyetujui, server pun
> tidak bisa membuka share."

Ketik kode **yang salah** dulu (misalnya `AAAA-AAAA`): *Tidak ada tiket dengan kode itu*.

> "Guardian menyetujui hanya kalau kode yang dibacakan pemilik lewat telepon cocok. Kode ini
> diturunkan dari kunci transport perangkat pemilik, jadi tiket milik penyerang punya kode
> lain."

Ketik kode yang benar → **Setujui sebagai Guardian 1**, **2**, **4**.

## 7. Batalkan serangan, pulihkan akun (2 menit) — tab **Pemulihan**

Klik **Rekonstruksi recovery key & batalkan**.

> "Perangkat menerima tiga share yang hanya bisa dibuka kunci transportnya, memverifikasi
> masing-masing terhadap root di chain, merekonstruksi recovery key secara lokal, lalu
> membatalkan permintaan penyerang dengan tanda tangan recovery key."

Klik **Mulai permintaan pemulihan**. Bacakan kode baru; di tab **Guardian** setujui sebagai
Guardian 2, 3, dan 5 (guardian yang berbeda pun cukup, asal 3 dari 5). Kembali ke
**Pemulihan**; setelah timelock 20 detik klik **Ambil share, rekonstruksi & pulihkan**.

> "Auth key lama dicabut di semua aplikasi, termasuk sesi yang sudah terbuka; recovery
> secret dan set share juga diganti, jadi share lama tidak berguna lagi."

## 8. Bukti di chain (1 menit) — tab **Audit**

> "Semua kejadian tadi tercatat sebagai event di QBFT Besu: registrasi, permintaan penyerang,
> pembatalan, permintaan pemilik, eksekusi, rotasi kunci."

## Pertanyaan yang mungkin muncul

| Pertanyaan | Jawaban singkat |
| --- | --- |
| Kalau server diretas? | Dump database tidak membuka share: kunci guardian disegel dengan token yang tidak disimpan. Server yang aktif dibobol bisa melihat kunci guardian **saat** guardian itu menyetujui; di produksi tiap guardian adalah layanan sendiri. Ini kami tulis sebagai keterbatasan. |
| Kalau k guardian berkolusi? | Mereka bisa merekonstruksi secret; itu sifat dasar threshold. Pemilik yang masih memegang auth key bisa membatalkan selama timelock. Pemilihan k adalah keputusan sosial. |
| Kenapa tidak simpan share di chain? | Chain publik dan permanen; yang disimpan hanya root Merkle (32 byte), cukup untuk membuktikan share asli tanpa membocorkannya. |
| Kenapa recovery secret harus private key secp256k1? | Supaya kepemilikannya bisa dibuktikan dengan signature yang diverifikasi `ecrecover`, tanpa pernah mengirim secret ke chain. |
| Kenapa ada timelock dan masa kedaluwarsa? | Timelock memberi pemilik yang masih punya auth key waktu untuk membatalkan; kedaluwarsa mencegah permintaan sampah mengunci DID selamanya. |
| Siapa bayar gas? | Relayer server; kontrak tidak mempercayai `msg.sender`, semua otoritas dari signature, jadi relayer bisa menyensor tapi tidak bisa memalsukan. |
| Seberapa cepat? | Login median 48 ms; operasi Shamir di perangkat di bawah 1 ms; transaksi ±2 s (1 blok QBFT). Angka lengkap di `docs/evaluation.md`. |

## Kalau ada yang gagal

| Gejala | Penyebab | Tindakan |
| --- | --- | --- |
| `429` / "terlalu banyak transaksi" | rate limiter nginx (6/menit) atau kuota API (30/jam per IP) | tunggu 10 detik; untuk kuota jam, lanjutkan dengan rekaman `scripts/stack.sh ui` |
| tombol eksekusi tidak aktif | timelock 20 detik belum habis, atau persetujuan belum 3 | tunggu hitung mundur; cek *Persetujuan 3/3* |
| konsol tidak tersambung | container mati | `scripts/stack.sh boot` (data chain tetap) |
