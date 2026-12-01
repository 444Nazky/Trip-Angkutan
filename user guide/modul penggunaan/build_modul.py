"""Buat ulang Modul Trip.docx.

Jalankan dari folder "user guide/modul penggunaan":
    python3 build_modul.py

Sumber gambar mobile: screenshots/mockup-no-bg/ (mockup iPhone tanpa background).
Sumber gambar admin: screenshots/admin/ (aset dashboard versi lama).
"""
from pathlib import Path
from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Pt, RGBColor

HERE = Path(__file__).resolve().parent
MOCK = HERE / "screenshots" / "mockup-no-bg"
OUT = HERE / "Modul Trip 2.docx"

ADMIN = HERE / "screenshots" / "admin"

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


def para(text="", *, bold=False, size=11, align=WD_ALIGN_PARAGRAPH.JUSTIFY,
         before=0, after=6, color=None, italic=False):
    p = doc.add_paragraph()
    p.alignment = align
    p.paragraph_format.space_before = Pt(before)
    p.paragraph_format.space_after = Pt(after)
    if text:
        r = p.add_run(text)
        r.bold = bold
        r.italic = italic
        r.font.size = Pt(size)
        r.font.name = "Calibri"
        if color:
            r.font.color.rgb = RGBColor(*color)
    return p


MOBILE_MODE = True
SECTION_TEXTS = []
SECTION_IMAGES = []
HEADING_PARA = None


def no_table_borders(table):
    borders = OxmlElement("w:tblBorders")
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        element = OxmlElement("w:" + edge)
        element.set(qn("w:val"), "nil")
        borders.append(element)
    table._tbl.tblPr.append(borders)


def wrap_text_right(run, width_inches, top_inches=0):
    """Gambar mengambang dengan Wrap text di sisi kanan, untuk Google Docs."""
    inlines = run._r.xpath(".//wp:inline")
    if not inlines:
        return
    inline = inlines[0]
    anchor = OxmlElement("wp:anchor")
    for key, value in {
        "distT": "114300", "distB": "114300", "distL": "114300", "distR": "114300",
        "simplePos": "0", "relativeHeight": "0", "behindDoc": "0",
        "locked": "0", "layoutInCell": "1", "hidden": "0", "allowOverlap": "0",
    }.items():
        anchor.set(key, value)

    simple = OxmlElement("wp:simplePos")
    simple.set("x", "0")
    simple.set("y", "0")

    pos_h = OxmlElement("wp:positionH")
    pos_h.set("relativeFrom", "column")
    offset_h = OxmlElement("wp:posOffset")
    offset_h.text = str(int((6.5 - width_inches - 0.2) * 914400))
    pos_h.append(offset_h)

    pos_v = OxmlElement("wp:positionV")
    pos_v.set("relativeFrom", "paragraph")
    offset_v = OxmlElement("wp:posOffset")
    offset_v.text = str(int(top_inches * 914400))
    pos_v.append(offset_v)

    effect = OxmlElement("wp:effectExtent")
    for side in ("l", "t", "r", "b"):
        effect.set(side, "0")

    wrap = OxmlElement("wp:wrapSquare")
    wrap.set("wrapText", "bothSides")
    for key in ("distT", "distB", "distL", "distR"):
        wrap.set(key, "114300")

    for element in (
        simple, pos_h, pos_v, inline.find(qn("wp:extent")), effect, wrap,
        inline.find(qn("wp:docPr")), inline.find(qn("wp:cNvGraphicFramePr")),
        inline.find(qn("a:graphic")),
    ):
        if element is not None:
            anchor.append(element)
    inline.getparent().replace(inline, anchor)


def flush_mobile_section():
    """Tulis bagian mobile sebagai tabel dua kolom dengan teks rata kanan-kiri."""
    if not MOBILE_MODE:
        return

    if SECTION_IMAGES:
        table = doc.add_table(rows=1, cols=2)
        no_table_borders(table)
        table.autofit = False
        table.columns[0].width = Inches(4.3)
        table.columns[1].width = Inches(2.2)
        left, right = table.rows[0].cells
        left.width = Inches(4.3)
        right.width = Inches(2.2)
        for text in SECTION_TEXTS:
            p = left.add_paragraph(text)
            p.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
            p.paragraph_format.space_after = Pt(6)
            p.paragraph_format.line_spacing = 1.15
        width = 1.9 if len(SECTION_IMAGES) == 1 else 1.5
        for path in SECTION_IMAGES:
            p = right.add_paragraph()
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER
            p.paragraph_format.space_after = Pt(4)
            p.add_run().add_picture(str(path), width=Inches(width))
    else:
        for text in SECTION_TEXTS:
            para(text)

    SECTION_TEXTS.clear()
    SECTION_IMAGES.clear()


def part(text):
    global MOBILE_MODE
    flush_mobile_section()
    MOBILE_MODE = text.startswith("Bagian 1")
    para(text, bold=True, size=14, before=14, after=8,
         align=WD_ALIGN_PARAGRAPH.LEFT)


def section(text):
    global HEADING_PARA
    flush_mobile_section()
    HEADING_PARA = para(text, bold=True, size=12, before=10, after=5,
                        align=WD_ALIGN_PARAGRAPH.LEFT)


