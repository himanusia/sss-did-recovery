// Builds the IF4035 report docx. Usage: node build_docx.js <out.docx> [pages.json]
// Screenshots are read from the repo at build time; diagrams from out/diagrams.
const fs = require('fs');
const path = require('path');
const {
  Document, Packer, Paragraph, TextRun, ImageRun, Table, TableRow, TableCell, AlignmentType,
  HeadingLevel, BorderStyle, WidthType, ShadingType, LevelFormat, PageBreak, Footer, Header,
  PageNumber, TabStopType, InternalHyperlink, Bookmark, ExternalHyperlink, VerticalAlign,
} = require('docx');

const OUT = process.argv[2] || path.join(__dirname, 'out', 'Laporan.docx');
const PAGES = process.argv[3] && fs.existsSync(process.argv[3]) ? JSON.parse(fs.readFileSync(process.argv[3], 'utf8')) : {};
const REPO = process.env.REPO || path.resolve(__dirname, '..', '..', '..');
const SHOTS = path.join(REPO, 'docs', 'screenshots');
const DIAG = process.env.DIAG || path.join(__dirname, 'out', 'diagrams');

const SERIF = 'Times New Roman';
const SANS = 'Arial';
const MONO = 'Courier New';
const ACC = '1F5FAD';
const CONTENT_W = 9026; // A4 width 11906 - 2 * 1440 DXA

// ------------------------------------------------------------------ helpers
// inline markup: **bold**, *italic*, `code`
function runs(text, base = {}) {
  const out = [];
  const re = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;
  let last = 0; let m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(new TextRun({ text: text.slice(last, m.index), ...base }));
    const tok = m[0];
    if (tok.startsWith('**')) out.push(new TextRun({ text: tok.slice(2, -2), ...base, bold: true }));
    else if (tok.startsWith('`')) out.push(new TextRun({ ...omit(base, ['font', 'size']), text: tok.slice(1, -1), font: MONO, size: Math.max((base.size || 24) - 3, 15) }));
    else out.push(new TextRun({ text: tok.slice(1, -1), ...base, italics: true }));
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(new TextRun({ text: text.slice(last), ...base }));
  return out;
}
function omit(o, keys) { const r = { ...o }; keys.forEach((k) => delete r[k]); return r; }

const body = [];
const P = (text, opts = {}) => body.push(new Paragraph({ children: runs(text), alignment: AlignmentType.JUSTIFIED, ...opts }));
const bullets = (items) => items.forEach((t) => body.push(new Paragraph({ children: runs(t), numbering: { reference: 'bul', level: 0 }, alignment: AlignmentType.JUSTIFIED, spacing: { after: 60 } })));
const numberingConfigs = [];
let olCount = 0;
function olConfig(ref) { return { reference: ref, levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 540, hanging: 360 } } } }] }; }
const numbered = (items) => { const ref = 'ol' + (olCount++); numberingConfigs.push(olConfig(ref)); items.forEach((t) => body.push(new Paragraph({ children: runs(t), numbering: { reference: ref, level: 0 }, alignment: AlignmentType.JUSTIFIED, spacing: { after: 60 } }))); };

// headings with static numbering + bookmarks for the TOC
const h = [0, 0, 0];
const tocEntries = [];
let bm = 0;
function H(level, title, { numbered: isNum = true, pageBreak = false } = {}) {
  let label = title;
  if (isNum) {
    h[level - 1] += 1; for (let i = level; i < 3; i++) h[i] = 0;
    label = h.slice(0, level).join('.') + (level === 1 ? '. ' : ' ') + title;
  }
  const id = 'h' + (++bm);
  if (level <= 2) tocEntries.push({ level, label, id });
  const heading = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3][level - 1];
  body.push(new Paragraph({ heading, pageBreakBefore: pageBreak, children: [new Bookmark({ id, children: [new TextRun(label)] })] }));
}

let figNo = 0; let tabNo = 0;
function pngSize(file) { const b = fs.readFileSync(file); return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) }; }
function FIG(file, caption, { maxW = 6.3, maxH = 8.4 } = {}) {
  if (!fs.existsSync(file)) { P('[Gambar tidak ditemukan: ' + file + ']'); return; }
  const { w, h: hh } = pngSize(file);
  let wi = maxW; let hi = (hh / w) * wi;
  if (hi > maxH) { hi = maxH; wi = (w / hh) * hi; }
  figNo += 1;
  body.push(new Paragraph({ alignment: AlignmentType.CENTER, keepNext: true, spacing: { before: 120, after: 60 },
    children: [new ImageRun({ type: 'png', data: fs.readFileSync(file), transformation: { width: Math.round(wi * 96), height: Math.round(hi * 96) },
      altText: { title: 'Gambar ' + figNo, description: caption, name: path.basename(file) } })] }));
  body.push(new Paragraph({ style: 'Caption', alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'Gambar ' + figNo + '. ', bold: true }), ...runs(caption)] }));
  return figNo;
}
const border = { style: BorderStyle.SINGLE, size: 4, color: 'B8C0CA' };
const borders = { top: border, bottom: border, left: border, right: border };
function cell(text, w, { header = false, shade } = {}) {
  const paras = String(text).split('\n').map((line) => new Paragraph({ spacing: { before: 0, after: 0, line: 252 }, alignment: AlignmentType.LEFT,
    children: runs(line, header ? { font: SANS, size: 17, bold: true } : { font: SANS, size: 17 }) }));
  return new TableCell({ borders, width: { size: w, type: WidthType.DXA }, children: paras, verticalAlign: VerticalAlign.TOP,
    shading: header ? { fill: 'EAF1FB', type: ShadingType.CLEAR, color: 'auto' } : shade ? { fill: shade, type: ShadingType.CLEAR, color: 'auto' } : undefined,
    margins: { top: 50, bottom: 50, left: 90, right: 90 } });
}
function TABLE(caption, header, rows, fracs) {
  tabNo += 1;
  body.push(new Paragraph({ style: 'Caption', alignment: AlignmentType.CENTER, keepNext: true, spacing: { before: 160, after: 80 },
    children: [new TextRun({ text: 'Tabel ' + tabNo + '. ', bold: true }), ...runs(caption)] }));
  const sum = fracs.reduce((a, b) => a + b, 0);
  const widths = fracs.map((f) => Math.floor((f / sum) * CONTENT_W));
  widths[widths.length - 1] += CONTENT_W - widths.reduce((a, b) => a + b, 0);
  const trs = [new TableRow({ tableHeader: true, cantSplit: true, children: header.map((t, i) => cell(t, widths[i], { header: true })) })];
  rows.forEach((r, ri) => trs.push(new TableRow({ cantSplit: true, children: r.map((t, i) => cell(t, widths[i], { shade: ri % 2 ? 'F7F9FB' : undefined })) })));
  body.push(new Table({ width: { size: CONTENT_W, type: WidthType.DXA }, columnWidths: widths, rows: trs }));
  body.push(new Paragraph({ spacing: { before: 0, after: 120 }, children: [] }));
  return tabNo;
}
function CODE(caption, src) {
  const lines = src.replace(/\n$/, '').split('\n');
  lines.forEach((line, i) => body.push(new Paragraph({
    spacing: { before: i === 0 ? 120 : 0, after: i === lines.length - 1 ? 60 : 0, line: 240 }, keepLines: true, keepNext: lines.length < 40 && i < lines.length - 1,
    shading: { fill: 'F5F7FA', type: ShadingType.CLEAR, color: 'auto' },
    border: { left: { style: BorderStyle.SINGLE, size: 12, color: ACC, space: 6 } }, indent: { left: 120 },
    children: [new TextRun({ text: line.length ? line : ' ', font: MONO, size: 15 })] })));
  const cut = caption.indexOf('. ') + 1;
  body.push(new Paragraph({ style: 'Caption', alignment: AlignmentType.CENTER, children: [new TextRun({ text: caption.slice(0, cut) + ' ', bold: true }), ...runs(caption.slice(cut + 1))] }));
}
function NOTE(text) {
  body.push(new Paragraph({ children: runs(text, { size: 21 }), alignment: AlignmentType.JUSTIFIED, spacing: { before: 60, after: 160 },
    shading: { fill: 'EAF1FB', type: ShadingType.CLEAR, color: 'auto' }, border: { left: { style: BorderStyle.SINGLE, size: 12, color: ACC, space: 6 } }, indent: { left: 120, right: 60 } }));
}
const EQ = (text) => body.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 80, after: 140 }, children: runs(text, { font: SERIF, size: 23 }) }));


// ================================================================== CONTENT
const T = {}; const F = {};
// ------------------------------------------------------------ 1 Pendahuluan
H(1, 'Pendahuluan');
H(2, 'Latar Belakang');
P('Identitas digital terdesentralisasi (*self-sovereign identity*, SSI) menempatkan kendali identitas pada pengguna: identitas dibuktikan dengan kepemilikan kunci privat, bukan dengan akun yang dikelola satu penyedia layanan [2]. Konsekuensinya, kunci privat menjadi titik lemah utama. Bila perangkat yang menyimpan kunci hilang atau rusak, tidak ada administrator yang dapat "mereset password", sehingga identitas ikut hilang. Kajian SSI mengelompokkan masalah ini ke dalam *key management* dan *key recovery*, salah satu hambatan praktis terbesar adopsi SSI [2].');
P('Tugas besar ini membangun dan mengevaluasi prototipe pemulihan akun terdesentralisasi untuk sistem autentikasi lintas platform. Pengguna memiliki satu *Decentralized Identifier* (DID) [3] yang dipakai untuk masuk ke lebih dari satu aplikasi dengan menandatangani *challenge*. Untuk pemulihan, sistem memakai *recovery secret* yang terpisah dari kunci autentikasi dan dibagi dengan Shamir\'s Secret Sharing (SSS) [1] kepada beberapa *guardian*. Blockchain (Hyperledger Besu) berperan sebagai registri DID, penegak aturan pemulihan (*timelock*, bukti kepemilikan, anti-*replay*), dan jejak audit. Blockchain tidak pernah menyimpan share maupun rahasia.');
H(2, 'Sistematika Laporan');
P('Bagian 2 sampai 9 mengikuti kerangka tugas besar: area, deskripsi singkat, judul, paper rujukan, hasil diskusi dengan dosen, analisis masalah, *problem statement*, serta kebutuhan fungsional dan non-fungsional. Bagian 10 sampai 14 menjelaskan pemilihan platform, *technology stack*, arsitektur sistem, *smart contract*, dan integrasi *off-chain*. Bagian 15 memuat implementasi dan evaluasi (E1 keberhasilan pemulihan, E2 waktu, E3 keamanan, dan status setiap kebutuhan). Bagian 16 memuat kontribusi tim dan Bagian 17 kesimpulan serta saran. Laporan ditutup dengan daftar pustaka.');

// ------------------------------------------------------------ 2-5
H(1, 'Area');
P('**Digital Identity.**');
H(1, 'Short Description');
P('Sebuah sistem *digital identity* berbasis blockchain dengan metode pemulihan akun yang terdesentralisasi menggunakan algoritma Shamir\'s Secret Sharing (SSS). Penelitian berfokus pada pemulihan akun akibat kehilangan perangkat autentikasi, dengan mendistribusikan rahasia pemulihan ke beberapa media atau pihak tepercaya (*guardian*). Tujuannya adalah mengevaluasi mekanisme pemulihan akun dari sisi keberhasilan pemulihan, waktu pemulihan, dan aspek keamanannya.');
H(1, 'Title');
P('**Implementasi Pemulihan Akun Terdesentralisasi pada Sistem Autentikasi Lintas Platform Menggunakan Shamir\'s Secret Sharing**');
H(1, 'Reference Papers');
TABLE('Paper rujukan', ['No.', 'Paper', 'Peran dalam tugas besar'], [
  ['1', 'S. Ambati, K. Adeel, J. Myers, N. Ivanov, *SoK: Self-Sovereign Digital Identities*, arXiv:2603.06896 [2].\nhttps://arxiv.org/abs/2603.06896', 'Rujukan utama. Memetakan permasalahan SSI; *key management and protocols*, khususnya *key recovery*, menjadi titik berangkat analisis masalah.'],
  ['2', 'A. Shamir, *How to share a secret*, Communications of the ACM, 22(11), 1979 [1].\nhttps://dl.acm.org/doi/10.1145/359168.359176', 'Rujukan tambahan. Dasar skema *threshold* k-of-n untuk membagi *recovery secret*.'],
], [0.6, 5, 4.4]);

