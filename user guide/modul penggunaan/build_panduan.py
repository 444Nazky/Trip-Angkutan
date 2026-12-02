"""Bangun ulang Panduan Penggunaan Aplikasi Trip Angkutan.docx.

Jalankan dari folder "user guide/modul penggunaan":
    python3 build_panduan.py

Bahasa mengikuti aturan SKILL.md (unslop). Screenshot mobile memakai
mockup tanpa background; screenshot admin memakai aset lama.
"""
from pathlib import Path
from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Pt

HERE = Path(__file__).resolve().parent
MOBILE = HERE / "screenshots" / "mockup-no-bg"
ADMIN = HERE / "screenshots" / "admin"
OUT = HERE / "Panduan Penggunaan Aplikasi Trip Angkutan.docx"

doc = Document()
sec = doc.sections[0]
sec.page_width = Inches(8.5)
sec.page_height = Inches(11)
for attr in ("left_margin", "right_margin", "top_margin", "bottom_margin"):
    setattr(sec, attr, Inches(1))

normal = doc.styles["Normal"]
normal.font.name = "Calibri"
normal.font.size = Pt(11)
normal.paragraph_format.space_after = Pt(6)
normal.paragraph_format.line_spacing = 1.15


def no_borders(table):
    borders = OxmlElement("w:tblBorders")
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        element = OxmlElement("w:" + edge)
        element.set(qn("w:val"), "nil")
        borders.append(element)
    table._tbl.tblPr.append(borders)


def p(text):
    para = doc.add_paragraph(text)
    para.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    para.paragraph_format.space_after = Pt(6)
    return para


def head(text, level=1):
    if level == 3:
        doc.add_page_break()
    return doc.add_heading(text, level=level)


def side(texts, images, image_width=3.0):
    """Satu halaman satu menu: gambar penuh di atas, teks rata kanan-kiri."""
    for path in images:
        width = 6.0 if str(path).startswith(str(ADMIN)) else image_width
        para = doc.add_paragraph()
        para.alignment = WD_ALIGN_PARAGRAPH.CENTER
        para.paragraph_format.space_before = Pt(4)
        para.paragraph_format.space_after = Pt(8)
        para.add_run().add_picture(str(path), width=Inches(width))
    for text in texts:
        para = doc.add_paragraph(text)
        para.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
        para.paragraph_format.space_after = Pt(6)
        para.paragraph_format.line_spacing = 1.15


def grid(rows, widths=None):
    for first, second in rows[1:]:
        para = doc.add_paragraph()
        para.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
        para.paragraph_format.space_after = Pt(4)
        run = para.add_run(first + ": ")
        run.bold = True
        para.add_run(second)


def m(name):
    return MOBILE / (name + ".jpg")


def a(name):
    return ADMIN / (name + ".png")


# --------------------------------------------------------------------------
head("Panduan penggunaan aplikasi Trip Angkutan", 0)

head("1. Gambaran umum sistem", 1)
p("Panduan ini menjelaskan cara mengoperasikan sistem Trip Angkutan dari dua sisi.")
p("Petugas lapangan memakai aplikasi mobile untuk mencatat perjalanan kendaraan dan ponton di lapangan.")
p("Admin kantor memakai dashboard web untuk memeriksa trip masuk, mengelola tarif, plat, rute, dermaga, dan petugas, mengawasi pembatalan, serta mengunduh laporan.")
p("Aplikasi mobile menyimpan setiap trip di perangkat lebih dulu. Petugas mengirim data ke server dengan mengetuk Sinkron. Petugas tetap dapat mencatat trip ketika jaringan intranet terputus.")

head("Glosarium istilah", 2)
grid([
    ("Istilah", "Arti"),
    ("Trip", "Satu catatan perjalanan angkutan yang dibuat petugas lapangan."),
    ("Status muatan", "Kondisi ponton, yaitu Ponton Tanpa Muatan atau Ponton dengan Muatan."),
    ("Kategori kendaraan", "Asal kendaraan, yaitu Internal dengan tarif Rp 0, Lokal dari wilayah setempat, atau Eksternal dari luar wilayah."),
    ("Wilayah", "Area kerja petugas. Wilayah terkunci setelah login pertama."),
    ("Dermaga", "Titik bongkar muat di dalam wilayah."),
    ("Rute", "Jalur dari kode lokasi asal ke kode lokasi tujuan. Misalnya SBDZ ke SJRE."),
    ("Geofence", "Area beradius tertentu di sekitar titik dermaga. Aplikasi memakainya untuk memeriksa posisi GPS petugas."),
])