def body(text):
    if MOBILE_MODE:
        SECTION_TEXTS.append(text)
    else:
        para(text)


def image(path, caption, width=3.15, admin=False):
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_before = Pt(4)
    p.paragraph_format.space_after = Pt(2)
    p.add_run().add_picture(str(path), width=Inches(6.0 if admin else width))
    para("Gambar " + caption, size=8.5, align=WD_ALIGN_PARAGRAPH.CENTER,
         after=8, color=(90, 90, 90), italic=True)


def mobile(name, caption=""):
    if MOBILE_MODE:
        SECTION_IMAGES.append(MOCK / (Path(name).stem + ".jpg"))


def admin(name, caption):
    image(ADMIN / name, caption, admin=True)


# --------------------------------------------------------------------------
# Pembuka
# --------------------------------------------------------------------------
para("Panduan penggunaan aplikasi Trip Angkutan", bold=True, size=18,
     align=WD_ALIGN_PARAGRAPH.CENTER, before=0, after=10)

body("Panduan ini menjelaskan cara memakai aplikasi Trip Angkutan dari dua sisi. "
     "Petugas lapangan memakai aplikasi mobile untuk mencatat trip. "
     "Admin kantor memakai dashboard untuk memeriksa trip, mengatur data master, "
     "dan membuat laporan.")

body("Aplikasi mobile menyimpan trip di perangkat lebih dulu. "
     "Petugas mengirim data ke server dengan mengetuk Sinkron. "
     "Cara ini membuat petugas tetap bisa mencatat trip saat jaringan terputus.")

body("Beberapa istilah dipakai berulang dalam panduan ini. "
     "Trip adalah satu perjalanan yang dicatat petugas. "
     "Status muatan menyatakan kondisi ponton, yaitu Ponton Tanpa Muatan atau "
     "Ponton dengan Muatan. "
     "Kategori kendaraan menyatakan asal kendaraan, yaitu Internal, Lokal, atau "
     "Eksternal. "
     "Wilayah adalah area kerja petugas. "
     "Dermaga adalah titik bongkar muat di dalam wilayah. "
     "Rute adalah jalur dari satu kode lokasi ke kode lokasi lain. "
     "Geofence adalah batas area di sekitar titik lokasi. "
     "Aplikasi memakai geofence untuk memeriksa posisi petugas saat trip dimulai.")

# --------------------------------------------------------------------------
# Bagian 1
# --------------------------------------------------------------------------
part("Bagian 1: Aplikasi mobile untuk petugas lapangan")

section("Prasyarat sebelum memakai aplikasi")
body("Siapkan HP Android dengan aplikasi Trip Angkutan yang sudah terpasang. "
     "Siapkan koneksi WiFi intranet kantor untuk login pertama dan pengunduhan data master. "
     "Siapkan ID petugas dan PIN dari admin. "
     "Berikan izin lokasi dan kamera saat aplikasi memintanya. "
     "Siapkan ruang penyimpanan untuk foto trip.")

body("Urutan langkah di bawah ini mengikuti nomor pada berkas screenshot "
     "dokumentasi, dari 01 sampai 18. "
     "Dua berkas memakai nomor 05, sehingga keduanya ditulis sebagai 05a dan 05b.")

section("01 Halaman masuk")
body("Buka aplikasi Trip Angkutan. "
     "Halaman Masuk menampilkan status koneksi di bagian atas, kolom ID Petugas, "
     "kolom PIN, tombol Masuk, dan ikon mata untuk menampilkan PIN.")
body("Masukkan ID petugas dan PIN enam digit yang diberikan admin, lalu ketuk Masuk. "
     "Saat server dapat dihubungi, aplikasi memeriksa kredensial ke server. "
     "Saat server tidak dapat dihubungi, aplikasi memakai PIN lokal yang pernah "
     "tersimpan di perangkat. "
     "Login offline hanya berhasil untuk petugas yang sudah pernah login di perangkat itu.")
mobile("01-login_page.png", "01. Halaman masuk aplikasi.")

section("02 dan 03 Mengatur alamat server dari halaman masuk")
body("Ketuk ikon gerigi di pojok kanan atas halaman Masuk. "
     "Panel Pilih Endpoint terbuka di bagian bawah layar. "
     "Panel ini menampilkan server Intranet Kantor (LAN) yang sedang dipakai "
     "dengan alamat http://192.168.1.123:3000/api.")
body("Ketuk Simpan dan Terapkan untuk memakai alamat itu. "
     "Ketuk Tes Koneksi untuk memeriksa apakah server menjawab. "
     "Ketuk Simpan tanpa tes bila alamat ingin disimpan tanpa pemeriksaan. "
     "Ketuk Reset untuk kembali ke alamat bawaan.")
body("Untuk mengubah alamat, ketuk ikon pensil pada baris server. "
     "Isi nama server dan URL baru pada panel Edit Server, lalu ketuk Simpan Server. "
     "Panel memberi catatan bahwa antrean offline tetap tersimpan "
     "dan sinkronisasi dijalankan dari Beranda saat server terhubung.")
mobile("02-login_configuration.png", "02. Panel Pilih Endpoint di halaman masuk.")
mobile("03-login_configuration2.png", "03. Panel Edit Server untuk mengubah alamat.")