// ------------------------------------------------------------ 6 Diskusi
H(1, 'Diskusi');
P('Bagian ini merangkum hasil diskusi dengan dosen dan cara setiap poin diterjemahkan ke dalam rancangan.');
H(2, 'Pemulihan Akun Aplikasi Lain Menggunakan Blockchain');
P('Catatan diskusi: *account recovery* yang dimaksud adalah pemulihan akun **di aplikasi lain dengan memanfaatkan blockchain**, bukan pemulihan akun blockchain (dompet/*wallet*). Objek yang dipulihkan adalah identitas (DID) yang dipakai untuk login ke aplikasi seperti *Portal Klinik* dan *Pasar Digital*, sedangkan blockchain berperan sebagai registri kunci publik dan penegak aturan pemulihan. Aplikasi tetap menjalankan sesi login seperti biasa, tetapi kunci yang berlaku selalu dibaca dari blockchain, sehingga rotasi kunci hasil pemulihan berlaku di semua aplikasi sekaligus.');
H(2, 'Randomized Sharing');
P('Rekomendasi dosen: setiap pemegang share tidak tahu siapa memegang share yang mana, dan **sistem** yang meminta serta menggabungkan share yang terpisah. Rekomendasi ini diterapkan sebagai berikut:');
bullets([
  'Perangkat mengacak pemetaan share ke guardian dengan *Fisher-Yates shuffle* yang digerakkan CSPRNG, lalu menyegel setiap share ke kunci publik guardian tujuan. Server hanya menerima *ciphertext*, dan perangkat membuang set share plaintext setelah distribusi.',
  'Saat pemulihan, perangkat tidak dapat meminta share dari guardian tertentu. Setelah minimal k guardian menyetujui tiket pemulihan, server memilih k share secara acak dari guardian yang menyetujui. Share tersebut sudah dibungkus ulang ke kunci transport perangkat.',
  'Penggabungan (interpolasi Lagrange) tetap dilakukan di perangkat pemilik, bukan di server, sehingga *recovery secret* tidak pernah ada dalam bentuk utuh di luar perangkat.',
]);
P('Akibat rekomendasi ini, redaksi FR-13 disesuaikan: share didistribusikan kepada guardian terdaftar dengan pemetaan acak, bukan kepada pihak yang dipilih pengguna (lihat Bagian 9).');
H(2, 'Kondisi Penggunaan (Common Use Case)');
P('Seorang pengguna memakai satu DID untuk masuk ke beberapa aplikasi; dalam prototipe ini *Portal Klinik* dan *Pasar Digital*. Login tidak memakai password: aplikasi mengirim *challenge*, lalu perangkat menandatanganinya dengan kunci autentikasi. Ketika ponsel hilang atau rusak, kunci autentikasi ikut hilang. Pengguna tidak dapat menghubungi "admin" karena identitasnya terdesentralisasi, sehingga ia meminta bantuan *guardian*: orang atau perangkat tepercaya (keluarga, laptop lain, layanan penyimpanan) yang masing-masing memegang satu share *recovery secret* tanpa mengetahui share yang dipegang pihak lain. Setelah k dari n guardian menyetujui, perangkat baru merekonstruksi *recovery secret* dan merotasi kunci di blockchain. Kunci lama langsung tidak berlaku di semua aplikasi, termasuk sesi yang sudah terbuka.');

// ------------------------------------------------------------ 7 Analisis
H(1, 'Analisis Masalah');
P('Dalam membangun identitas digital *self-sovereign*, salah satu permasalahan utama adalah *key management and protocols* [2]. Titik pentingnya ada pada mekanisme *key recovery*, yaitu kondisi ketika seseorang kehilangan akses atau kehilangan kredensial yang ia miliki. Pada sistem tersentralisasi, pengguna dapat menghubungi penyedia layanan untuk mengganti password. Pada identitas digital terdesentralisasi, tidak ada pihak ketiga yang berwenang mengganti kunci tersebut. Karena itu diperlukan penelitian untuk mengimplementasikan algoritma *key recovery*.');
P('Analisis lebih lanjut menghasilkan empat tuntutan yang saling bertentangan dan harus diseimbangkan oleh rancangan:');
TABLE('Tuntutan dalam pemulihan kunci terdesentralisasi', ['Tuntutan', 'Mengapa sulit', 'Keputusan rancangan'], [
  ['Pemilik yang kehilangan semua kunci tetap harus bisa memulai pemulihan', 'Jika memulai pemulihan butuh kunci lama, kasus terburuk tidak pernah dapat dipulihkan', 'Permintaan pemulihan *permissionless*; otorisasi dipindah ke tahap eksekusi'],
  ['Pihak lain tidak boleh mengambil alih identitas', 'Permintaan yang terbuka untuk siapa saja rawan disalahgunakan', 'Eksekusi wajib bertanda tangan *recovery key*, ada *timelock*, dan pemilik dapat membatalkan'],
  ['Tidak ada pihak tunggal yang memegang rahasia pemulihan', 'Rahasia yang disimpan utuh di satu tempat menjadi titik kegagalan tunggal', 'SSS k-of-n kepada guardian; k−1 share tidak membocorkan apa pun [1]'],
  ['Blockchain publik dan permanen', 'Data yang ditulis tidak dapat dihapus dan dapat dibaca siapa saja', 'Chain hanya menyimpan alamat kunci publik dan satu *Merkle root*, tanpa share dan tanpa data pribadi'],
], [3, 3.2, 3.8]);

// ------------------------------------------------------------ 8 Problem statement
H(1, 'Problem Statement');
P('**Evaluasi penggunaan algoritma Shamir\'s Secret Sharing dalam *account recovery* pada sistem autentikasi lintas platform terdesentralisasi.**');
P('Problem statement tersebut dijabarkan menjadi tiga pertanyaan evaluasi yang dijawab di Bagian 15:');
numbered([
  '**Keberhasilan pemulihan (E1):** apakah akun dapat dipulihkan secara utuh dengan k dari n share, dan gagal dengan kurang dari k share?',
  '**Waktu (E2):** berapa waktu yang dibutuhkan setiap langkah autentikasi dan pemulihan, dan komponen mana yang dominan?',
  '**Keamanan (E3):** apakah sifat keamanan yang diklaim (anti-*replay*, *threshold*, kerahasiaan share, otorisasi berbasis tanda tangan) benar-benar ditegakkan?',
]);

// ------------------------------------------------------------ 9 FR/NFR
H(1, 'Functional & Non Functional Requirements');
P('Kebutuhan berikut berasal dari spesifikasi kelompok. Tiga kebutuhan diperbarui redaksinya agar sesuai dengan hasil diskusi dan implementasi: FR-13 (pemetaan share acak), serta NFR-14 dan NFR-15 (sistem tidak memakai *oracle*, sehingga yang dimaksud adalah relayer/backend). Status pemenuhan setiap kebutuhan ada di Bagian 15.8 dan 15.9.');
H(2, 'Functional Requirements');
TABLE('Functional requirements (FR-01 sampai FR-20)', ['ID', 'Kebutuhan', 'Deskripsi'], [
  ['FR-01', 'Registrasi identitas', 'Sistem dapat melakukan registrasi identitas digital baru bagi pengguna.'],
  ['FR-02', 'Pembuatan pasangan kunci', 'Sistem dapat menghasilkan pasangan *public key* dan *private key* secara aman pada perangkat pengguna.'],
  ['FR-03', 'Registrasi DID', 'Sistem dapat membuat dan mendaftarkan DID pengguna pada *identity registry* berbasis blockchain.'],
  ['FR-04', 'Resolusi DID', 'Sistem dapat melakukan resolusi DID untuk mendapatkan *public key*, *verification method*, dan status identitas yang masih berlaku.'],
  ['FR-05', 'Informasi identitas', 'Sistem dapat menampilkan informasi identitas pengguna, *verification method*, dan status pemulihan akun.'],
  ['FR-06', 'Login', 'Pengguna dapat login menggunakan DID dan bukti kepemilikan *private key* melalui penandatanganan *challenge*.'],
  ['FR-07', 'Verifikasi autentikasi', 'Sistem dapat memverifikasi *signature* menggunakan *public key* yang terasosiasi dengan DID.'],
  ['FR-08', 'Autentikasi lintas platform', 'Pengguna dapat menggunakan satu DID yang sama untuk autentikasi pada minimal dua aplikasi berbeda.'],
  ['FR-09', 'Penolakan autentikasi tidak sah', 'Sistem dapat menolak autentikasi apabila DID, *signature*, *challenge*, atau *authentication key* tidak valid, kedaluwarsa, dicabut, atau pernah digunakan.'],
  ['FR-10', 'Logout', 'Pengguna dapat logout dan mengakhiri sesi pada masing-masing aplikasi.'],
  ['FR-11', 'Pembuatan recovery secret', 'Sistem dapat menghasilkan *recovery secret* yang terpisah dari *private key* autentikasi.'],
  ['FR-12', 'Pembagian recovery secret', 'Sistem dapat membagi *recovery secret* menjadi sejumlah share menggunakan Shamir\'s Secret Sharing dengan konfigurasi *threshold* k-of-n.'],
  ['FR-13', 'Distribusi share *(redaksi diperbarui)*', 'Sistem dapat mendistribusikan setiap share secara aman kepada guardian yang terdaftar, dengan pemetaan share ke guardian yang **diacak** oleh perangkat (bukan dipilih pengguna), sehingga tidak ada pihak yang mengetahui siapa memegang share yang mana.'],
  ['FR-14', 'Permintaan recovery', 'Pengguna dapat membuat permintaan pemulihan akun dengan mendaftarkan *public key* baru.'],
  ['FR-15', 'Rekonstruksi recovery secret', 'Sistem dapat merekonstruksi *recovery secret* secara lokal setelah minimal k share valid dikumpulkan.'],
  ['FR-16', 'Verifikasi recovery', 'Sistem dapat memverifikasi bukti kepemilikan *recovery secret* sebelum menjalankan pemulihan akun.'],
  ['FR-17', 'Key rotation', 'Sistem dapat mengganti *public key* lama dengan *public key* baru pada dokumen DID.'],
  ['FR-18', 'Pencabutan key lama', 'Sistem dapat mencabut *authentication key* lama setelah pemulihan berhasil.'],
  ['FR-19', 'Sinkronisasi lintas platform', 'Perubahan *verification method* berlaku pada seluruh aplikasi yang menggunakan DID tersebut.'],
  ['FR-20', 'Pencatatan recovery', 'Sistem dapat mencatat permintaan, pembatalan, dan hasil pemulihan pada blockchain sebagai *audit trail*.'],
], [1.1, 2.6, 6.3]);
H(2, 'Non-Functional Requirements');
TABLE('Non-functional requirements (NFR-01 sampai NFR-20)', ['ID', 'Kebutuhan', 'Deskripsi'], [
  ['NFR-01', 'Kerahasiaan key', '*Private key*, *recovery secret*, dan share SSS tidak boleh disimpan dalam bentuk plaintext pada server maupun blockchain.'],
  ['NFR-02', 'Client-side operation', 'Pembuatan kunci, pembagian secret, dan rekonstruksi *recovery secret* dilakukan pada perangkat pengguna.'],
  ['NFR-03', 'Replay protection', 'Setiap *challenge* autentikasi bersifat acak, sekali pakai, dan memiliki masa berlaku.'],
  ['NFR-04', 'Domain binding', '*Challenge* terikat dengan domain atau identitas aplikasi untuk mencegah penggunaan *signature* pada aplikasi lain.'],
  ['NFR-05', 'Secure communication', 'Komunikasi antarkomponen menggunakan saluran terenkripsi.'],
  ['NFR-06', 'Smart contract security', 'Implementasi *smart contract* memperhatikan mitigasi yang relevan dari OWASP Smart Contract Top 10 [10].'],
  ['NFR-07', 'Recovery threshold', 'Pemulihan tidak dapat dilakukan apabila jumlah share valid belum mencapai *threshold* k.'],
  ['NFR-08', 'Waktu autentikasi', 'Autentikasi ditargetkan selesai maksimal tiga detik di luar waktu konfirmasi transaksi blockchain.'],
  ['NFR-09', 'Waktu resolusi DID', 'Resolusi DID dilakukan dengan waktu respons yang memadai untuk kebutuhan autentikasi pengguna.'],
  ['NFR-10', 'Efisiensi SSS', 'Pembagian dan rekonstruksi secret berjalan dengan penggunaan sumber daya yang wajar pada perangkat pengguna.'],
  ['NFR-11', 'Efisiensi blockchain', 'Data yang disimpan pada blockchain diminimalkan untuk mengurangi penggunaan gas dan ruang penyimpanan.'],
  ['NFR-12', 'Toleransi kehilangan share', 'Pemulihan tetap dapat dilakukan selama tersedia minimal k dari n share yang valid.'],
  ['NFR-13', 'Konsistensi identitas', 'Seluruh aplikasi memperoleh *verification method* terbaru dari DID yang sama.'],
  ['NFR-14', 'Error handling *(redaksi diperbarui)*', 'Sistem memberikan pesan kesalahan yang jelas ketika autentikasi, resolusi DID, **relayer/backend**, atau pemulihan gagal.'],
  ['NFR-15', 'Retry mechanism *(redaksi diperbarui)*', 'Sistem menyediakan mekanisme *retry* ketika **relayer/backend** atau blockchain sementara tidak tersedia, tanpa membuat transaksi pemulihan ganda.'],
  ['NFR-16', 'Transaction integrity', 'Sistem mencegah permintaan pemulihan yang sama dieksekusi lebih dari satu kali.'],
  ['NFR-17', 'Minimalisasi data', 'Data pribadi pengguna tidak disimpan secara langsung pada blockchain.'],
  ['NFR-18', 'Kerahasiaan share', 'Blockchain hanya menyimpan *hash* atau *commitment* share, bukan nilai share sebenarnya.'],
  ['NFR-19', 'Audit trail', 'Registrasi DID, perubahan *verification method*, pencabutan kunci, dan proses pemulihan dapat diaudit melalui transaksi blockchain.'],
  ['NFR-20', 'Informasi antarmuka', 'Antarmuka menampilkan status autentikasi dan pemulihan secara jelas tanpa mengekspos data rahasia.'],
], [1.1, 2.6, 6.3]);

