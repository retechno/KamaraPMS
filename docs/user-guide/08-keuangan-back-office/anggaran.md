# Anggaran

**Siapa yang melakukan:**
- **Menyusun**: staf akuntansi atau controller yang perannya boleh mengelola anggaran.
- **Mengaktifkan**: disetujui oleh orang yang boleh menyetujui anggaran, biasanya general manager atau pemilik.

**Kapan dilakukan:** sebelum tahun buku dimulai, dan saat rencana perlu direvisi.
**Sebelum mulai:** siapkan rencana pendapatan dan biaya per akun untuk setahun, atau realisasi tahun lalu sebagai dasar.

**Anggaran** berisi satu angka per akun pendapatan atau biaya per bulan, untuk satu tahun buku. Satu tahun bisa punya beberapa versi, tetapi hanya satu yang aktif.

## Langkah-langkah

### Membuat draf

1. Buka **Anggaran → Anggaran**, lalu klik **Anggaran baru**.
2. Isi formulirnya, lalu klik **Buat draf**. Editor anggaran terbuka.

   | Field | Wajib? | Keterangan |
   |---|---|---|
   | Tahun buku | Ya | Tahun berjalan atau sampai dua tahun sesudahnya. |
   | Mulai dari | Tidak | **Anggaran kosong**, atau salinan versi lain. |
   | Nama | Ya | Misalnya `Anggaran 2026`. |
   | Keterangan | Tidak | Misalnya `Rencana pendapatan kamar dan biaya utama`. |

   ![Formulir Anggaran baru](../screenshots/anggaran-baru-02.png)

### Mengisi angka

3. Di kartu **Angka per bulan**, isi angkanya dengan salah satu cara:
   - **Isi dari realisasi**: salin realisasi tahun buku sebelumnya. Isi **Naikkan atau turunkan (%)** kalau perlu, misalnya `10`, lalu klik **Isi**.
   - **Impor CSV**: kolom `code` dan `m1` sampai `m12`. Klik **Periksa file**, lalu **Impor**.
   - **Manual**: lihat langkah 4–5.
4. Pilih akun di **Tambah akun…** (dan departemen kalau perlu), lalu klik **Tambah**. Isi angka per bulan langsung di tabel.
5. Untuk membagi angka setahun, klik **Sebarkan** pada baris akunnya. Isi **Jumlah setahun penuh**, pilih **Merata di semua bulan** atau **Mengikuti realisasi tahun lalu**, lalu klik **Sebarkan**.

   ![Tabel angka per bulan](../screenshots/anggaran-angka-05.png)

6. Klik **Simpan angka**. Muncul "Angka disimpan.". Isi juga kartu **Statistik** (kamar tersedia, kamar terjual, ADR) kalau dipakai, lalu klik **Simpan statistik**.

### Mengaktifkan

7. Klik **Aktifkan**. Di jendela **Setujui anggaran**, penyetuju mengisi email dan kata sandinya, lalu klik **Setujui**. Muncul "Tahun buku {tahun} versi {n} sekarang menjadi anggaran aktif.", misalnya "Tahun buku 2026 versi 1 …". Tahun buku yang melewati pergantian tahun ditulis `2025/2026`.

### Membandingkan dengan realisasi

8. Buka **Anggaran → Anggaran terhadap realisasi**. Pilih **Tahun buku**, **Dari bulan**, **Sampai bulan**, **Versi**, dan **Departemen**, lalu klik **Tampilkan**. Laporan menunjukkan **Realisasi**, **Anggaran**, **Selisih**, dan **%** untuk periode dan sampai saat ini.

   ![Anggaran terhadap realisasi](../screenshots/anggaran-realisasi-08.png)

9. Klik **PDF** atau **Ekspor CSV** untuk membagikannya.

## Hasilnya

- Anggaran aktif menjadi pembanding di **Anggaran terhadap realisasi**. Versi yang sebelumnya aktif diarsipkan.
- Anggaran tidak membuat jurnal apa pun.

## Perlu diperhatikan

> ⚠️ Penting: anggaran yang aktif atau diarsipkan tidak bisa diubah, dihapus, atau dikembalikan ke draf. Untuk mengubah rencana, klik **Revisi (salin)**: salinannya menjadi draf baru, lalu aktifkan draf itu.

- **Selisih** adalah realisasi dikurangi anggaran. "untung" berarti baik bagi hasil (pendapatan di atas anggaran atau biaya di bawahnya), "rugi" sebaliknya.
- **Hapus draf** hanya untuk draf yang belum pernah disalin, dan tidak bisa dibatalkan. Draf yang sudah disalin tidak menampilkan tombol itu, melainkan "Versi lain sudah disalin dari draf ini: draf ini tidak bisa dihapus lagi.".
- **Realisasi** hanya memuat hari yang sudah ditutup audit malam beserta jurnalnya.
- **Tidak ada penyetuju selain admin?** Tombol **Aktifkan** tetap tampil, karena admin tenant selalu boleh menyetujui. Di bawahnya tertulis "Selain admin, tidak ada yang memegang izin menyetujui anggaran: hanya admin yang bisa menyetujui aktivasi ini.". Minta admin menyetujuinya, atau beri izin menyetujui anggaran kepada peran general manager atau pemilik di [Peran dan hak akses](../00-memulai/peran-dan-hak-akses.md).

## Terkait

- [Laporan keuangan](../07-accounting/laporan-keuangan.md)
- [Departemen](../07-accounting/departemen.md)
- [Periode dan tahun buku](../07-accounting/periode-dan-tahun-buku.md)