section("04 Beranda")
body("Setelah login, Beranda menampilkan kartu Siap bertugas? Mulai Trip Baru "
     "Sekarang dengan tombol Mulai Trip. "
     "Dua kartu di bawahnya menampilkan jumlah trip dan jumlah unit kendaraan "
     "yang tercatat di perangkat.")
body("Panel Trip belum tersinkron menampilkan tautan Lihat Semua. "
     "Bila semua trip sudah terkirim, panel menampilkan pesan Semua trip sudah tersinkron. "
     "Bilah navigasi bawah memuat lima menu, yaitu Beranda, Riwayat, Lokasi Aktif, "
     "Server, dan Profil.")
mobile("04-homescreen.png", "04. Halaman Beranda setelah login.")

section("05a Riwayat Trip saat belum ada trip")
body("Buka menu Riwayat. "
     "Halaman menampilkan status koneksi Online di kanan atas dan jumlah trip "
     "yang sudah tersinkron di bawah judul. "
     "Empat tab tersedia, yaitu Semua, Muatan, Kosong, dan Dibatalkan.")
body("Bila belum ada trip, halaman menampilkan pesan Belum ada trip dan keterangan "
     "bahwa trip tersinkron akan muncul di halaman ini. "
     "Catatan di bawah daftar menyebutkan bahwa hanya data tiga hari terakhir "
     "yang ditampilkan. Data lama tetap dapat diekspor.")
mobile("05-historyscreen.png", "05a. Riwayat Trip dalam keadaan kosong.")

section("05b Memeriksa Lokasi Aktif")
body("Buka menu Lokasi Aktif untuk melihat hasil pembacaan GPS dan geofence. "
     "Halaman menampilkan status Di dalam titik geofence beserta nama titik dan "
     "nilai radius dalam meter.")
body("Kartu Koordinat Perangkat menampilkan lintang, bujur, dan tingkat akurasi. "
     "Kartu Petugas menampilkan nama petugas dan wilayahnya. "
     "Tombol Perbarui membaca posisi ulang. "
     "Tombol Daftar Lokasi Aktif membuka daftar titik geofence yang tersimpan di perangkat.")
body("Emulator tidak menyediakan sinyal GPS. "
     "Pemeriksaan lokasi harus dilakukan pada HP Android dengan GPS aktif "
     "dan izin lokasi sudah diberikan.")
mobile("05-lokasi_aktif.png", "05b. Halaman Lokasi Aktif dengan status geofence.")

section("06 Mengatur alamat server lewat menu Server")
body("Buka menu Server pada bilah navigasi bawah. "
     "Halaman menampilkan panel Pilih Endpoint dengan server Intranet Kantor (LAN) "
     "berstatus Aktif dan alamat http://192.168.1.123:3000/api.")
body("Ketuk Simpan dan Terapkan untuk memakai alamat tersebut. "
     "Gunakan Tes Koneksi untuk memastikan server menjawab sebelum mengirim trip.")
mobile("06-konfigurasi_server.png", "06. Halaman Server dengan endpoint aktif.")

section("07 Profil petugas")
body("Buka menu Profil. "
     "Kartu profil menampilkan nama petugas, username, wilayah, jumlah trip, "
     "jumlah kendaraan, dan label Region Locked. "
     "Wilayah terkunci pada saat login pertama. "
     "Petugas tidak dapat memilih wilayah lain sebelum data perangkat direset.")
body("Kartu Koneksi menampilkan status jaringan intranet. "
     "Kartu Data Loka menyediakan Ekspor Data Trip berupa berkas ZIP terenkripsi "
     "yang berisi data trip dan foto.")
body("Kartu Pembaruan Aplikasi menampilkan versi APK yang terpasang dan tombol Cek Update. "
     "Tombol Ganti Petugas dipakai bila satu HP dipakai bergantian oleh beberapa petugas.")
mobile("07-profil.png", "07. Halaman Profil Petugas.")

section("08 Memilih status muatan untuk trip tanpa muatan")
body("Ketuk Mulai Trip di Beranda. "
     "Halaman Status Muatan menampilkan dua pilihan, yaitu Ponton Tanpa Muatan "
     "dan Ponton dengan Muatan.")
body("Pilih Ponton Tanpa Muatan, lalu ketuk Lanjut Pilih Rute. "
     "Pada jenis trip ini, petugas tidak mengisi kendaraan. "
     "Petugas hanya memilih rute, mengambil swafoto, dan mengambil foto bukti ponton kosong.")
mobile("08-mulai_trip-kondisi kosong.png", "08. Status Muatan, pilihan tanpa muatan.")

section("09 Memilih rute untuk trip tanpa muatan")
body("Halaman Pilih Rute menampilkan keterangan Trip kosong pilih rute perjalanan "
     "dan kartu WILAYAH AKTIF berisi nama dermaga dan wilayah.")
body("Pesan biru menunjukkan titik geofence yang sedang aktif dan rute yang "
     "sesuai dengan lokasi petugas. "
     "Bagian SESUAI LOKASI ANDA menampilkan rute yang boleh dipilih. "
     "Rute di luar area ditampilkan dalam keadaan terkunci.")
body("Pilih rute SBDZ ke SJRE, lalu ketuk Lanjut Ringkasan. "
     "Tombol lanjut tidak aktif bila lokasi petugas belum berada di dalam geofence "
     "yang mengizinkan rute itu.")