# --------------------------------------------------------------------------
head("2. Bagian 1: Aplikasi mobile untuk petugas lapangan", 1)

head("2.1 Prasyarat penggunaan", 2)
p("Siapkan hal-hal berikut sebelum memulai operasional.")
p("HP Android sudah memasang aplikasi Trip Angkutan.")
p("WiFi intranet kantor tersedia untuk login pertama dan pengunduhan data master.")
p("Petugas sudah menerima ID Petugas dan PIN enam digit dari admin.")
p("Izin lokasi dan kamera sudah diberikan pada pengaturan aplikasi.")
p("Penyimpanan perangkat cukup untuk menyimpan foto dokumentasi trip.")

head("2.2 Akses masuk dan pengaturan server", 2)

head("01 Halaman masuk", 3)
side([
    "Buka aplikasi Trip Angkutan. Bagian atas layar menampilkan status koneksi Online atau Offline.",
    "Masukkan ID Petugas dan PIN enam digit. Ikon mata menampilkan atau menyembunyikan PIN. Ketuk Masuk.",
    "Saat server terhubung, aplikasi memeriksa kredensial ke server. Saat server tidak terjangkau, aplikasi memakai PIN lokal yang tersimpan. Cara ini hanya berlaku untuk petugas yang sudah pernah login di perangkat itu.",
], [m("01-login_page")])

head("02 dan 03 Mengatur alamat server dari halaman masuk", 3)
side([
    "Ketuk ikon gerigi di pojok kanan atas halaman Masuk. Panel Pilih Endpoint terbuka dengan server Intranet Kantor (LAN) di http://192.168.1.123:3000/api.",
    "Tes Koneksi menguji respons server. Simpan dan Terapkan mengaktifkan alamat. Simpan tanpa tes menyimpan alamat tanpa pemeriksaan. Reset mengembalikan alamat bawaan.",
    "Untuk mengubah alamat, ketuk ikon pensil pada baris server. Isi nama dan URL baru pada panel Edit Server, lalu ketuk Simpan Server. Antrean trip offline tetap tersimpan saat alamat diubah.",
], [m("02-login_configuration"), m("03-login_configuration2")], 1.4)

head("06 Mengatur alamat server lewat menu Server", 3)
side([
    "Menu Server pada bilah navigasi bawah membuka panel yang sama. Petugas dapat mengubah alamat dan menguji koneksi kapan saja setelah login.",
], [m("06-konfigurasi_server")])

head("2.3 Navigasi dan menu utama mobile", 2)

head("04 Beranda", 3)
side([
    "Beranda menampilkan kartu Mulai Trip, jumlah Trip dan Kendaraan yang tercatat di perangkat, serta panel Trip belum tersinkron dengan tautan Lihat Semua.",
    "Bilah navigasi bawah memuat lima menu, yaitu Beranda, Riwayat, Lokasi Aktif, Server, dan Profil.",
], [m("04-homescreen")])

head("05a Riwayat Trip sebelum ada trip", 3)
side([
    "Halaman Riwayat menampilkan status koneksi di kanan atas, jumlah trip tersinkron, dan empat tab, yaitu Semua, Muatan, Kosong, dan Dibatalkan.",
    "Daftar hanya menampilkan riwayat tiga hari terakhir. Data lama tetap dapat diekspor.",
], [m("05-historyscreen")])

head("05b Memeriksa Lokasi Aktif", 3)
side([
    "Halaman Lokasi Aktif menampilkan status posisi, nama titik geofence, radius dalam meter, koordinat perangkat, tingkat akurasi, dan wilayah tugas.",
    "Perbarui membaca posisi ulang. Daftar Lokasi Aktif menampilkan semua titik geofence yang tersimpan. Pemeriksaan ini memakai HP Android dengan GPS aktif karena emulator tidak memiliki sinyal GPS.",
], [m("05-lokasi_aktif")])

head("07 Profil petugas", 3)
side([
    "Profil menampilkan identitas petugas, jumlah trip dan unit, serta status Region Locked. Wilayah terkunci sejak login pertama dan perlu reset data perangkat untuk diubah.",
    "Ekspor Data Trip mengunduh berkas ZIP terenkripsi berisi data trip dan foto. Cek Update memeriksa versi APK. Ganti Petugas dipakai bila satu perangkat bergantian dipakai beberapa petugas.",
], [m("07-profil")])