// ------------------------------------------------------------ 10 Platform
H(1, 'Blockchain Platform Selection & Justification');
P('Platform yang dipilih adalah **Hyperledger Besu**, klien Ethereum (kompatibel EVM) yang dapat dijalankan sebagai jaringan privat dengan konsensus *proof of authority*. Alasan pemilihannya:');
bullets([
  '**Tanpa biaya.** Besu bersifat *open source*, dan jaringan privat tidak membutuhkan token bernilai uang. Pada jaringan ini harga gas nol; relayer adalah satu-satunya akun yang diberi saldo di *genesis*.',
  '**Konsensus proof of authority (QBFT).** Blok diproduksi oleh validator yang dikenal, dengan finalitas langsung pada operasi normal dan periode blok tetap 2 detik. Dengan 4 validator, jaringan QBFT mentoleransi 1 validator bermasalah (n ≥ 3f + 1) [7].',
  '**Jaringan privat.** Cocok untuk eksperimen yang dapat diulang, memberi privasi lebih tinggi daripada jaringan publik, dan membuat *permissioning* lebih fleksibel.',
  '**Kompatibel Ethereum.** Kontrak ditulis dalam Solidity dan diuji dengan Hardhat; backend memakai `web3.py` dan `eth_account`; tanda tangan mengikuti EIP-191 [5] dan EIP-712 [4]. Kontrak yang sama dapat dipindahkan ke jaringan EVM lain tanpa perubahan.',
]);
P('Jaringan dibangkitkan per mesin dengan perintah bawaan Besu `operator generate-blockchain-config` [6] dari berkas `infra/besu/config/qbft-config.json`, sehingga *genesis* (termasuk daftar validator QBFT di `extraData`) dihasilkan oleh klien, bukan disusun tangan. Kunci validator, kunci relayer, dan *genesis* dibuat di mesin masing-masing dan tidak pernah masuk ke repositori.');
TABLE('Parameter jaringan Besu yang dipakai', ['Parameter', 'Nilai'], [
  ['Klien', 'Hyperledger Besu 25.9.0 (image Docker `hyperledger/besu:25.9.0`)'],
  ['Konsensus', 'QBFT, 4 validator (mentoleransi 1 node bermasalah)'],
  ['chainId / networkId', '1337'],
  ['Periode blok', '2 detik (`blockperiodseconds`); `requesttimeoutseconds` 4; `epochlength` 30000'],
  ['Timelock pemulihan (`recoveryDelay`)', '20 detik pada demo (argumen *constructor*; produksi 24–72 jam)'],
  ['Jendela eksekusi (`recoveryWindow`)', '600 detik pada demo (argumen *constructor*)'],
  ['Relayer', 'Kunci baru per mesin (di `.env`), satu-satunya akun yang didanai di *genesis*'],
], [3.5, 6.5]);
TABLE('Perbandingan kualitatif alternatif platform', ['Kriteria', 'Hyperledger Besu (privat, QBFT)', 'Ethereum publik / testnet', 'Hyperledger Fabric'], [
  ['Biaya transaksi', 'Nol (jaringan privat)', 'Butuh ETH (atau *faucet* untuk testnet)', 'Tidak memakai gas'],
  ['Kendali dan reprodusibilitas eksperimen', 'Penuh; jaringan dapat dibangkitkan ulang kapan saja', 'Bergantung kondisi jaringan publik', 'Penuh'],
  ['Kompatibilitas EVM/Solidity', 'Ya', 'Ya', 'Tidak secara bawaan (*chaincode*)'],
  ['Kesesuaian dengan spesifikasi kelompok', 'Sesuai (Besu, PoA, privat)', 'Tidak (publik)', 'Tidak (bukan Ethereum)'],
], [2.6, 2.6, 2.4, 2.4]);

// ------------------------------------------------------------ 11 Tech stack
H(1, 'Technology Stack');
P('Tabel berikut adalah *technology stack* final. Kolom backend yang sebelumnya "Go or Python (TBD)" kini ditetapkan **Python 3.12 / FastAPI** (keputusan ADR-01 di repositori). Python memiliki pustaka Ethereum yang matang (`web3.py` untuk pemanggilan kontrak dan relayer, `eth_account` untuk verifikasi EIP-191/EIP-712), sedangkan kriptografi sisi perangkat tetap dalam TypeScript karena harus berjalan di browser.');
TABLE('Technology stack', ['Lapisan', 'Teknologi', 'Keterangan'], [
  ['Frontend', 'ReactJS 19 + Vite, TypeScript', 'Konsol di `apps/web`: tab Identitas, Autentikasi, Pemulihan, Guardian, Audit. Kriptografi memakai `@noble/curves`, `@noble/hashes`, `@noble/ciphers`, dan `ethers` v6.'],
  ['Pustaka kripto', '`@sss/crypto` (TypeScript)', 'Shamir di *field* orde grup secp256k1, *Merkle commitment*, helper DID; diuji dengan vitest.'],
  ['Backend', 'Python 3.12 + FastAPI', '`services/api`: *challenge* login, verifikasi tanda tangan, resolusi DID, relayer, kotak share tersegel, tiket pemulihan, konsol guardian; diuji dengan pytest.'],
  ['Smart contract', 'Solidity 0.8.24, Hardhat', '`DIDRegistry.sol`; kompilasi, uji unit, dan *deploy* dengan Hardhat.'],
  ['Blockchain', 'Hyperledger Besu 25.9.0', 'Jaringan privat QBFT, 4 validator, chainId 1337, blok 2 detik.'],
  ['Oracle', 'Tidak dipakai', 'Kontrak tidak membutuhkan data dari luar chain; integrasi off-chain dijalankan backend (Bagian 14).'],
  ['Database off-chain', 'PostgreSQL 16', '*Challenge* sekali pakai, sesi, *envelope* share tersegel, tiket share, kunci relay, kuota relayer.'],
  ['Deployment', 'Docker Compose', '4 node Besu, PostgreSQL, API, dan nginx yang menyajikan frontend serta mem-*proxy* `/api`. Satu titik masuk: `scripts/stack.sh`.'],
], [1.8, 2.6, 5.6]);