mobile("09-pilih rute-kondisi kosong.png", "09. Pilih Rute untuk trip tanpa muatan.")

section("10 Ringkasan trip tanpa muatan")
body("Halaman Ringkasan menampilkan kartu RUTE dengan status Ponton tanpa muatan, "
     "rute SBDZ ke SJRE, dan tangkap layar kode rute.")
body("Kartu Swafoto Petugas dan kartu Foto Bukti Ponton Kosong masing-masing "
     "menampilkan status Tersimpan dan tombol Ulangi. "
     "Petugas dapat mengambil ulang foto bila hasilnya kurang jelas.")
body("Gulir ke bawah, lalu ketuk tombol pengiriman trip tanpa muatan. "
     "Tombol pengiriman tidak aktif bila swafoto atau foto bukti belum tersedia.")
mobile("10-ringkasan trip-kondisi kosong.png", "10. Ringkasan trip tanpa muatan.")

section("11 Trip tanpa muatan tercatat")
body("Setelah dikirim, aplikasi menampilkan halaman Trip Tercatat. "
     "Halaman ini menunjukkan ID trip, rute, durasi, kondisi Kosong, "
     "dan keterangan Tanpa kendaraan.")
body("Panel Menunggu Sinkronisasi menampilkan tanggal, jam, keterangan Tersimpan di perangkat, "
     "dan arahan Sinkronkan dari Beranda. "
     "Tombol Sinkron mengirim trip saat server dapat dihubungi. "
     "Tombol Lihat Detail membuka detail trip, dan tombol Kembali ke Home "
     "menutup halaman ini.")
mobile("11-trip tercatat-kondisi kosong.png", "11. Halaman Trip Tercatat untuk trip kosong.")

section("12 Memilih status muatan untuk trip dengan muatan")
body("Ketuk Mulai Trip di Beranda, lalu pilih Ponton dengan Muatan pada halaman Status Muatan. "
     "Ketuk Lanjut Pilih Rute. "
     "Bila petugas memiliki lebih dari satu dermaga, aplikasi meminta pemilihan "
     "dermaga sebelum halaman Status Muatan terbuka.")
mobile("12-mulai trip-ponton muatan.png", "12. Status Muatan, pilihan dengan muatan.")

section("13 Memilih rute untuk trip dengan muatan")
body("Halaman Pilih Rute menampilkan keterangan Rute dari DERMAGA SEBERUANG (SJRE) "
     "dan kartu WILAYAH AKTIF. "
     "Rute SBDZ ke SJRE berada di bagian SESUAI LOKASI ANDA dan sudah dipilih.")
body("Ketuk Lanjut Input Kendaraan untuk membuka form kendaraan. "
     "Rute lain yang terkunci tidak dapat dipilih selama lokasi petugas tidak "
     "berada di titik geofence yang mengizinkan rute itu.")
mobile("13-pilih rute-ponton muatan.png", "13. Pilih Rute untuk trip dengan muatan.")

section("14 Menginput kendaraan")
body("Halaman Input Kendaraan menampilkan penghitung 0/4 dan keterangan Semua kolom wajib diisi. "
     "Empat kolom yang harus dilengkapi adalah Kategori, Jenis Kendaraan, "
     "Foto Kendaraan, dan No. Polisi.")
body("Pilih Kategori terlebih dahulu, lalu pilih Jenis Kendaraan. "
     "Ketuk area Foto Kendaraan untuk membuka kamera dan ambil foto kendaraan dari depan. "
     "Ketik nomor polisi pada kolom No. Polisi.")
body("Tombol di bawah form belum aktif selama salah satu kolom kosong. "
     "Setelah keempat kolom terisi, ketuk tombol itu untuk menyimpan kendaraan. "
     "Untuk menambah unit lain, ulangi pengisian empat kolom tersebut.")
mobile("14-input kendaraan-ponton muatan.png", "14. Form Input Kendaraan dengan empat kolom wajib.")

section("15 Ringkasan trip dengan muatan")
body("Halaman Ringkasan menampilkan rute SBDZ ke SJRE, status Ponton dengan muatan, "
     "dan daftar kendaraan. "
     "Contoh pada gambar menampilkan dua unit, yaitu KT 7272 BSH dengan kategori "
     "Internal dan KT 7272 BHW dengan kategori Eksternal.")
body("Tombol Tambah menambah kendaraan. "
     "Ikon pensil pada setiap kartu kendaraan membuka isian kendaraan itu untuk diubah. "
     "Kartu Swafoto Petugas dan Foto Bukti Muatan masih berstatus Wajib diambil.")
body("Ketuk Ambil pada kedua kartu itu sebelum mengirim trip. "
     "Aplikasi menampilkan pesan Swafoto petugas belum diambil bila salah satu foto belum ada.")
mobile("15-ringkasan trip-ponton muatan.png", "15. Ringkasan trip dengan muatan.")

section("16 Detail trip yang belum tersinkron")
body("Halaman detail trip menampilkan ID trip, rute, status muatan, "
     "tombol Edit Trip, dan tombol Tambah Kendaraan.")