head("2.4 Alur pencatatan trip tanpa muatan", 2)

head("08 Memilih status muatan", 3)
side([
    "Ketuk Mulai Trip di Beranda, pilih Ponton Tanpa Muatan, lalu ketuk Lanjut Pilih Rute. Petugas tidak menginput data kendaraan pada jenis trip ini.",
], [m("08-mulai_trip-kondisi kosong")])

head("09 Memilih rute", 3)
side([
    "Pastikan posisi petugas berada di dalam geofence yang sesuai. Pesan biru pada kartu Wilayah Aktif menampilkan titik dan rute yang diizinkan.",
    "Pilih rute pada bagian Sesuai Lokasi Anda, misalnya SBDZ ke SJRE, lalu ketuk Lanjut Ringkasan. Rute di luar geofence terkunci otomatis.",
], [m("09-pilih rute-kondisi kosong")])

head("10 Ringkasan dan dokumentasi foto", 3)
side([
    "Periksa rute dan status trip. Ambil Swafoto Petugas dan Foto Bukti Ponton Kosong. Ulangi mengambil foto bila hasilnya buram.",
    "Setelah kedua foto berstatus Tersimpan, gulir ke bawah lalu ketuk tombol pengiriman trip.",
], [m("10-ringkasan trip-kondisi kosong")])

head("11 Trip tercatat", 3)
side([
    "Halaman konfirmasi menampilkan ID Trip, rute, durasi, dan status Menunggu Sinkronisasi.",
    "Ketuk Sinkron bila server terhubung. Lihat Detail membuka rincian trip. Kembali ke Home menutup halaman ini.",
], [m("11-trip tercatat-kondisi kosong")])

head("2.5 Alur pencatatan trip dengan muatan", 2)

head("12 Memilih status muatan", 3)
side([
    "Ketuk Mulai Trip di Beranda. Aplikasi meminta pemilihan dermaga lebih dulu bila petugas memiliki lebih dari satu akses. Pilih Ponton dengan Muatan, lalu ketuk Lanjut Pilih Rute.",
], [m("12-mulai trip-ponton muatan")])

head("13 Memilih rute", 3)
side([
    "Pilih rute aktif yang sesuai dengan titik geofence pada bagian Sesuai Lokasi Anda, lalu ketuk Lanjut Input Kendaraan.",
], [m("13-pilih rute-ponton muatan")])

head("14 Menginput data kendaraan", 3)
side([
    "Lengkapi empat kolom wajib. Indikator di kanan atas menunjukkan progres 0 dari 4.",
    "Kategori menentukan asal kendaraan, yaitu Internal, Lokal, atau Eksternal. Jenis Kendaraan memilih tipe unit, seperti Truk 7 Ton atau Pickup.",
    "Foto Kendaraan membuka kamera untuk memotret bagian depan kendaraan. No. Polisi menerima nomor plat kendaraan.",
    "Tombol simpan aktif setelah keempat kolom terisi. Ulangi pengisian untuk unit berikutnya dalam satu ponton.",
], [m("14-input kendaraan-ponton muatan")])

head("15 Ringkasan dan dokumentasi foto", 3)
side([
    "Periksa daftar unit kendaraan. Tambah menambah unit dan ikon pensil mengubah isian kendaraan.",
    "Ketuk Ambil pada kartu Swafoto Petugas dan Foto Bukti Muatan, lalu kirim trip.",
], [m("15-ringkasan trip-ponton muatan")])

head("2.6 Sinkronisasi dan pemantauan riwayat", 2)

head("16 Detail trip belum tersinkron", 3)
side([
    "Halaman ini menampilkan waktu, durasi, daftar unit, dan galeri foto kendaraan. Edit Trip dan Tambah Kendaraan masih tersedia.",
    "Panel kuning berisi tombol Sinkron untuk mengirim data ke server.",
], [m("16-kondisi trip belum sinkron")])

head("17 Daftar trip belum tersinkron", 3)
side([
    "Buka panel ini dari Beranda. Sinkron pada satu kartu mengirim trip itu. Sinkron Semua mengirim seluruh antrean sekaligus.",
], [m("17-halaman trip belum tersinkron")])

head("18 Riwayat setelah sinkron", 3)
side([
    "Trip yang terkirim berstatus Tersinkron di menu Riwayat dan masuk ke Dashboard Admin.",
    "Perubahan data di perangkat setelah sinkron tidak otomatis mengubah data yang sudah tersimpan di server.",
], [m("18-halaman history setelah sinkron")])