// ------------------------------------------------------------ 12 Architecture
H(1, 'System Architecture');
H(2, 'Komponen dan Batas Kepercayaan');
P('Prinsip utama arsitektur: backend **tidak dipercaya memegang rahasia**. Server dapat menolak layanan atau menyensor transaksi, tetapi tidak dapat memalsukan login maupun pemulihan karena keduanya membutuhkan tanda tangan dari kunci yang tidak pernah dikirim ke server. Gambar berikut menunjukkan komponen dan batas kepercayaannya, dan tabel sesudahnya merangkum tanggung jawab setiap komponen.');
FIG(path.join(DIAG, 'arsitektur.png'), 'Arsitektur komponen: perangkat pengguna, server semi-tepercaya (nginx, FastAPI, relayer, layanan guardian, PostgreSQL), dan jaringan Besu QBFT empat validator');
TABLE('Komponen sistem', ['Komponen', 'Tanggung jawab', 'Batas kepercayaan'], [
  ['Frontend (`apps/web`)', 'Membuat kunci, membagi dan merekonstruksi secret (SSS), menyegel share, menandatangani', 'Perangkat pengguna'],
  ['Pustaka kripto (`packages/crypto`)', 'Aritmetika *field* secp256k1, Shamir, *Merkle commitment*, helper DID', 'Perangkat pengguna'],
  ['Backend (`services/api`, FastAPI)', '*Challenge* login, verifikasi tanda tangan, pembacaan chain, relayer gas, kotak share tersegel, tiket, konsol guardian', 'Server semi-tepercaya'],
  ['Smart contract (`DIDRegistry.sol`)', 'Dokumen DID, *state machine* pemulihan, event audit', 'Blockchain'],
  ['Jaringan Besu (`infra/besu`)', '4 validator QBFT, *genesis* dibangkitkan per mesin', 'Jaringan privat'],
  ['PostgreSQL', 'Sesi, *challenge* sekali pakai, *envelope* share tersegel, tiket share, kunci relay, kuota', 'Server semi-tepercaya'],
  ['Guardian', 'Memegang satu share tersegel; menyetujui tiket dengan token miliknya sendiri', 'Pihak tepercaya pemilik (pada prototipe disimulasikan di samping API)'],
], [2.6, 4.6, 2.8]);
H(2, 'Model Identitas');
P('**Identifier.** DID berbentuk `did:sss:0x<20 byte acak>` dan dibuat sekali saat registrasi. Identifier sengaja **tidak** diturunkan dari kunci autentikasi. Tujuan pemulihan adalah mengganti kunci; bila DID ikut berubah, semua keterikatan aplikasi, sesi, dan referensi share akan rusak. Kunci registri on-chain adalah `keccak256(utf8(did))`.');
P('**Kunci.** Sistem memakai dua rahasia yang independen:');
bullets([
  '**Kunci autentikasi**: pasangan kunci secp256k1 yang dibuat di perangkat. Hanya alamatnya (`authKey`) yang dipublikasikan di chain.',
  '**Recovery secret**: 32 byte acak yang direduksi ke rentang [1, q−1], dengan q orde grup secp256k1 [11]. Karena nilainya sendiri adalah kunci privat yang sah, hasil rekonstruksi dapat langsung menandatangani transaksi rotasi. Alamatnya disimpan sebagai `recoveryKey`.',
]);
P('Kehilangan kunci autentikasi tidak membuka *recovery secret*, dan bocornya satu share tidak membuka keduanya.');
H(2, 'Shamir\'s Secret Sharing');
P('SSS [1] membagi rahasia s menjadi n share sehingga sembarang k share dapat merekonstruksi s, sedangkan k−1 share tidak memberi informasi apa pun tentang s. Implementasi (`packages/crypto/src/sss.ts`) bekerja di *field* prima berorde q, yaitu orde grup kurva secp256k1:');
EQ('q = FFFFFFFF FFFFFFFF FFFFFFFF FFFFFFFE BAAEDCE6 AF48A03B BFD25E8C D0364141 (heksadesimal)');
P('**Pembagian.** Perangkat memilih polinomial acak berderajat k−1 dengan suku tetap sama dengan rahasia, lalu mengevaluasinya di x = 1, 2, …, n:');
EQ('f(x) = s + a₁x + a₂x² + … + aₖ₋₁xᵏ⁻¹ (mod q),   share ke-i = (i, f(i))');
P('Koefisien a₁, …, aₖ₋₁ diambil seragam dari CSPRNG (`crypto.getRandomValues`). Konfigurasi k = 1 ditolak karena share 1-of-n sama dengan salinan rahasia; kontrak juga mensyaratkan k ≥ 2 dan n ≥ k.');
P('**Rekonstruksi.** Dari himpunan S berisi k share (xⱼ, yⱼ), rahasia dihitung dengan interpolasi Lagrange di x = 0:');
EQ('s = f(0) = Σ yⱼ · Π xₘ / (xₘ − xⱼ)  (mod q),   j ∈ S,  m ∈ S, m ≠ j');
P('Invers modular dihitung dengan teorema kecil Fermat (a⁻¹ = a^(q−2) mod q). Rekonstruksi memerlukan O(k²) operasi *field* dan merupakan satu-satunya langkah yang tumbuh superlinear (lihat E2). Gambar berikut mengilustrasikan konfigurasi 3-of-5 yang dipakai pada demo.');
FIG(path.join(DIAG, 'sss_ilustrasi.png'), 'Ilustrasi SSS 3-of-5: polinomial derajat 2 dengan f(0) = rahasia; digambar di bilangan riil hanya untuk visualisasi, implementasi bekerja modulo q', { maxW: 5.6 });
H(2, 'Merkle Commitment Share');
P('Agar perangkat dapat menolak share palsu tanpa menyimpan share di chain, setiap set share dikomitmenkan dalam satu *Merkle root* [12] (`packages/crypto/src/commitments.ts`):');
bullets([
  'Daun: Lᵢ = keccak256(indeks (1 byte) ‖ nilai share (32 byte)).',
  'Simpul: H(a, b) = keccak256(min(a, b) ‖ max(a, b)); bila jumlah simpul di suatu tingkat ganjil, simpul terakhir diduplikasi.',
  'Hanya root (32 byte) yang masuk ke dokumen DID sebagai `shareRoot`; setiap *envelope* membawa bukti Merkle untuk share-nya.',
  'Sebelum interpolasi, perangkat menghitung ulang daun **dari share itu sendiri** (bukan mengambil daun dari *envelope*) dan memverifikasinya terhadap `shareRoot` yang dibaca dari chain. Share yang dimanipulasi, atau share palsu yang menumpang bukti asli, langsung ditolak.',
]);
P('Konstruksi ini adalah *commitment*, bukan enkripsi: ia membuktikan bahwa share termasuk set yang dikomitmenkan tanpa membuka nilainya. Satu root menggantikan n *hash* share, sehingga biaya on-chain konstan dan tidak ada metadata per guardian di ledger publik (NFR-11, NFR-18).');
FIG(path.join(DIAG, 'merkle.png'), 'Pohon Merkle untuk 5 share; hanya shareRoot yang disimpan on-chain', { maxW: 4.4 });
H(2, 'Penyegelan Share (X25519 + HKDF-SHA256 + ChaCha20-Poly1305)');
P('Setiap share dikirim ke guardian dalam *envelope* tersegel (*sealed box*). Konstruksi yang sama diimplementasikan di browser (`apps/web/src/sealing.ts`) dan di backend (`services/api/app/sealing.py`):');
numbered([
  'Pengirim membuat pasangan kunci X25519 sementara (*ephemeral*) dan melakukan pertukaran Diffie-Hellman X25519 [8] dengan kunci publik penerima.',
  'Kunci simetris 32 byte diturunkan dengan HKDF-SHA256 [9]: *salt* = kunci publik sementara ‖ kunci publik penerima, *info* = `sss-did sealed share v1`.',
  'Isi *envelope* (share + bukti Merkle) dienkripsi dengan ChaCha20-Poly1305 [13] memakai *nonce* acak 12 byte. *Associated data* = `sss-did/sealed/v1` ‖ kunci publik sementara ‖ kunci publik penerima, sehingga *envelope* tidak dapat dipindahkan ke penerima lain.',
  'Format kawat: `SD1` ‖ kunci publik sementara (32 byte) ‖ *nonce* (12 byte) ‖ *ciphertext* + *tag* (16 byte). Awalan `SD1` menandai versi agar skema baru dapat ditambahkan tanpa ambiguitas.',
]);
P('Kunci privat X25519 setiap guardian juga disegel saat disimpan (*at rest*): dienkripsi ChaCha20-Poly1305 dengan kunci HKDF-SHA256(token guardian, *salt* = `GUARDIAN_MASTER_KEY`, *info* = `sss-did/guardian-key/v2|` ‖ id guardian). Server tidak menyimpan token, sehingga *dump* database maupun *master key* saja tidak membuka kotak mana pun. Kunci guardian hanya terbuka selama permintaan ketika guardian itu sendiri menyetujui tiket.');
H(2, 'Alur Registrasi');
P('Semua bahan rahasia dibuat di perangkat. Perangkat menandatangani *digest* registrasi (EIP-191 atas `keccak256(abi.encode(TYPEHASH, parameter, chainId, alamat registry))`), kemudian relayer mengirim transaksi `register` dan membayar gas. Seluruh parameter berada di dalam *digest* bertanda tangan, sehingga relayer tidak dapat menggantinya, dan *digest* yang mengikat chainId serta alamat registry tidak dapat dipakai ulang di chain atau *deployment* lain.');
P('Setelah DID terdaftar, perangkat mengambil kunci publik X25519 para guardian, mengacak pemetaan share ke guardian, menyegel setiap *envelope*, dan mengirim hanya *ciphertext* ke `POST /api/shares/deposit`. Deposit ditandatangani (EIP-191) oleh kunci autentikasi DID atas chain, registry, DID, root, dan *hash* seluruh *envelope*, sehingga pihak lain tidak dapat mengganti isi kotak share dengan sampah. Server memeriksa jumlah *envelope* (`envelope_count`), satu *envelope* per guardian (`duplicate_guardian`), dan kecocokan root (`root_mismatch`). Perangkat kemudian membuang set share plaintext.');
FIG(path.join(DIAG, 'seq_registrasi.png'), 'Sequence diagram registrasi DID dan distribusi share acak');
H(2, 'Alur Autentikasi Lintas Platform');
P('Login berbentuk *challenge-response* dengan pesan bertipe EIP-712 [4]: `Login{did, app, nonce, issuedAt, expiresAt}` dengan *domain* `{name: "SSS DID Auth", version: "1", chainId, verifyingContract}`, dan `verifyingContract` diisi alamat registry. *Nonce* 32 byte dibuat dengan CSPRNG, masa berlaku *challenge* 120 detik, dan *challenge* disimpan di PostgreSQL. Server memeriksa secara berurutan: *challenge* ada, belum dipakai, belum kedaluwarsa, DID terdaftar dan aktif, dan penanda tangan yang dipulihkan sama dengan `authKey` on-chain. Baru setelah itu *challenge* dihapus dan sesi (token acak, TTL 900 detik) diterbitkan.');
P('Karena `app` adalah bagian pesan yang ditandatangani, tanda tangan untuk *Portal Klinik* tidak berlaku di *Pasar Digital* (NFR-04). Sesi bukan JWT melainkan baris di PostgreSQL, sehingga dapat dicabut dan konsisten antarinstans API. Setiap pemeriksaan sesi membandingkan kunci pembuka sesi dengan `authKey` terbaru; begitu kunci dirotasi, semua sesi lama mati (`session_revoked`). Login tidak pernah menunggu transaksi dan hanya membutuhkan satu `eth_call`.');
FIG(path.join(DIAG, 'seq_autentikasi.png'), 'Sequence diagram autentikasi lintas platform dengan satu DID pada dua aplikasi');
H(2, 'Alur Pemulihan');
P('Pemulihan berjalan dalam lima tahap, digambarkan pada dua *sequence diagram* berikut:');
numbered([
  '**Permintaan.** Perangkat baru membuat kunci autentikasi baru, *recovery secret* baru, set share baru, dan root baru, lalu membuka permintaan pemulihan (`initiateRecovery`). Permintaan ini *permissionless* dan belum mengubah apa pun; *timelock* mulai berjalan.',
  '**Tiket share.** Perangkat membuat kunci transport X25519 sementara dan membuka tiket yang mengikat kunci itu ke permintaan on-chain yang terbuka. Kedua sisi menurunkan kode verifikasi 40 bit `XXXX-XXXX` (SHA-256 atas DID, *request id*, dan kunci transport, dikodekan Crockford base32). Perangkat menghitung kode secara lokal dan menolak kode server yang berbeda.',
  '**Persetujuan guardian.** Pemilik membacakan kode kepada guardian melalui jalur lain. Setiap guardian masuk dengan tokennya sendiri (`X-Guardian-Token`) dan menyetujui tiket hanya bila kodenya cocok. Pada permintaan itu API membuka kunci guardian dengan token, membuka *envelope*, membungkus ulang share ke kunci transport tiket, menyimpan *ciphertext*-nya, lalu membuang kunci. Guardian yang tidak memegang share tidak dapat menyetujui.',
  '**Rilis acak.** Setelah ada k persetujuan, API menyerahkan k share terbungkus ulang yang **dipilih acak** dari guardian yang menyetujui; tahap ini tidak membutuhkan kunci guardian. Tiket mati bersama permintaannya (dibatalkan, dieksekusi, atau kedaluwarsa → 410).',
  '**Rekonstruksi dan eksekusi.** Perangkat membuka kotak, memverifikasi setiap share terhadap `shareRoot`, merekonstruksi *recovery secret* di memori, dan memastikan alamatnya sama dengan `recoveryKey`. Setelah *timelock* habis, perangkat menandatangani *digest* rotasi dan relayer mengirim `executeRecovery`. Kunci lama beserta sesinya langsung tidak berlaku, dan perangkat mendepositkan set share baru yang ditandatangani kunci autentikasi baru.',
]);
FIG(path.join(DIAG, 'seq_pemulihan_a.png'), 'Sequence diagram pemulihan (bagian 1): permintaan, tiket share, dan persetujuan guardian');
FIG(path.join(DIAG, 'seq_pemulihan_b.png'), 'Sequence diagram pemulihan (bagian 2): rilis share acak, rekonstruksi lokal, dan executeRecovery');
P('Bila perangkat pemilik hilang dan ada permintaan milik orang lain yang terbuka, pemilik membuka tiket pada permintaan *itu*. Guardian merilis share kepadanya, perangkat merekonstruksi *recovery key* dan membatalkan permintaan tersebut dengan tanda tangan *recovery key*, lalu membuka permintaannya sendiri. Skenario ini diuji di browser (lihat tangkapan layar di Bagian 15.1).');
H(2, 'State Machine Permintaan Pemulihan');
P('Gambar berikut menunjukkan siklus hidup satu permintaan pemulihan di kontrak. Status EXPIRED tidak disimpan sebagai *flag*; ia diturunkan dari waktu blok (`block.timestamp > expiresAt`) oleh fungsi internal `_isOpen`, sehingga permintaan yang tidak dieksekusi berhenti memblokir DID tanpa transaksi tambahan.');
FIG(path.join(DIAG, 'state_machine.png'), 'State machine permintaan pemulihan: PENDING → CANCELLED / EXECUTED / EXPIRED', { maxW: 5.9 });
P('Alasan rancangan dua fase: (1) permintaan harus *permissionless* karena pemilik mungkin kehilangan semua kunci; (2) *timelock* memberi pemilik yang masih memegang kunci autentikasi kesempatan membatalkan permintaan penyerang; (3) masa kedaluwarsa mencegah permintaan sampah mengunci DID selamanya, dan *recovery key* juga dapat langsung membatalkan permintaan; (4) otorisasi yang sebenarnya adalah tanda tangan pada eksekusi, sedangkan membuka permintaan tidak mengubah apa pun.');
H(2, 'Model Ancaman');
TABLE('Model ancaman dan mitigasinya', ['Kemampuan penyerang', 'Dampak', 'Mitigasi'], [
  ['Mencuri kunci privat autentikasi', 'Dapat login sampai kunci dirotasi', 'Alur pemulihan mencabut kunci; audit menampilkan rotasi'],
  ['Menguasai server/relayer', 'Dapat menyensor, tidak dapat memalsukan', 'Semua otoritas berbasis tanda tangan; kunci tidak pernah dikirim'],
  ['Menguasai satu guardian', 'Memegang 1 share', 'Di bawah *threshold*, tidak dapat merekonstruksi'],
  ['Menguasai k−1 guardian', 'Tidak mendapat informasi tentang rahasia', 'Kerahasiaan SSS bersifat *information-theoretic* [1]'],
  ['Mengulang tanda tangan login', 'Tidak ada', '*Nonce* sekali pakai dan kedaluwarsa; `app` terikat di pesan'],
  ['Membuka permintaan pemulihan jahat', 'Tidak ada sebelum ditandatangani; tidak dapat memblokir selamanya', 'Eksekusi butuh *recovery key*; permintaan kedaluwarsa; *auth key* atau *recovery key* dapat membatalkan'],
  ['Menarik share milik DID orang lain', 'Ditolak', 'Rilis butuh k persetujuan guardian atas tiket yang terikat kunci transport peminta'],
  ['Menimpa kotak share suatu DID', 'Ditolak', 'Deposit wajib ditandatangani *auth key* saat ini'],
  ['Memakai sesi curian setelah pemulihan', 'Ditolak', 'Sesi dicek terhadap *auth key* on-chain terbaru'],
  ['Mengulang tanda tangan rotasi', 'Tidak ada', '*Request id*, chainId, alamat registry, *flag* `executed`'],
  ['Membaca chain', 'Tidak ada rahasia', 'Hanya kunci publik, root, dan metadata'],
  ['Membaca database', '*Ciphertext*, sesi, *challenge*', 'Kotak tersegel; kunci guardian tersegel; sesi ber-TTL'],
  ['Meminta share guardian tertentu', 'Ditolak', 'API memilih acak di antara guardian yang menyetujui'],
  ['Mengirim dua relay untuk satu DID', 'Pemulihan ganda', 'Baris `relay_locks` dan penjaga di kontrak'],
], [3.2, 2.8, 4]);
P('Risiko yang tersisa dan sengaja didokumentasikan: perangkat yang dicuri bersama kunci autentikasinya dapat membatalkan pemulihan yang sah (konsekuensi bawaan *timelock*); guardian yang berkolusi di atas *threshold* dapat mengambil alih identitas (pemilihan k adalah keputusan sosial); relayer dapat menyensor atau membocorkan metadata; dan karena guardian disimulasikan di samping API, proses API yang sedang dibobol dapat melihat kunci guardian **saat** guardian itu menyetujui.');