body("Panel kuning menampilkan pesan Trip belum tersinkron ke server dan tombol Sinkron. "
     "Ketuk Sinkron bila server sudah dapat dihubungi.")
body("Bagian berikutnya menampilkan Tanggal, Jam Mulai, Durasi, dan Petugas. "
     "Detail Kendaraan mencantumkan jumlah unit, jenis, kategori, dan nomor polisi. "
     "Foto Kendaraan menampilkan foto yang sudah diambil petugas.")
mobile("16-kondisi trip belum sinkron.png", "16. Detail trip yang belum tersinkron.")

section("17 Daftar trip yang belum tersinkron")
body("Buka panel Trip belum tersinkron di Beranda atau buka detail trip, lalu ketuk Sinkron. "
     "Halaman Trip Belum Tersinkron menampilkan jumlah trip yang menunggu kirim.")
body("Tombol Sinkron Semua mengirim seluruh trip dalam daftar. "
     "Tombol Sinkron pada satu kartu mengirim hanya trip itu. "
     "Setiap kartu menampilkan status MENUNGGU, tanggal, jam, nama petugas, "
     "jumlah unit, dan status muatan.")
mobile("17-halaman trip belum tersinkron.png", "17. Daftar trip yang menunggu sinkron.")

section("18 Riwayat setelah sinkron")
body("Setelah trip berhasil dikirim, buka menu Riwayat. "
     "Jumlah trip tersinkron di bagian atas bertambah dan setiap kartu menampilkan "
     "status Tersinkron.")
body("Tab Semua, Muatan, Kosong, dan Dibatalkan dapat dipakai untuk menyaring daftar. "
     "Halaman tetap menampilkan batas tiga hari terakhir dan keterangan bahwa "
     "data lama tetap dapat diekspor.")
body("Trip yang sudah tersinkron tampil di dashboard admin melalui laporan trips. "
     "Perubahan pada trip lama tidak otomatis mengubah data yang sudah tersimpan di server.")
mobile("18-halaman history setelah sinkron.png", "18. Riwayat Trip setelah sinkron.")

section("Catatan lapangan untuk aplikasi mobile")
body("Bila login gagal, periksa alamat server, sambungkan HP ke WiFi intranet, "
     "lalu periksa ID petugas dan PIN. "
     "Bila tombol Mulai Trip tidak tersedia, cek Riwayat untuk mencari draft yang "
     "belum dikirim atau dibatalkan.")
body("Bila rute tidak muncul, periksa GPS, status geofence pada menu Lokasi Aktif, "
     "dan data master yang sudah diunduh petugas. "
     "Bila kamera tidak terbuka, berikan izin kamera dan tutup aplikasi lain "
     "yang sedang memakai kamera.")
body("Bila trip gagal dikirim, buka halaman Trip Belum Tersinkron, lalu ketuk "
     "Sinkron atau Sinkron Semua. "
     "Antrean tetap tersimpan di perangkat sampai pengiriman berhasil.")

# --------------------------------------------------------------------------
# Bagian 2: admin. Teks dan gambar dipertahankan dari modul sebelumnya.
# --------------------------------------------------------------------------
part("Bagian 2: Dashboard admin")

section("Tentang Dashboard Admin")
body("Dashboard admin digunakan untuk memantau trip yang dikirim petugas, melihat "
     "laporan, rekap, dan grafik, mengatur master tarif, plat, rute, dermaga, dan "
     "petugas, memantau pembatalan trip, mengatur pengaturan aplikasi mobile "
     "termasuk batas umur draft, serta melihat statistik server.")
body("Dashboard diakses melalui browser pada alamat yang diberikan admin. "
     "Dashboard membutuhkan koneksi ke API server kantor. "
     "Jika API tidak berjalan, dashboard menampilkan pesan Tidak bisa terhubung ke server.")
admin("image38.png", "19. Tampilan dashboard admin.")

section("Login Dashboard Admin")
body("Buka alamat dashboard admin di browser. "
     "Jika diminta login, masukkan username dan password admin, lalu ketuk Masuk. "
     "Jika login berhasil, dashboard terbuka pada halaman Dashboard.")
body("Jika muncul pesan Login admin gagal, periksa username dan password. "
     "Jika password baru saja diubah, buka dashboard di tab baru dan gunakan "
     "kredensial baru, lalu ketuk Masuk Ulang. "
     "Jika muncul pesan Tidak bisa terhubung ke server, pastikan layanan API di "
     "server kantor berjalan, periksa koneksi jaringan, lalu ketuk Coba Lagi.")

section("Navigasi Dashboard")
body("Menu di sisi kiri dashboard terdiri dari Dashboard, Master Tarif, Master Plat, "
     "Master Rute, Master Dermaga, Petugas, dan Pengaturan. "
     "Menu Dashboard menampilkan laporan trip, statistik, breakdown, foto, "
     "dan akses ke pembatalan trip. "
     "Master Tarif mengatur tarif per jenis kendaraan dan per wilayah. "
     "Master Plat mendaftarkan plat kendaraan dan statusnya. "
     "Master Rute mengatur rute dan titik geofence. "
     "Master Dermaga mengatur dermaga di setiap wilayah. "
     "Petugas mengatur akun petugas, PIN, wilayah, dan akses dermaga. "
     "Pengaturan mengatur tampilan dashboard, batas umur draft, dan endpoint.")