head("2.7 Troubleshooting aplikasi mobile", 2)
grid([
    ("Kendala di lapangan", "Tindakan"),
    ("Login gagal", "Hubungkan HP ke WiFi intranet kantor. Periksa alamat server, ID Petugas, dan PIN."),
    ("Tombol Mulai Trip tidak aktif", "Buka Riwayat dan selesaikan draft yang belum dikirim atau dibatalkan."),
    ("Rute tidak muncul atau terkunci", "Aktifkan GPS. Periksa titik geofence di Lokasi Aktif dan pastikan data master terbaru sudah diunduh."),
    ("Kamera gagal terbuka", "Berikan izin kamera pada aplikasi dan tutup aplikasi lain yang memakai kamera."),
    ("Trip gagal terkirim", "Buka Trip Belum Tersinkron lalu ketuk Sinkron atau Sinkron Semua. Antrean tetap tersimpan di perangkat."),
])

# --------------------------------------------------------------------------
head("3. Bagian 2: Dashboard admin web", 1)

head("3.1 Gambaran umum dan akses login", 2)
side([
    "Dashboard admin dibuka di browser kantor memakai alamat server yang ditentukan. Dashboard terhubung ke API server kantor.",
    "Masukkan Username dan Password admin, lalu ketuk Masuk.",
    "Bila password baru diubah, buka dashboard di tab baru dan login ulang. Bila muncul pesan Tidak bisa terhubung ke server, pastikan layanan API aktif dan jaringan stabil, lalu ketuk Coba Lagi.",
], [a("image38")], 2.0)

head("3.2 Struktur navigasi dashboard", 2)
grid([
    ("Menu atau halaman", "Fungsi utama"),
    ("Dashboard", "Pusat pemantauan trip harian, kartu statistik, rincian per golongan dan jenis, galeri foto, serta akses ke Pembatalan Trip."),
    ("Master Tarif", "Mengatur nominal tarif per jenis kendaraan dan per wilayah untuk status Internal, Lokal, dan Eksternal."),
    ("Master Plat", "Mendaftarkan nomor polisi kendaraan beserta status golongan bawaan."),
    ("Master Rute", "Mengelola rute asal dan tujuan serta titik koordinat dan radius geofence."),
    ("Master Dermaga", "Menambah, mengubah, atau menghapus dermaga di tiap wilayah."),
    ("Petugas", "Mengelola akun petugas, PIN, status aktif, dan akses wilayah serta dermaga."),
    ("Pengaturan", "Mengatur tema tampilan, batas umur draft trip, dan URL endpoint server."),
    ("Halaman khusus", "Pembatalan Trip dibuka dari kartu Total Trip. Statistik Server dibuka di http://alamat-server-kantor:8000/server."),
])

head("3.3 Pemantauan laporan dan rekapitulasi", 2)

head("Dashboard dan laporan trip", 3)
p("Dashboard menampilkan kartu statistik Total Trip, Ponton dengan Muatan, Ponton Tanpa Muatan, dan Pendapatan. Kartu Pendapatan memiliki tombol Show dan Hide Nominal.")
p("Filter yang tersedia adalah rentang tanggal Hari Ini, 7 Hari, 30 Hari, atau rentang kustom, ditambah Golongan, Jenis Kendaraan, Dermaga, dan Rute.")
p("Tabel hierarkis menampilkan Tanggal, Golongan, lalu Unit. Mode tampilannya Collapse All, Expand Header sebagai bawaan, dan Expand All. Server membatasi tampilan pada 1.000 trip terbaru. Persempit rentang tanggal bila batas tercapai.")

head("Detail kendaraan dan laporan spreadsheet", 3)
side([
    "Halaman ini dibuka dari tombol Detail Kendaraan atau akhiran URL #/sheet. Setiap baris mewakili satu unit kendaraan. Tautan lokasi dapat diklik untuk membuka Google Maps.",
    "Halaman diperbarui setiap 15 detik. Tombol .xlsx mengunduh laporan-trip-tanggal.xlsx.",
], [a("image18")], 2.0)

head("Rekap trip", 3)
side([
    "Halaman Rekap dibuka dari tombol Rekap pada Detail Kendaraan atau akhiran URL #/sheet/rekap. Halaman ini merangkum jumlah unit tanpa muatan, dengan muatan, dan pendapatan per golongan serta jenis kendaraan.",
    "Data dapat diekspor ke Excel dengan tombol .xlsx.",
], [a("image39")], 2.0)