// ------------------------------------------------------------ 13 Smart contract
H(1, 'Smart Contract - Properties & Method');
P('Kontrak `DIDRegistry.sol` (Solidity 0.8.24) adalah satu-satunya kontrak sistem. Kontrak tidak melakukan *external call*, tidak memakai `delegatecall`, tidak memiliki admin/*owner*, dan tidak mempercayai `msg.sender`. Setiap aksi diotorisasi oleh tanda tangan EIP-191 [5] atas *digest* yang mengikat chainId dan alamat registry.');
H(2, 'Properti dan Struktur Data');
TABLE('Properti DIDRegistry', ['Properti', 'Tipe', 'Keterangan'], [
  ['`recoveryDelay`', '`uint64 public immutable`', 'Lama *timelock* (20 detik pada demo; 24–72 jam untuk produksi)'],
  ['`recoveryWindow`', '`uint64 public immutable`', 'Batas waktu eksekusi setelah *timelock* (600 detik pada demo); *constructor* menolak nilai 0'],
  ['`_documents`', '`mapping(bytes32 => DIDDocument) private`', 'Dokumen per `keccak256(did)`'],
  ['`_recoveries`', '`mapping(bytes32 => RecoveryRequest) private`', 'Permintaan pemulihan terakhir per DID'],
  ['`recoveryRequestCount`', '`mapping(bytes32 => uint256) public`', 'Nomor permintaan terakhir per DID (dasar `requestId`, mencegah *replay*)'],
  ['`REGISTER_TYPEHASH`, `RECOVER_TYPEHASH`, `CANCEL_TYPEHASH`, `ROTATE_TYPEHASH`, `DEACTIVATE_TYPEHASH`', '`bytes32 private constant`', 'Pemisah domain untuk setiap jenis *digest*'],
  ['`_HALF_ORDER`', '`uint256 private constant`', 'q/2 secp256k1; tanda tangan dengan s > q/2 ditolak (*malleability*)'],
], [3, 3.2, 3.8]);
P('Struktur dokumen DID hanya berisi alamat, root, dan metadata siklus hidup, sekitar 87 byte per identitas (20 + 20 + 32 + 2 + ±13 byte), tanpa share dan tanpa data pribadi:');
CODE('Potongan kode 1. Struct DIDDocument pada DIDRegistry.sol (komentar diterjemahkan)', `struct DIDDocument {
    address authKey;      // memverifikasi login di semua aplikasi
    address recoveryKey;  // alamat dari recovery secret (hasil SSS)
    bytes32 shareRoot;    // Merkle root commitment share
    uint8   threshold;    // k
    uint8   shareCount;   // n
    uint64  createdAt;
    uint64  updatedAt;
    uint32  version;      // mulai 1, +1 setiap rotasi
    bool    active;
}`);
TABLE('Field RecoveryRequest', ['Field', 'Tipe', 'Keterangan'], [
  ['`newAuthKey`, `newRecoveryKey`', '`address`', 'Kunci yang berlaku setelah eksekusi'],
  ['`newShareRoot`', '`bytes32`', 'Root set share baru, sehingga pemulihan berikutnya memakai rahasia baru'],
  ['`threshold`, `shareCount`', '`uint8`', 'Konfigurasi k-of-n yang baru'],
  ['`requestedAt`, `executeAfter`, `expiresAt`', '`uint64`', 'Waktu permintaan, akhir *timelock*, dan batas eksekusi'],
  ['`executed`, `cancelled`', '`bool`', 'Status akhir permintaan'],
], [3.6, 1.4, 5]);
H(2, 'Method');
TABLE('Method DIDRegistry', ['Method', 'Siapa yang boleh', 'Fungsi'], [
  ['`register(didHash, authKey, recoveryKey, shareRoot, threshold, shareCount, signature)`', 'Pemegang `authKey` (tanda tangan); transaksi dapat dikirim siapa saja (relayer)', 'Mendaftarkan DID baru dengan `version` = 1; emit `DIDRegistered`'],
  ['`initiateRecovery(didHash, newAuthKey, newRecoveryKey, newShareRoot, threshold, shareCount)`', 'Siapa saja', 'Membuka permintaan pemulihan dan memulai *timelock*; menolak bila masih ada permintaan terbuka'],
  ['`cancelRecovery(didHash, requestId, signature)`', '`authKey` **atau** `recoveryKey` (tanda tangan)', 'Membatalkan permintaan terbuka dengan `requestId` terbaru'],
  ['`executeRecovery(didHash, requestId, signature)`', '`recoveryKey` (tanda tangan dari rahasia hasil rekonstruksi)', 'Merotasi `authKey`, `recoveryKey`, `shareRoot`, k, n setelah *timelock* dan sebelum `expiresAt`; `version` bertambah 1'],
  ['`rotateAuthKey(didHash, newAuthKey, signature)`', '`authKey` saat ini', 'Rotasi sukarela kunci autentikasi; *recovery key* dan set share tetap'],
  ['`deactivate(didHash, signature)`', '`recoveryKey`', 'Menonaktifkan DID secara permanen dan membatalkan permintaan terbuka; perangkat curian tidak dapat "membakar" identitas'],
  ['`getDocument(didHash)`, `getRecovery(didHash)`, `isAuthKey(didHash, key)`', '*View*, siapa saja', 'Resolusi DID dan status pemulihan'],
  ['`registerDigest`, `recoveryDigest`, `cancelDigest`, `rotateDigest`, `deactivateDigest`', '*View*, siapa saja', '*Digest* yang harus ditandatangani perangkat (terikat chainId dan alamat registry; rotasi dan deaktivasi juga terikat `version`)'],
], [4, 2.7, 3.3]);
H(2, 'Event dan Custom Error');
TABLE('Event DIDRegistry (sumber audit trail)', ['Event', 'Parameter', 'Dipancarkan oleh'], [
  ['`DIDRegistered`', '`didHash` (indexed), `authKey` (indexed), `recoveryKey`, `shareRoot`, `threshold`, `shareCount`', '`register`'],
  ['`RecoveryInitiated`', '`didHash` (indexed), `requestId` (indexed), `newAuthKey`, `executeAfter`', '`initiateRecovery`'],
  ['`RecoveryCancelled`', '`didHash` (indexed), `requestId` (indexed)', '`cancelRecovery`'],
  ['`RecoveryExecuted`', '`didHash`, `requestId`, `newAuthKey` (ketiganya indexed), `version`', '`executeRecovery`'],
  ['`KeyRotated`', '`didHash`, `oldAuthKey`, `newAuthKey` (ketiganya indexed), `version`', '`executeRecovery`, `rotateAuthKey`'],
  ['`DIDDeactivated`', '`didHash` (indexed), `version`', '`deactivate`'],
], [2.4, 5, 2.6]);
TABLE('Custom error DIDRegistry', ['Error', 'Kondisi'], [
  ['`AlreadyRegistered`', 'DID sudah terdaftar'],
  ['`NotRegistered`', 'DID belum terdaftar, atau tidak aktif (pada `initiateRecovery` dan `executeRecovery`)'],
  ['`InvalidParameters`', 'Alamat nol, `authKey` = `recoveryKey`, root nol, k < 2 atau n < k, `requestId` bukan yang terbaru, rotasi ke kunci yang sama, atau `recoveryWindow` = 0 saat *deploy*'],
  ['`InvalidSignature`', 'Panjang tanda tangan bukan 65 byte, s > q/2, v bukan 27/28, atau penanda tangan bukan pihak yang berwenang'],
  ['`RecoveryPending`', 'Masih ada permintaan terbuka saat `initiateRecovery`'],
  ['`NoPendingRecovery`', 'Tidak ada permintaan terbuka, atau permintaan sudah dieksekusi/dibatalkan'],
  ['`TimelockActive`', 'Eksekusi sebelum `executeAfter`'],
  ['`RecoveryExpired`', 'Eksekusi setelah `expiresAt`'],
  ['`Inactive`', 'DID sudah dinonaktifkan (pada rotasi sukarela atau deaktivasi ulang)'],
], [2.6, 7.4]);
H(2, 'Implementasi executeRecovery');
P('Potongan berikut adalah fungsi inti pemulihan. Urutan pemeriksaannya mengikuti pola *checks-effects*: semua syarat diperiksa sebelum *state* diubah, dan tidak ada panggilan keluar.');
CODE('Potongan kode 2. Fungsi executeRecovery pada DIDRegistry.sol (pemformatan digest dirapatkan)', `function executeRecovery(bytes32 didHash, uint256 requestId, bytes calldata signature) external {
    DIDDocument storage doc = _documents[didHash];
    if (doc.authKey == address(0) || !doc.active) revert NotRegistered();

    RecoveryRequest storage pending = _recoveries[didHash];
    if (pending.requestedAt == 0 || pending.executed || pending.cancelled) {
        revert NoPendingRecovery();
    }
    if (requestId != recoveryRequestCount[didHash]) revert InvalidParameters();
    if (block.timestamp < pending.executeAfter) revert TimelockActive();
    if (block.timestamp > pending.expiresAt) revert RecoveryExpired();

    bytes32 digest = keccak256(abi.encode(
        RECOVER_TYPEHASH, didHash, requestId,
        pending.newAuthKey, pending.newRecoveryKey, pending.newShareRoot,
        pending.threshold, pending.shareCount, block.chainid, address(this)));
    if (_recover(digest, signature) != doc.recoveryKey) revert InvalidSignature();

    address oldAuthKey = doc.authKey;
    doc.authKey = pending.newAuthKey;
    doc.recoveryKey = pending.newRecoveryKey;
    doc.shareRoot = pending.newShareRoot;
    doc.threshold = pending.threshold;
    doc.shareCount = pending.shareCount;
    doc.updatedAt = uint64(block.timestamp);
    doc.version += 1;
    pending.executed = true;

    emit RecoveryExecuted(didHash, requestId, pending.newAuthKey, doc.version);
    emit KeyRotated(didHash, oldAuthKey, pending.newAuthKey, doc.version);
}`);
H(2, 'Mitigasi Keamanan (OWASP Smart Contract Top 10)');
TABLE('Mitigasi keamanan kontrak (NFR-06)', ['Risiko', 'Mitigasi di DIDRegistry'], [
  ['Kontrol akses yang lemah', 'Semua aksi yang mengubah *state* diotorisasi tanda tangan, bukan `msg.sender`; tidak ada admin/*owner*; relayer tidak punya wewenang'],
  ['*Replay* tanda tangan', '*Digest* mengikat chainId dan alamat registry; `requestId` harus yang terbaru; rotasi dan deaktivasi terikat `version`; *flag* `executed`'],
  ['*Signature malleability*', 'Tanda tangan dengan s > q/2 atau v ∉ {27, 28} ditolak; penanda tangan alamat nol ditolak'],
  ['*Reentrancy*', 'Tidak ada *external call* maupun `delegatecall`; *state* diubah setelah semua pemeriksaan'],
  ['*Integer overflow/underflow*', '*Checked arithmetic* bawaan Solidity 0.8'],
  ['*Denial of service* lewat permintaan sampah', 'Satu permintaan terbuka per DID; permintaan kedaluwarsa setelah `recoveryWindow`; *recovery key* dapat membatalkan seketika'],
  ['Validasi masukan', '`_validateKeys`: alamat bukan nol, `authKey` ≠ `recoveryKey`, root bukan nol, 2 ≤ k ≤ n ≤ 255'],
], [3, 7]);
NOTE('Catatan: mitigasi di atas ditinjau dan diuji oleh tim sendiri (termasuk regresi audit pada `DIDRegistry.test.ts`), tetapi kontrak belum diaudit oleh pihak ketiga. Karena itu NFR-06 berstatus *partial*.');