body("Di layar kecil, menu dibuka melalui tombol garis tiga di kiri atas. "
     "Halaman Pembatalan Trip tidak tampil langsung di sidebar. "
     "Untuk membukanya, buka Dashboard lalu ketuk Buka Pemantauan pada kartu Total Trip. "
     "Halaman Statistik Server juga tidak tampil di sidebar dan dibuka melalui "
     "alamat http://alamat-server-kantor:8000/server.")

section("Dashboard dan Laporan Trip")
body("Halaman Dashboard berfungsi sebagai pusat pemantauan trip. "
     "Halaman ini menampilkan status koneksi, tombol Refresh, dan akses ke halaman "
     "Detail Kendaraan di bagian atas.")
body("Data kartu statistik, breakdown, dan tabel dapat disaring berdasarkan "
     "rentang tanggal, dari dan sampai, atau pintasan Hari Ini, 7 Hari, dan 30 Hari. "
     "Filter lain yang tersedia adalah Golongan, Jenis Kendaraan, Dermaga, dan Rute. "
     "Empat kartu statistik utama menampilkan Total Trip, Trip Bermuatan, "
     "Trip Tanpa Muatan, dan Pendapatan. "
     "Kartu Total Trip memuat rincian trip berhasil, trip dibatalkan, "
     "dan akses ke Pembatalan Trip. "
     "Kartu Pendapatan memiliki tombol Show dan Hide Nominal. "
     "Breakdown Summary Card dapat beralih antara Golongan dan Jenis Kendaraan.")
body("Tabel laporan di bagian bawah tersusun secara hierarkis dari Tanggal, "
     "Golongan, lalu baris Kendaraan. "
     "Mode tampilannya ada tiga, yaitu Collapse All, Expand Header sebagai mode "
     "bawaan, dan Expand All. "
     "Tabel memuat nomor trip, waktu, lokasi, petugas, detail kendaraan, tarif "
     "yang dapat disembunyikan, serta galeri dan pratinjau foto dokumentasi. "
     "Server menampilkan maksimal 1.000 trip terbaru. "
     "Bila batas tercapai, dashboard meminta rentang tanggal dipersempit agar "
     "perhitungan tetap akurat.")

section("Detail Kendaraan atau Laporan Spreadsheet")
body("Halaman Detail Kendaraan menampilkan data yang lebih rinci daripada Dashboard. "
     "Setiap baris mewakili satu unit kendaraan, bukan satu trip. "
     "Halaman ini dibuka dari tombol Detail Kendaraan pada Dashboard atau melalui "
     "alamat dashboard dengan tambahan #/sheet.")
body("Filter terdiri dari Dari dan Sampai, pintasan Hari Ini, 7 Hari, dan 30 Hari, "
     "pencarian berdasarkan nomor trip, plat, petugas, atau rute, filter Golongan, "
     "filter Jenis Kendaraan, filter Status Muatan, dan tombol Reset.")
body("Tabel menampilkan No Trip, Tanggal, Jam, Tempat atau Wilayah, Asal, Tujuan, "
     "Petugas, No Polisi, Jenis Kendaraan, Kategori, Status Muatan, Tarif, Foto, "
     "dan Lokasi. "
     "Lokasi dapat diklik untuk membuka Google Maps. "
     "Data dikelompokkan per tanggal. "
     "Setiap kelompok menampilkan subtotal pendapatan. "
     "Bagian bawah tabel menampilkan total trip, total unit, dan total pendapatan. "
     "Halaman ini diperbarui otomatis setiap 15 detik selama tab browser terlihat.")
body("Untuk mengekspor ke Excel, ketuk tombol .xlsx. "
     "Berkas diunduh dengan nama laporan-trip-tanggal.xlsx dan berisi informasi "
     "laporan, header kolom, satu baris per kendaraan, serta baris total.")
admin("image18.png", "20. Halaman Detail Kendaraan.")

section("Rekap Trip")
body("Halaman Rekap menampilkan ringkasan jumlah kendaraan dan pendapatan per "
     "golongan dan jenis kendaraan. "
     "Halaman ini dibuka dari tombol Rekap pada halaman Detail Kendaraan atau "
     "melalui alamat dashboard dengan tambahan #/sheet/rekap.")
body("Filter pada halaman Rekap terdiri dari Dari dan Sampai, pintasan Hari Ini, "
     "7 Hari, dan 30 Hari, filter Rute, filter Golongan, dan tombol Reset. "
     "Tabel menampilkan Golongan, Jenis Kendaraan, Tanpa Muatan, Dengan Muatan, "
     "Total Kendaraan, dan Total Pendapatan. "
     "Setiap golongan memiliki baris Total golongan. "
     "Bagian bawah menampilkan Total All Golongan.")
body("Ketuk tombol .xlsx untuk mengunduh rekap dalam format Excel. "
     "Server mengirim maksimal 1.000 trip terbaru. "
     "Bila muncul peringatan batas data, persempit rentang tanggal agar total akurat.")
admin("image39.png", "21. Halaman Rekap Trip.")

section("Pembatalan Trip")
body("Halaman ini menampilkan dokumen pembatalan yang dikirim petugas dari aplikasi mobile. "
     "Untuk membukanya, buka Dashboard lalu ketuk Buka Pemantauan pada kartu Total Trip.")