head("Pembatalan trip", 3)
side([
    "Halaman ini menampilkan dokumen pembatalan dari petugas beserta alasannya. Kartu ringkasan menunjukkan alasan teratas. Rincian dikelompokkan per petugas dan tanggal.",
    "Tombol Ekspor .xlsx mengunduh data pembatalan.",
], [a("image15")], 2.0)

head("3.4 Pengelolaan data master dan pengaturan", 2)

head("Master tarif", 3)
side([
    "Master Tarif mengatur tarif per wilayah dan jenis kendaraan. Golongan Internal tetap Rp 0 dan terkunci.",
    "Klik sel Lokal, Ada Muatan, atau Kosong, ketik nominal baru, lalu tekan Enter. Perubahan hanya berlaku untuk trip baru dan tidak mengubah trip lama.",
], [a("image40")], 2.0)

head("Master plat", 3)
side([
    "No. Plat wajib diisi. Pemilik opsional. Form juga memuat Region Asal dan Status golongan.",
    "Daftarkan status Internal dengan benar agar kendaraan tidak dikenakan tagihan saat petugas menginputnya.",
], [a("image4")], 2.0)

head("Master rute dan geofence", 3)
side([
    "Untuk menambah rute, pilih Dermaga, isi Nama Rute, kode lokasi Asal, dan kode lokasi Tujuan, lalu ketuk Tambah Rute.",
    "Untuk geofence, ketuk Geofence pada baris rute, lalu Tambah Titik Geofence. Isi Nama Lokasi, Dermaga, koordinat, Radius dengan bawaan 100 meter, dan Rute yang Diizinkan. Periksa pratinjau peta lalu ketuk Simpan.",
], [a("image3")], 2.0)

head("Master dermaga", 3)
side([
    "Dermaga baru ditambahkan pada wilayah yang sudah ditetapkan sistem. Isi Nama Dermaga dan Kode Dermaga dengan panjang 2 sampai 16 karakter tanpa spasi. Kode harus unik di dalam wilayah.",
    "Hindari menghapus dermaga yang masih dipakai rute atau petugas aktif.",
], [a("image2")], 2.0)

head("Master petugas", 3)
side([
    "Form petugas memuat Nama, PIN enam digit, status Aktif atau Nonaktif, serta akses Wilayah dan Dermaga.",
    "Petugas wajib memiliki minimal satu akses dermaga agar dapat memulai trip.",
], [a("image5")], 2.0)

head("Pengaturan dashboard", 3)
side([
    "Tampilan mengatur mode warna Terang atau Gelap, ukuran teks, dan warna aksen. Pengaturan ini tersimpan di browser admin.",
    "Batas Umur Draft Trip menentukan masa pengisian draft di aplikasi mobile, mulai dari 1 sampai 240 menit. Draft yang melewati batas dikunci dan hanya dapat dikirim atau dibatalkan.",
    "Endpoint mengatur serta menguji koneksi URL server API utama.",
], [a("image1")], 2.0)

head("3.5 Troubleshooting dashboard admin", 2)
grid([
    ("Kendala sistem", "Tindakan"),
    ("Pesan Tidak bisa terhubung ke server", "Pastikan layanan API server kantor berjalan dan jaringan lokal terhubung, lalu ketuk Coba Lagi."),
    ("Dashboard kosong atau data tidak muncul", "Periksa filter tanggal. Pastikan petugas sudah sinkron. Perlebar rentang tanggal lalu ketuk Refresh."),
    ("Perubahan tarif tidak mengubah laporan lama", "Tarif dikunci saat trip dikirim. Buat trip baru untuk memakai tarif terbaru."),
    ("Rute tidak muncul atau petugas selalu di luar area", "Periksa rute, koordinat, dan radius geofence di Master Rute. Pastikan GPS HP petugas aktif."),
    ("Dermaga gagal ditambahkan", "Pilih wilayah lebih dulu. Gunakan kode 2 sampai 16 karakter tanpa spasi yang belum dipakai di wilayah itu."),
    ("Ekspor Excel gagal", "Pastikan data sesuai filter tersedia dan browser mengizinkan unduhan berkas."),
    ("Data pembatalan tidak muncul", "Minta petugas terhubung ke jaringan dan sinkron, lalu periksa filter rentang waktu."),
])

doc.save(OUT)
print("tersimpan:", OUT)