// ------------------------------------------------------------ 14 Oracle
H(1, 'Oracle & Off-chain Integration');
P('Sistem **tidak memakai oracle**. Kontrak tidak membutuhkan data dari luar chain: semua keputusan (siapa pemilik kunci, apakah *timelock* sudah habis, apakah permintaan sudah kedaluwarsa) dapat diverifikasi on-chain dari tanda tangan dan `block.timestamp`. Oracle baru diperlukan untuk resolusi lintas chain atau atestasi eksternal (misalnya verifikasi dokumen kependudukan), yang berada di luar alur pemulihan. Integrasi *off-chain* dijalankan backend sebagai berikut:');
TABLE('Integrasi off-chain', ['Fungsi', 'Implementasi'], [
  ['Relayer', 'Backend mengirim transaksi atas nama pengguna dan membayar gas (`web3.py`). Setiap transaksi membawa tanda tangan pengguna, sehingga relayer tidak dapat mengubah parameter. Tabel `relay_locks` memastikan hanya satu transaksi per DID yang sedang berjalan (409 `busy`). Kuota per IP (30 transaksi/jam, tabel `relay_quota`) melengkapi *rate limit* nginx (6 transaksi/menit).'],
  ['Resolusi DID dan verifikasi login', '`eth_call` ke `getDocument`, tanpa transaksi, sehingga login tidak menunggu konfirmasi blok.'],
  ['Audit trail', 'Event kontrak dibaca sejak blok *deploy* dengan `eth_getLogs` dalam jendela sesuai batas node, diurutkan per blok dan *log index*, lalu disajikan lewat `GET /api/audit/:did`.'],
  ['Penyimpanan off-chain (PostgreSQL)', '`challenges`, `sessions`, `guardians` (kunci privat tersegel), `guardian_envelopes` (*ciphertext*), `share_tickets` dan `share_ticket_approvals`, `relay_locks`, `relay_quota`. Server tidak dapat membuka share.'],
  ['Penanganan error', 'Semua error API berbentuk `{error, code}`; penolakan kontrak muncul sebagai `400 contract_rejected`; RPC yang tidak tersedia menghasilkan error bertipe yang ditampilkan UI tanpa kehilangan *state*.'],
], [2.6, 7.4]);
TABLE('Endpoint utama API', ['Method dan path', 'Fungsi'], [
  ['`POST /api/identity/prepare`, `POST /api/identity/register`', '*Digest* registrasi; relay registrasi bertanda tangan'],
  ['`GET /api/did/:did`', 'Resolusi dokumen DID dan permintaan pemulihan aktif'],
  ['`GET /api/guardians`, `POST /api/shares/deposit`, `GET /api/shares/:did`', 'Kunci publik guardian; deposit *envelope* tersegel; jumlah *envelope*'],
  ['`POST /api/auth/challenge`, `POST /api/auth/verify`, `GET /api/auth/session`, `POST /api/auth/logout`', '*Challenge* EIP-712, verifikasi, cek sesi, logout'],
  ['`POST /api/recovery/initiate`, `/prepare`, `/execute`, `/cancel/prepare`, `/cancel`', 'Siklus permintaan pemulihan'],
  ['`POST /api/recovery/tickets`, `GET /api/recovery/tickets/:id`, `POST /api/recovery/tickets/:id/shares`', 'Tiket share, status persetujuan, rilis k share acak'],
  ['`GET /api/guardian/tickets`, `POST /api/guardian/tickets/:id/approve`', 'Konsol guardian (dengan `X-Guardian-Token`)'],
  ['`POST /api/identity/rotate` (+ `/prepare`), `POST /api/identity/deactivate` (+ `/prepare`)', 'Rotasi sukarela dan deaktivasi'],
  ['`GET /api/audit/:did`, `GET /api/health`', 'Event on-chain terdekode; status chain, registry, relayer'],
], [5.2, 4.8]);


