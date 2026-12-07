# Peta offline

Jalankan dari root proyek sebelum build APK:

```bash
npm run download-maps
```

Ubin disimpan sebagai `public/assets/maps/{z}/{x}/{y}.png` dan ikut dibundel
ke APK lewat `www/assets/maps` saat `npm run build` + `npx cap sync android`.

Area bawaan: sekitar `-6.189066, 106.837069`, radius 3 km, zoom 14-17.
Ubah dengan:

```bash
npm run download-maps -- --lat=-6.189066 --lng=106.837069 --radius-km=5
```

Sumber ubin bawaan `tile.openstreetmap.de`. Pertahankan atribusi
`© OpenStreetMap` yang sudah ada di komponen peta.