body("Filter Rentang memilih rentang waktu pembatalan. "
     "Tombol Muat ulang memuat data dari server. "
     "Tombol Ekspor .xlsx mengunduh data pembatalan ke Excel. "
     "Tombol Tutup kembali ke Dashboard. "
     "Tombol Collapse All, Expand Header, dan Expand All mengatur tampilan daftar.")
body("Kartu ringkasan menampilkan Total Pembatalan, Golongan dan Jenis Kendaraan, "
     "Alasan Teratas, dan Petugas. "
     "Daftar rincian dikelompokkan berdasarkan petugas, lalu tanggal. "
     "Satu baris mewakili satu kendaraan. "
     "Kolom yang ditampilkan adalah No Trip atau Info Group, Waktu Batal, Golongan, "
     "Jenis Kendaraan, No Polisi, Petugas Autorisasi, dan Foto. "
     "Klik baris untuk melihat alasan yang diketik petugas dan rincian kendaraan.")
admin("image15.png", "22. Halaman Pembatalan Trip.")

section("Master Tarif")
body("Halaman Master Tarif mengatur harga per jenis kendaraan dan per wilayah. "
     "Halaman terdiri dari status server, filter Wilayah, Master Jenis Kendaraan, "
     "kartu jenis kendaraan, tabel tarif per wilayah, dan panel Tambah atau Edit Tarif.")
body("Kolom tarif terdiri dari Jenis Kendaraan, Internal, Lokal, Ada Muatan, "
     "Kosong, dan Aksi. "
     "Internal selalu Rp 0 dan terkunci karena kendaraan internal tidak ditagih. "
     "Lokal adalah tarif kendaraan lokal di wilayah itu. "
     "Bila kolom Lokal diisi 0, sistem memakai tarif lokal wilayah. "
     "Ada Muatan adalah tarif eksternal untuk kendaraan bermuatan. "
     "Kosong adalah tarif eksternal untuk kendaraan tanpa muatan. "
     "Tanda titik biru di samping nama jenis kendaraan menandakan baris tarif "
     "wilayah itu sudah tersimpan.")
body("Untuk mengubah tarif, cari wilayah dan jenis kendaraan, klik angka pada sel "
     "Lokal, Ada Muatan, atau Kosong, ketik nominal baru, lalu tekan Enter atau "
     "klik di luar sel. "
     "Perubahan langsung disimpan ke server.")
body("Perubahan tarif hanya berlaku untuk trip berikutnya. "
     "Trip yang sudah terkirim memakai harga yang tercatat saat trip dikirim. "
     "Laporan tidak menghitung ulang tarif lama.")
admin("image40.png", "23. Halaman Master Tarif.")

section("Master Plat")
body("Halaman Master Plat mendaftarkan nomor plat kendaraan dan statusnya. "
     "Form daftar plat terdiri dari No Plat yang wajib, Pemilik yang opsional, "
     "Region Asal, dan Status.")
body("Status internal berarti kendaraan internal perusahaan dengan tarif Rp 0. "
     "Status lokal berarti kendaraan lokal wilayah dengan tarif lokal wilayah. "
     "Status eksternal berarti kendaraan dari luar wilayah dengan tarif eksternal wilayah.")
body("Untuk menambah plat, isi No Plat, isi Pemilik bila perlu, pilih Region Asal, "
     "pilih Status, lalu ketuk tombol simpan. "
     "Untuk mengubah atau menghapus plat, ketuk Edit atau Hapus pada baris plat. "
     "Plat internal tidak dikenakan tarif saat diinput petugas, sehingga status "
     "plat harus benar agar tarif trip sesuai.")
admin("image4.png", "24. Halaman Master Plat.")

section("Master Rute dan Geofence")
body("Halaman Master Rute mengatur rute per wilayah atau dermaga dan titik geofence. "
     "Untuk menambah rute, pada form Tambah Rute Baru pilih Dermaga, isi Nama Rute, "
     "isi Asal dengan kode lokasi, isi Tujuan dengan kode lokasi, lalu ketuk Tambah Rute. "
     "Rute baru langsung tersimpan ke database dan dipakai aplikasi petugas "
     "setelah sinkronisasi.")
body("Tabel rute dikelompokkan berdasarkan Region, lalu Dermaga. "
     "Setiap baris memiliki tombol Edit, Geofence, dan Hapus.")
body("Geofence menentukan tempat petugas boleh memulai atau menyelesaikan trip dan "
     "rute mana yang muncul di aplikasi. "
     "Pada baris rute, ketuk Geofence. "
     "Panel Titik Geofence terbuka. "
     "Ketuk Tambah Titik Geofence, lalu isi Nama Lokasi, pilih Dermaga, isi Latitude "
     "dan Longitude secara manual atau tempel link Google Maps lalu ketuk Isi Otomatis. "
     "Isi Radius dalam meter dengan bawaan 100 meter, isi Keterangan bila perlu, "
     "dan isi Rute yang Diizinkan berupa daftar kode rute yang boleh dipakai di titik itu. "
     "Periksa pratinjau peta, lalu ketuk Simpan.")
admin("image3.png", "25. Halaman Master Rute dan Geofence.")