// ------------------------------------------------------------ 15 Implementation & Evaluation
H(1, 'Implementation & Evaluation');
H(2, 'Implementasi');
P('Seluruh sistem berada di repositori `sss-did-recovery` dengan struktur berikut. Satu-satunya titik masuk operasional adalah `scripts/stack.sh` (`boot`, `test`, `demo`, `ui`, `screenshots`, `reset`).');
TABLE('Struktur repositori', ['Direktori', 'Isi'], [
  ['`infra/besu/`', 'Konfigurasi *genesis* QBFT (berkas jaringan dibangkitkan lokal, tidak di-*commit*)'],
  ['`packages/crypto`', 'Shamir, *commitment*, helper DID, *envelope* share, *benchmark*'],
  ['`packages/contracts`', '`DIDRegistry.sol`, uji Hardhat, skrip *deploy* (jaringan `besu`)'],
  ['`services/api`', 'Backend FastAPI, migrasi PostgreSQL, uji pytest; `demo_client/` adalah klien referensi sisi perangkat untuk uji dan demo'],
  ['`apps/web`', 'Konsol React (identitas, autentikasi, pemulihan, guardian, audit) dan image nginx; uji browser Playwright di `apps/web/e2e`'],
  ['`scripts/stack.sh`', 'Boot, dev, deploy, demo, test, ui, reset'],
  ['`docs/`', 'Arsitektur, keputusan (ADR), evaluasi, naskah demo, tangkapan layar'],
], [2.6, 7.4]);
P('Antarmuka berbentuk aplikasi pemilik akun dengan sidebar: identitas aktif dan status kunci selalu terlihat, menu Identitas, Aplikasi, Pemulihan, dan Riwayat, serta sisi guardian yang terpisah. Metafora visualnya formulir rangkap: setiap guardian memegang satu lembar salinan berwarna (putih, merah, kuning, hijau, biru) yang sama di semua layar. Saat pemulihan, lembar kembali satu per satu sesuai persetujuan guardian sampai jumlahnya mencapai ambang k.');
P('Antarmuka konsol berbahasa Indonesia. Tangkapan layar berikut dihasilkan otomatis oleh uji browser (`scripts/stack.sh screenshots`), sehingga selalu mencerminkan *build* terbaru.');
const SHOT_CAPTIONS = {
  '00-start': 'Layar awal: memilih ambang k dan jumlah guardian n; tiap guardian akan memegang satu lembar berwarna',
  '01-identity': 'Identitas aktif: lima lembar share tersegel per guardian dan dokumen DID dari registry',
  '02-auth': 'Autentikasi: login ke Portal Klinik dan Pasar Digital dengan DID yang sama',
  '03-recovery': 'Akun dipulihkan: set lembar baru dan perubahan dokumen di registry',
  '04-audit': 'Riwayat: event on-chain per transaksi dan blok',
  '07-recovery-pending': 'Pemulihan berjalan: lembar yang sudah kembali, kode tiket untuk guardian, dan timelock',
  '05-guardian': 'Konsol guardian: masuk dengan token per guardian dan menyetujui tiket',
  '06-foreign-request': 'Permintaan pemulihan pihak lain yang dibatalkan pemilik dengan recovery key',
};
const shots = fs.existsSync(SHOTS) ? fs.readdirSync(SHOTS).filter((f) => f.toLowerCase().endsWith('.png')).sort() : [];
if (!shots.length) P('[Belum ada tangkapan layar di ' + SHOTS + ']');
shots.forEach((f) => {
  const key = f.replace(/\.png$/i, '');
  const cap = SHOT_CAPTIONS[key] || ('Tangkapan layar ' + key.replace(/^\d+-/, '').replace(/[-_]/g, ' '));
  FIG(path.join(SHOTS, f), cap, { maxW: 6.0, maxH: 4.1 });
});
H(2, 'Lingkungan Uji');
T.env = TABLE('Lingkungan uji', ['Komponen', 'Spesifikasi'], [
  ['Mesin', 'Satu Mac Apple silicon; Docker melalui OrbStack'],
  ['Runtime', 'Node 26, Python 3.12'],
  ['Blockchain', 'Hyperledger Besu 25.9.0, QBFT 4 validator, chainId 1337, blok 2 detik'],
  ['Database', 'PostgreSQL 16 (container)'],
  ['Parameter kontrak', '`recoveryDelay` 20 detik, `recoveryWindow` 600 detik'],
  ['Tanggal pengukuran', '2 Desember 2026'],
], [3, 7]);
H(2, 'Metode');
TABLE('Instrumen evaluasi', ['Lapisan', 'Instrumen', 'Yang dibuktikan'], [
  ['Kripto', 'vitest (`@sss/crypto`), **13 tes**', 'Matematika Shamir, *commitment*, helper DID, ketidakcukupan k−1, share yang dimanipulasi'],
  ['Kontrak', '`hardhat test`, **18 tes**', 'Otoritas tanda tangan, *timelock*, *replay*, pembatalan, regresi audit'],
  ['API', 'pytest + PostgreSQL, **52 tes**', 'Kontrak HTTP, aturan *challenge*, alur pemulihan, aturan kotak share dan tiket guardian, kuota'],
  ['Kripto klien', '`npm run bench -w @sss/crypto` (500 iterasi)', 'Biaya split, combine, dan *commitment* per konfigurasi'],
  ['End-to-end', '`scripts/stack.sh demo`, 10 langkah', 'Seluruh cerita terhadap jaringan QBFT dan API sungguhan; keluar dengan kode non-nol bila ada asersi gagal'],
  ['Pengukuran', '`services/api/scripts/measure.py`', 'Latensi login dan setiap langkah pemulihan; gas dari *receipt*'],
  ['UI', '`scripts/stack.sh ui` (Playwright)', 'Seluruh cerita di browser, termasuk permintaan penyerang; tanpa *page error*; tangkapan layar'],
], [1.6, 3.4, 5]);
P('Uji unit kontrak memakai EVM *in-process* Hardhat karena menjalankan empat container per tes terlalu lambat; skrip end-to-end menjadi gerbang untuk jaringan Besu sungguhan. Demo menunggu *timelock* dengan jam dinding, tanpa jalan pintas `evm_increaseTime`.');
H(2, 'E1: Keberhasilan Pemulihan');
P('Skrip end-to-end menjalankan sisi perangkat secara nyata terhadap chainId 1337 dan memeriksa secara berurutan:');
TABLE('Hasil E1', ['Pemeriksaan', 'Harapan', 'Hasil'], [
  ['Registrasi dengan tanda tangan *auth key*', 'Diterima, version 1', 'Lulus'],
  ['5 *envelope* tersegel tersimpan, 0 share di perangkat', 'Pemetaan acak, hanya *ciphertext*', 'Lulus'],
  ['Login aplikasi A dan B dengan DID yang sama', 'Dua sesi independen', 'Lulus (±48 ms masing-masing)'],
  ['Tanda tangan aplikasi A dipakai di aplikasi B', 'Ditolak', '401 `bad_signature`'],
  ['Login tanpa *auth key*', 'Ditolak', '401'],
  ['Tiket orang asing tanpa persetujuan guardian', 'Tidak ada share keluar', '403 `awaiting_approval`'],
  ['Tiket pemilik, 3 guardian menyetujui dengan token masing-masing', '3 share dibungkus ulang ke kunci transport perangkat', 'Lulus'],
  ['Cek Merkle per share (daun dihitung ulang dari share)', 'Cocok dengan `shareRoot` on-chain', '3/3 lulus'],
  ['3 dari 5 share merekonstruksi rahasia', 'Alamat sama dengan `recoveryKey` on-chain', 'Lulus'],
  ['2 dari 5 share', 'Rahasia berbeda', 'Lulus (*threshold* berlaku)'],
  ['Share dimanipulasi / share palsu dengan bukti asli', 'Ditolak', 'Lulus (uji unit)'],
  ['Rotasi setelah *timelock* dengan tanda tangan *recovery key*', 'Version 2, *auth key* diganti', 'Lulus'],
  ['*Auth key* lama setelah rotasi', 'Ditolak', '401'],
  ['*Auth key* baru setelah rotasi', 'Diterima', '200'],
  ['Sesi yang dibuka kunci lama', 'Dicabut', '401 `session_revoked`'],
  ['Set share baru dideposit setelah rotasi (ditandatangani *auth key* baru)', '5 *envelope* di bawah root baru', 'Lulus'],
  ['Audit trail', 'Registrasi, permintaan, eksekusi, rotasi', '4 event'],
], [4.4, 3.2, 2.4]);
P('Seluruh pemeriksaan lulus. Kasus k−1 share, manipulasi share, dan penyegelan juga dicakup uji unit deterministik, sehingga tidak bergantung pada satu kali demo. Uji browser menjalankan cerita yang sama ditambah permintaan penyerang yang dibatalkan pemilik dengan *recovery key*. Jawaban untuk pertanyaan evaluasi pertama: dengan konfigurasi 3-of-5, pemulihan berhasil dengan 3 share dan gagal dengan 2 share, sesuai sifat SSS.');
H(2, 'E2: Waktu');
P('Semua angka berasal dari satu mesin lokal (Tabel ' + T.env + ') pada 2 Desember 2026, direproduksi dengan `npm run bench -w @sss/crypto` dan `uv run python scripts/measure.py`.');
TABLE('Waktu operasi kripto di klien (per operasi, 500 iterasi)', ['Operasi', '2-of-3', '3-of-5', '4-of-7'], [
  ['Split', '0,012 ms', '0,017 ms', '0,017 ms'],
  ['Combine (rekonstruksi)', '0,047 ms', '0,287 ms', '0,548 ms'],
  ['Commitment root', '0,076 ms', '0,116 ms', '0,160 ms'],
  ['Verifikasi bukti per share', '0,032 ms', '0,044 ms', '0,045 ms'],
  ['Encode + decode share', '0,003 ms', '0,003 ms', '0,003 ms'],
], [4, 2, 2, 2]);
P('Penyegelan menambah satu pertukaran X25519 serta HKDF-SHA256 dan ChaCha20-Poly1305 per share, yang tetap berada di rentang submilidetik. Rekonstruksi adalah satu-satunya langkah yang tumbuh superlinear (O(k²) invers *field* per *combine*), tetapi tetap jauh di bawah batas wajar perangkat pengguna (NFR-10).');
TABLE('Waktu autentikasi (30 kali login)', ['Jalur', 'Median', 'p95', 'Catatan'], [
  ['*Challenge* + tanda tangan EIP-712 + verifikasi', '48,0 ms', '64,4 ms', 'Dua *round trip* HTTP, satu tanda tangan ECDSA, satu `eth_call`; tanpa transaksi'],
], [3.6, 1.2, 1.2, 4]);
P('Target NFR-08 adalah 3 detik di luar konfirmasi chain. Median 48 ms berada sekitar dua orde besaran di bawah target karena autentikasi tidak pernah menunggu transaksi.');
TABLE('Waktu langkah pemulihan (sudut pandang perangkat, 3-of-5)', ['Langkah', 'Median', 'n'], [
  ['`initiateRecovery` di-relay dan terkonfirmasi', '1959 ms', '3'],
  ['Membuka tiket share', '26,7 ms', '3'],
  ['Satu persetujuan guardian (buka kunci + bungkus ulang share)', '23,8 ms', '9'],
  ['Rilis k share', '26,2 ms', '3'],
  ['Buka + verifikasi + rekonstruksi di perangkat', '1,1 ms', '3'],
  ['`executeRecovery` di-relay dan terkonfirmasi', '2062 ms', '3'],
], [6, 2, 2]);
P('Satu-satunya waktu tunggu wajib adalah *timelock* (parameter kontrak, 20 detik pada demo) ditambah waktu yang dibutuhkan pemilik untuk menghubungi k guardian. Transaksi yang di-relay terkonfirmasi dalam sekitar satu blok QBFT (kadens 2 detik); selebihnya hanya puluhan milidetik. Jawaban untuk pertanyaan evaluasi kedua: komputasi kriptografis bukan hambatan; waktu pemulihan didominasi parameter keamanan (*timelock*) dan faktor manusia.');
H(2, 'Biaya Gas');
TABLE('Gas per operasi kontrak (dari receipt)', ['Operasi', 'Gas terpakai', 'Event'], [
  ['`register`', '123.745', '1'],
  ['`initiateRecovery`', '142.834', '1'],
  ['`executeRecovery`', '69.371', '2 (executed + rotated)'],
  ['`cancelRecovery`', '39.616', '1'],
  ['`rotateAuthKey`', '44.154', '1'],
], [4, 3, 3]);
P('`initiateRecovery` paling mahal karena menulis satu struktur `RecoveryRequest` baru, sedangkan `executeRecovery` lebih murah karena sebagian besar menimpa *slot* yang sudah terisi. Pada jaringan privat harga gas nol, sehingga angka ini mengukur beban komputasi dan penyimpanan, bukan biaya uang. Dokumen on-chain tidak berisi share maupun rahasia: sekitar 87 byte per identitas, ditambah event.');
H(2, 'E3: Keamanan');
T.e3 = TABLE('Hasil E3: sifat keamanan yang diuji', ['Sifat', 'Uji', 'Bukti'], [
  ['Registrasi tidak dapat dipalsukan', 'Penanda tangan salah', '`DIDRegistry.test.ts` → `InvalidSignature`'],
  ['Rotasi tidak dapat dipalsukan', 'Penanda tangan acak, *request id* salah', '`InvalidSignature` / `NoPendingRecovery`'],
  ['Rotasi tidak dapat diulang', 'Eksekusi dua kali', 'Panggilan kedua *revert*'],
  ['Permintaan tidak dapat diduplikasi', '*Initiate* kedua saat masih *pending*', '`RecoveryPending`'],
  ['Pembatalan butuh kunci yang sah', '*Cancel* ditandatangani relayer', '`InvalidSignature`'],
  ['*Timelock* ditegakkan', 'Eksekusi sebelum `executeAfter`', '`TimelockActive`'],
  ['*Challenge* sekali pakai', 'Verifikasi *challenge* yang sama dua kali', 'Kedua → 404'],
  ['*Challenge* kedaluwarsa', 'Baris kedaluwarsa di PostgreSQL', '410 `challenge_expired`'],
  ['*Challenge* terikat aplikasi', 'Tanda tangan `app=market` dipakai di `klinik`', '401'],
  ['*Threshold* ditegakkan', 'Meminta kurang dari k share', '400 `below_threshold`'],
  ['Manipulasi share terdeteksi', 'Mengubah satu share', 'Root berubah, bukti gagal'],
  ['Server tidak dapat membaca share dari *dump*', 'Tinjauan *dump* database', 'Baris diawali `SD1`; kunci guardian tersegel (`test_guardian_keys_are_sealed_at_rest`)'],
  ['Tidak ada yang menarik share tanpa persetujuan', 'Tiket tanpa persetujuan', '403 `awaiting_approval`'],
  ['Setiap guardian butuh tokennya sendiri', 'Tanpa token, token salah, token guardian lain', '401 `guardian_auth`'],
  ['Kunci guardian butuh token guardian', '*Master key* saja, token lain', 'AEAD menolak (`test_guardian_keys_are_sealed_under_each_guardians_token`)'],
  ['Rilis tidak butuh kunci guardian', 'Setujui, rusak *master key*, rilis', 'Share tetap terekonstruksi (`test_release_needs_no_guardian_key`)'],
  ['Pemilik membersihkan permintaan sampah tanpa perangkat', 'Tiket pada permintaan sampah, batal dengan *recovery key*', '`test_owner_clears_a_junk_request_through_the_guardians` + uji UI'],
  ['Deposit butuh *auth key*', 'Tanpa tanda tangan, penanda tangan asing, urutan *envelope* diubah', '400 / 401 `bad_signature`'],
  ['Permintaan sampah tidak memblokir selamanya', 'Permintaan kedaluwarsa; *recovery key* membatalkan', 'Regresi audit `DIDRegistry.test.ts`'],
  ['Sesi mati saat kunci dirotasi', 'Rotasi, pakai sesi lama', '401 `session_revoked` (pytest + langkah e2e 09)'],
  ['Share palsu dengan bukti asli ditolak', '`verifyShare`', 'Ditolak (regresi audit kripto)'],
  ['Share terikat ke satu perangkat', 'Buka dengan kunci transport lain', 'Dekripsi gagal'],
  ['Kotak tersegel tidak deterministik', 'Segel plaintext yang sama dua kali', '*Ciphertext* berbeda'],
  ['Jumlah *envelope* ditegakkan', 'Deposit 2 *envelope* untuk set 5 share', '400 `envelope_count`'],
  ['Satu *envelope* per guardian', 'Id guardian ganda', '400 `duplicate_guardian`'],
  ['Deposit harus cocok dengan root', '`shareRoot` salah', '400 `root_mismatch`'],
  ['Chain tidak membocorkan rahasia', 'Tinjauan skema', 'Dokumen hanya berisi alamat dan root'],
  ['Relay bersamaan diserialkan', 'Baris `relay_locks` per DID', '409 `busy` selama transaksi berjalan'],
], [3.2, 3.2, 3.6]);
P('Jawaban untuk pertanyaan evaluasi ketiga: seluruh sifat keamanan yang diklaim terbukti melalui uji otomatis. Batasnya adalah sifat yang tidak diuji, terutama lapisan sosial guardian dan audit pihak ketiga (Bagian 15.10).');
H(2, 'Status Functional Requirements');
P('Legenda: **done** = diimplementasikan dan dicakup uji/e2e; **partial** = diimplementasikan dengan mekanisme setingkat prototipe.');
TABLE('Status FR', ['ID', 'Status', 'Bukti implementasi'], [
  ['FR-01', 'done', '`/api/identity/register`, tab Identitas'],
  ['FR-02', 'done', '`createAuthKeyPair` (browser)'],
  ['FR-03', 'done', '`DIDRegistry.register`'],
  ['FR-04', 'done', '`GET /api/did/:did`'],
  ['FR-05', 'done', 'Tab Identitas dan Pemulihan'],
  ['FR-06', 'done', '`/api/auth/challenge` + `/api/auth/verify`'],
  ['FR-07', 'done', '`AuthService.verify` (Python)'],
  ['FR-08', 'done', 'Dua aplikasi (Portal Klinik, Pasar Digital) di tab Autentikasi; e2e langkah 03'],
  ['FR-09', 'done', 'pytest + e2e (401/404/410)'],
  ['FR-10', 'done', '`POST /api/auth/logout` + UI'],
  ['FR-11', 'done', 'Skalar independen untuk *auth key* dan *recovery secret*'],
  ['FR-12', 'done', '`splitSecret`, pytest'],
  ['FR-13', 'done', '*Envelope* tersegel per guardian, pemetaan diacak CSPRNG, `POST /api/shares/deposit` ditandatangani *auth key*'],
  ['FR-14', 'done', '`initiateRecovery`'],
  ['FR-15', 'done', 'Share dirilis setelah k persetujuan guardian atas tiket perangkat; `verifyShare` + `combineShares` di browser'],
  ['FR-16', 'done', 'Tanda tangan oleh kunci hasil rekonstruksi'],
  ['FR-17', 'done', '`executeRecovery`'],
  ['FR-18', 'done', '`authKey` ditimpa, e2e 401; sesi kunci lama ikut dicabut'],
  ['FR-19', 'done', 'Setiap login dan pemeriksaan sesi meresolusi ulang dokumen'],
  ['FR-20', 'done', 'Event kontrak + `/api/audit`'],
], [1.2, 1.2, 7.6]);
H(2, 'Status Non-Functional Requirements');
TABLE('Status NFR', ['ID', 'Status', 'Catatan / bukti'], [
  ['NFR-01', 'done', 'Server hanya menyimpan *ciphertext*, *commitment*, dan kunci guardian tersegel di bawah token yang tidak disimpan; pytest memeriksa *dump*'],
  ['NFR-02', 'done', '`apps/web/src/identity.ts`, `sealing.ts`; pytest memastikan tidak ada share di server'],
  ['NFR-03', 'done', '*Nonce* 32 byte, TTL 120 detik, dihapus setelah dipakai'],
  ['NFR-04', 'done', '*Domain* EIP-712 + *field* `app`; e2e 401'],
  ['NFR-05', '**partial**', 'nginx dapat menerminasi TLS, tetapi demo berjalan HTTP di localhost'],
  ['NFR-06', '**partial**', 'Tanpa *external call*/`delegatecall`, *custom error*, cek *malleability*, *checked math*, kedaluwarsa permintaan; belum diaudit pihak ketiga'],
  ['NFR-07', 'done', 'API merilis share hanya setelah k persetujuan; klien dan uji mencakup k−1'],
  ['NFR-08', 'done', 'Median 48 ms, p95 64 ms'],
  ['NFR-09', 'done', 'Satu `eth_call`, di bawah 100 ms secara lokal'],
  ['NFR-10', 'done', '0,003–0,548 ms per operasi'],
  ['NFR-11', 'done', '±87 byte per dokumen + event; satu root alih-alih n *hash*'],
  ['NFR-12', 'done', 'Sembarang k dari n; demo kehilangan 2 dari 5'],
  ['NFR-13', 'done', 'Kedua aplikasi membaca dokumen yang sama'],
  ['NFR-14', 'done', 'Error bertipe `{error, code}` + pesan UI'],
  ['NFR-15', '**partial**', '`relay_locks` + penjaga kontrak mencegah duplikasi; klien dapat mencoba ulang, tetapi belum ada antrean *retry* otomatis'],
  ['NFR-16', 'done', '*Flag* `executed` + `requestId` terbaru + jendela kedaluwarsa'],
  ['NFR-17', 'done', 'Tidak ada nama, email, id perangkat, atau IP di chain'],
  ['NFR-18', 'done', 'Hanya Merkle root'],
  ['NFR-19', 'done', '6 jenis event (termasuk deaktivasi), diurutkan per blok dan *log index*'],
  ['NFR-20', '**partial**', 'UI hanya menampilkan jumlah dan status; demo menyimpan *ciphertext* dan kunci transport tiket di localStorage agar *reload* tidak menghilangkan permintaan'],
], [1.2, 1.2, 7.6]);
P('Ringkasan: 20 dari 20 FR berstatus *done*; 16 dari 20 NFR berstatus *done* dan 4 berstatus *partial* (NFR-05, NFR-06, NFR-15, NFR-20).');
H(2, 'Threats to Validity');
bullets([
  '**Jaringan uji privat.** QBFT empat validator di satu mesin memberi finalitas deterministik dan blok 2 detik; hasilnya tidak mewakili pasar gas atau *reorg* jaringan publik. Latensi login sengaja tidak melibatkan transaksi, dan latensi pemulihan didominasi *timelock*, bukan EVM.',
  '**Guardian disimulasikan.** Guardian berjalan sebagai layanan di samping API. Setiap guardian memiliki token sendiri dan kuncinya hanya terbuka saat ia menyetujui, tetapi proses API yang dibobol dapat melihat kunci tersebut. Lapisan sosial (siapa guardian, bagaimana pemilik menghubungi mereka untuk membacakan kode) hanya disimulasikan. Ini celah validitas eksternal terbesar.',
  '**Satu mesin.** *Benchmark* tidak mencakup ponsel kelas bawah, variasi kripto antarbrowser, atau *jitter* jaringan antara perangkat dan API.',
  '**Tanpa audit independen.** Klaim keamanan terbatas pada sifat yang diuji; kontrak belum ditinjau pihak ketiga.',
  '**Ukuran sampel.** Angka waktu berasal dari satu mesin dan sedikit pengulangan (n = 3 sampai 30), sehingga sebaiknya dibaca sebagai orde besaran, bukan *benchmark* lengkap.',
]);

// ------------------------------------------------------------ 16 Team
H(1, 'Team Contribution');
P('Rincian kontribusi setiap anggota dicatat pada sheet kontribusi kelompok:');
body.push(new Paragraph({ alignment: AlignmentType.LEFT, children: [new ExternalHyperlink({ link: 'https://docs.google.com/spreadsheets/d/19TVo_yTFqR4Z5wWlrrJ_QzyAsbn9XVwTsj3iLXieQMw/edit?gid=0#gid=0',
  children: [new TextRun({ text: 'https://docs.google.com/spreadsheets/d/19TVo_yTFqR4Z5wWlrrJ_QzyAsbn9XVwTsj3iLXieQMw/edit?gid=0#gid=0', style: 'Hyperlink', size: 20 })] })] }));
TABLE('Kontribusi anggota tim', ['No.', 'Nama', 'NIM', 'Kontribusi'], [
  ['1', 'Ahmad Ibrahim', '13523089', 'Backend FastAPI + PostgreSQL (challenge, resolusi DID, relayer, sesi), antarmuka web pemilik & guardian, pengamanan (rate limit, token guardian, pelepasan share), kerangka monorepo'],
  ['2', 'Ivan Wirawan', '13523046', 'Uji end-to-end & browser, deployment & CI, dokumen arsitektur & evaluasi, pengukuran waktu & gas'],
  ['3', 'Aloisius Adrian Stevan Gunawan', '13523054', 'Smart contract DIDRegistry, jaringan Besu QBFT & Docker, pustaka kripto SSS/Merkle & benchmark, dokumentasi stack'],
], [0.7, 3.2, 2, 4.1]);

// ------------------------------------------------------------ 17 Kesimpulan
H(1, 'Kesimpulan dan Saran');
H(2, 'Kesimpulan');
numbered([
  'Prototipe berhasil mengimplementasikan pemulihan akun terdesentralisasi untuk autentikasi lintas platform: satu DID dipakai di dua aplikasi, dan setelah perangkat hilang, akun dipulihkan dengan 3 dari 5 share *recovery secret* tanpa pihak tunggal yang memegang rahasia.',
  'Pemisahan kunci autentikasi dan *recovery secret*, ditambah rancangan dua fase (permintaan *permissionless*, eksekusi bertanda tangan *recovery key* setelah *timelock*, dan masa kedaluwarsa), memungkinkan pemilik yang kehilangan semua kunci tetap pulih tanpa membuka jalan pengambilalihan oleh pihak lain.',
  'Rekomendasi *randomized sharing* dari dosen terpenuhi: pemetaan share diacak di perangkat, share tersegel per guardian, rilis memerlukan k persetujuan guardian atas tiket yang terikat kunci transport perangkat, dan k share dipilih acak oleh sistem.',
  'Dari sisi waktu, operasi SSS di perangkat berada di bawah 1 ms, login median 48 ms (target 3 detik), dan setiap transaksi pemulihan sekitar 2 detik (satu blok QBFT). Waktu pemulihan total didominasi *timelock* dan waktu menghubungi guardian.',
  'Dari sisi keamanan, 28 sifat diuji otomatis (Tabel ' + T.e3 + ') dan semuanya lulus. Seluruh 20 FR terpenuhi; 16 dari 20 NFR terpenuhi penuh dan 4 parsial.',
]);
H(2, 'Saran');
bullets([
  'Menjalankan setiap guardian sebagai layanan terpisah dengan penyimpanan kunci dan kanal pengiriman sendiri; protokol *envelope* tersegel tidak perlu diubah.',
  'Mengaktifkan TLS di nginx (NFR-05) dan menambahkan antrean *retry* relayer (NFR-15); mempertimbangkan beberapa relayer atau gas yang dibayar pengguna untuk mengurangi risiko sensor.',
  'Menyimpan *state* pemulihan yang tertunda di penyimpanan aman perangkat, bukan localStorage (NFR-20).',
  'Melakukan audit kontrak oleh pihak ketiga (NFR-06), termasuk tinjauan tata letak *storage*, strategi *upgrade*, dan DoS melalui *spam* permintaan.',
  'Mengganti metode `did:sss` dengan resolusi standar (`did:ethr`/`did:key`) dan serialisasi dokumen W3C [3], serta menambahkan protokol *share refresh* agar set share yang bocor dapat diganti tanpa mengubah identitas.',
  'Menguji pada perangkat bergerak dan jaringan publik/testnet untuk memperkuat validitas eksternal.',
]);

// ------------------------------------------------------------ Daftar Pustaka
H(1, 'Daftar Pustaka', { numbered: false });
const REFS = [
  'A. Shamir, "How to share a secret," *Communications of the ACM*, vol. 22, no. 11, pp. 612–613, 1979, doi: 10.1145/359168.359176.',
  'S. Ambati, K. Adeel, J. Myers, dan N. Ivanov, "SoK: Self-Sovereign Digital Identities," arXiv:2603.06896, 2026. [Daring]. Tersedia: https://arxiv.org/abs/2603.06896',
  'W3C, "Decentralized Identifiers (DIDs) v1.0," W3C Recommendation, Jul. 2022. [Daring]. Tersedia: https://www.w3.org/TR/did-core/',
  'R. Bloemen, L. Logvinov, dan J. Evans, "EIP-712: Typed structured data hashing and signing," *Ethereum Improvement Proposals*, no. 712, 2017. [Daring]. Tersedia: https://eips.ethereum.org/EIPS/eip-712',
  'M. Swende dan N. Johnson, "EIP-191: Signed Data Standard," *Ethereum Improvement Proposals*, no. 191, 2016. [Daring]. Tersedia: https://eips.ethereum.org/EIPS/eip-191',
  'Hyperledger Besu, "Hyperledger Besu documentation." [Daring]. Tersedia: https://besu.hyperledger.org/ (diakses 5 Desember 2026).',
  'Hyperledger Besu, "QBFT," dalam *Hyperledger Besu documentation*, bagian *Private networks*, konsensus *proof of authority*. [Daring]. Tersedia: https://besu.hyperledger.org/ (diakses 5 Desember 2026).',
  'A. Langley, M. Hamburg, dan S. Turner, "Elliptic Curves for Security," RFC 7748, IETF, Jan. 2016, doi: 10.17487/RFC7748.',
  'H. Krawczyk dan P. Eronen, "HMAC-based Extract-and-Expand Key Derivation Function (HKDF)," RFC 5869, IETF, Mei 2010, doi: 10.17487/RFC5869.',
  'OWASP Foundation, "OWASP Smart Contract Top 10." [Daring]. Tersedia: https://owasp.org/www-project-smart-contract-top-10/ (diakses 5 Desember 2026).',
  'Certicom Research, "SEC 2: Recommended Elliptic Curve Domain Parameters," *Standards for Efficient Cryptography*, ver. 2.0, 2010.',
  'R. C. Merkle, "A digital signature based on a conventional encryption function," dalam *Advances in Cryptology – CRYPTO \'87*, LNCS vol. 293, Springer, 1988, pp. 369–378.',
  'Y. Nir dan A. Langley, "ChaCha20 and Poly1305 for IETF Protocols," RFC 8439, IETF, Jun. 2018, doi: 10.17487/RFC8439.',
];
REFS.forEach((r, i) => body.push(new Paragraph({ alignment: AlignmentType.LEFT, indent: { left: 567, hanging: 567 }, spacing: { after: 100 },
  tabStops: [{ type: TabStopType.LEFT, position: 567 }], children: [new TextRun({ text: '[' + (i + 1) + ']\t' }), ...runs(r)] })));


// ================================================================== FRONT MATTER + DOCUMENT
const center = (text, o = {}) => new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: o.after ?? 120, before: o.before ?? 0 },
  children: runs(text, { font: o.font || SANS, size: o.size || 24, bold: o.bold, color: o.color }) });
const titlePage = [
  center('LAPORAN TUGAS BESAR', { size: 28, bold: true, before: 1000, color: ACC }),
  center('IF4035 Blockchain', { size: 26, after: 700 }),
  center('Implementasi Pemulihan Akun Terdesentralisasi pada Sistem Autentikasi Lintas Platform Menggunakan Shamir\'s Secret Sharing', { size: 34, bold: true, after: 700, font: SERIF }),
  center('Area: Digital Identity', { size: 24, after: 700 }),
  center('Disusun oleh:', { size: 22, after: 120 }),
  center('Kelompok 3', { size: 24, bold: true, after: 160 }),
  center('Ahmad Ibrahim (13523089)', { size: 22, after: 40 }),
  center('Ivan Wirawan (13523046)', { size: 22, after: 40 }),
  center('Aloisius Adrian Stevan Gunawan (13523054)', { size: 22, after: 1500 }),
  center('Program Studi Teknik Informatika', { size: 24, bold: true, after: 40 }),
  center('Sekolah Teknik Elektro dan Informatika', { size: 24, bold: true, after: 40 }),
  center('Institut Teknologi Bandung', { size: 24, bold: true, after: 40 }),
  center('Semester I Tahun Akademik 2026/2027', { size: 24, after: 0 }),
];

// Static TOC. Page numbers come from pages.json (second pass, measured on the rendered PDF).
const toc = [new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun('Daftar Isi')] })];
tocEntries.forEach((e) => {
  const page = PAGES[e.label] != null ? String(PAGES[e.label]) : '00';
  const sz = e.level === 1 ? 21 : 20;
  toc.push(new Paragraph({
    tabStops: [{ type: TabStopType.RIGHT, position: CONTENT_W, leader: 'dot' }],
    indent: { left: e.level === 1 ? 0 : 400 }, spacing: { before: e.level === 1 ? 90 : 0, after: 20, line: 264 },
    children: [new InternalHyperlink({ anchor: e.id, children: [new TextRun({ text: e.label, font: SANS, size: sz, bold: e.level === 1 })] }),
      new TextRun({ text: '\t' + page, font: SANS, size: sz, bold: e.level === 1 })],
  }));
});

const PAGE = { size: { width: 11906, height: 16838 }, margin: { top: 1440, bottom: 1440, left: 1440, right: 1440, header: 708, footer: 708 } };
const doc = new Document({
  creator: 'Kelompok 3 IF4035', title: 'Laporan Tugas Besar IF4035 - Pemulihan Akun Terdesentralisasi dengan SSS',
  description: 'Laporan tugas besar IF4035 Blockchain, area Digital Identity',
  styles: {
    default: { document: { run: { font: SERIF, size: 24 }, paragraph: { spacing: { after: 120, line: 288 } } } },
    paragraphStyles: [
      { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: SANS, size: 30, bold: true, color: ACC }, paragraph: { spacing: { before: 360, after: 160 }, keepNext: true, keepLines: true, outlineLevel: 0 } },
      { id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: SANS, size: 25, bold: true, color: '1A1A1A' }, paragraph: { spacing: { before: 240, after: 120 }, keepNext: true, keepLines: true, outlineLevel: 1 } },
      { id: 'Heading3', name: 'Heading 3', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: SANS, size: 23, bold: true }, paragraph: { spacing: { before: 180, after: 80 }, keepNext: true, outlineLevel: 2 } },
      { id: 'Caption', name: 'Caption', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: SANS, size: 18, color: '333333' }, paragraph: { spacing: { before: 60, after: 200 } } },
    ],
  },
  numbering: { config: [
    { reference: 'bul', levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 540, hanging: 300 } } } }] },
    ...numberingConfigs,
  ] },
  sections: [
    { properties: { page: PAGE }, children: titlePage },
    { properties: { page: { ...PAGE, pageNumbers: { start: 1, formatType: 'lowerRoman' } } },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: [PageNumber.CURRENT], font: SANS, size: 18, color: '444444' })] })] }) },
      children: toc },
    { properties: { page: { ...PAGE, pageNumbers: { start: 1, formatType: 'decimal' } } },
      headers: { default: new Header({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: 'B8C0CA', space: 4 } },
        children: [new TextRun({ text: 'IF4035 Blockchain · Pemulihan Akun Terdesentralisasi dengan Shamir\'s Secret Sharing', font: SANS, size: 16, color: '666666' })] })] }) },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: [PageNumber.CURRENT], font: SANS, size: 18, color: '444444' })] })] }) },
      children: body },
  ],
});

fs.mkdirSync(path.dirname(OUT), { recursive: true });
Packer.toBuffer(doc).then((buf) => {
  fs.writeFileSync(OUT, buf);
  fs.writeFileSync(OUT.replace(/\.docx$/, '.headings.json'), JSON.stringify(tocEntries.map((e) => e.label)));
  console.log('wrote ' + OUT + ' (' + figNo + ' gambar, ' + tabNo + ' tabel, ' + shots.length + ' screenshot, ' + tocEntries.length + ' entri daftar isi)');
});