section("Master Dermaga")
body("Halaman Master Dermaga mengatur dermaga di setiap wilayah. "
     "Untuk menambah dermaga, pilih Wilayah, isi Nama Dermaga, isi Kode Dermaga "
     "dengan panjang 2 sampai 16 karakter tanpa spasi dan unik di dalam satu wilayah, "
     "lalu ketuk Tambah Dermaga.")
body("Daftar dermaga dikelompokkan per wilayah dan menampilkan nama dermaga, kode, "
     "jumlah rute, dan jumlah petugas. "
     "Kolom pencarian mencari nama atau kode dermaga. "
     "Setiap baris memiliki tombol Ubah nama dan Hapus.")
body("Wilayah tidak dapat ditambahkan dari dashboard karena sudah ditetapkan sistem. "
     "Dermaga baru ditambahkan di bawah wilayah yang sudah ada. "
     "Dermaga yang masih dipakai rute atau petugas sebaiknya tidak dihapus sebelum "
     "data terkait dipindahkan.")
admin("image2.png", "26. Halaman Master Dermaga.")

section("Master Petugas")
body("Halaman Petugas mengatur akun petugas lapangan. "
     "Untuk menambah petugas, ketuk Tambah Petugas, isi Nama, pilih Wilayah, "
     "centang Dermaga yang boleh diakses, isi PIN enam digit, lalu ketuk Simpan.")
body("Untuk mengedit petugas, buka menu aksi pada baris petugas dan pilih Edit. "
     "Ubah Nama, Wilayah yang dapat dipilih lebih dari satu, Dermaga yang mengikuti "
     "wilayah yang dicentang, dan PIN Baru bila PIN ingin diganti. "
     "Setelah itu ketuk Update.")
body("Status Aktif membuat petugas dapat login. "
     "Status Nonaktif membuat petugas tidak dapat login ke aplikasi mobile. "
     "Gunakan menu aksi untuk mengubah status atau menghapus petugas.")
body("Petugas dapat memiliki akses ke lebih dari satu wilayah dan lebih dari satu "
     "dermaga, termasuk dermaga di wilayah berbeda. "
     "Saat petugas memiliki lebih dari satu dermaga, aplikasi mobile meminta "
     "pemilihan dermaga pada awal trip. "
     "Petugas harus memiliki minimal satu akses dermaga agar bisa memulai trip.")
admin("image5.png", "27. Halaman Master Petugas.")

section("Pengaturan Dashboard")
body("Halaman Pengaturan memiliki tiga bagian, yaitu Tampilan, Batas Umur Draft Trip, "
     "dan Endpoint.")
body("Bagian Tampilan mengatur mode warna Terang atau Gelap, ukuran tampilan, "
     "warna aksen dashboard, dan tombol Reset untuk kembali ke tampilan bawaan. "
     "Pengaturan tampilan disimpan di perangkat dan hanya berlaku untuk dashboard admin.")
body("Bagian Batas Umur Draft Trip mengatur berapa lama draft trip boleh diisi di "
     "aplikasi mobile. "
     "Isi Batas dalam menit dengan nilai 1 sampai 240, lalu ketuk Simpan Pengaturan. "
     "Nilai berlaku di perangkat petugas saat aplikasi dibuka. "
     "Perangkat offline memakai nilai terakhir yang berhasil ditarik. "
     "Draft yang melewati batas dikunci dan petugas hanya dapat mengirim atau membatalkan.")
body("Bagian Endpoint mengatur alamat server yang dipakai dashboard. "
     "Pilih endpoint yang tersedia atau isi URL manual, ketuk Simpan dan Terapkan, "
     "lalu gunakan Tes Koneksi untuk memastikan server merespons.")
admin("image1.png", "28. Halaman Pengaturan Dashboard.")

section("Troubleshooting Dashboard Admin")
body("Bila muncul pesan Tidak bisa terhubung ke server, layanan API di server "
     "kantor tidak berjalan atau jaringan terputus. "
     "Pastikan layanan API aktif, periksa jaringan, lalu ketuk Coba Lagi.")
body("Bila dashboard kosong atau laporan tidak muncul, periksa filter tanggal, "
     "status sinkronisasi trip, dan status server. "
     "Perluas rentang tanggal, tekan Refresh, lalu periksa batas 1.000 trip terbaru.")
body("Bila perubahan tarif tidak mengubah trip lama, hal itu sesuai dengan "
     "perilaku sistem karena trip lama memakai tarif saat trip dikirim. "
     "Buat trip baru untuk memakai tarif baru.")
body("Bila rute tidak muncul di aplikasi petugas, periksa Master Rute, titik "
     "geofence, dan status sinkronisasi. "
     "Bila petugas selalu dianggap di luar area, periksa koordinat dan radius geofence, "
     "lalu minta petugas menyalakan GPS.")
body("Bila dermaga tidak bisa ditambahkan, periksa wilayah yang dipilih dan kode "
     "dermaga yang dipakai. "
     "Bila ekspor Excel gagal, periksa data pada filter dan izinkan unduhan di browser. "
     "Bila pembatalan tidak muncul, minta petugas menyambungkan perangkat lalu "
     "periksa rentang di halaman Pembatalan Trip.")

flush_mobile_section()
doc.save(OUT)
print("tersimpan:", OUT)
