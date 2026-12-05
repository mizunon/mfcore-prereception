/*
 * 分岐カード (card.html) の URL を作る (Host なしで表示と警告を確かめる用)。
 *
 *   node tools/make_card.js [--url <card.html の URL>] [--age <分>] [--seats <席数>] [--pending <未確定の席数>] [--host <名前>] [--svg <出力ファイル>]
 *
 *   --url      既定は公開先。手元で確かめるなら http://127.0.0.1:8765/card.html
 *   --age      作成時刻を今から何分前にするか (既定 0)。25 にすると開いた直後から「古い可能性」の警告、-25 で「時刻が合いません」
 *   --seats    席数 (既定 4、1〜16)
 *   --pending  末尾から何席を未確定にするか (既定 0)
 *   --host     Host の名前 (既定 make-card)。同じ名前のカードどうしで「このタブより新しいカードがあります」を判定する
 *   --svg      QR を SVG のファイルに書く (画面に出してスマホで読む)。Host と同じく誤り訂正 L、URL の前半はバイト・Base32 の部分は英数字
 *
 * URL は標準出力、説明は標準エラーに出す。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const CardCodec = require(path.join(__dirname, '..', 'cardcodec.js'));
const qrcode = require(path.join(__dirname, '..', 'vendor', 'qrcode.js'));

let url = 'https://mizunon.github.io/mfcore-prereception/card.html';
let ageMin = 0, seatCount = 4, pending = 0, host = 'make-card', svg = null;
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--url') url = args[++i];
  else if (args[i] === '--age') ageMin = parseFloat(args[++i]);
  else if (args[i] === '--seats') seatCount = parseInt(args[++i], 10);
  else if (args[i] === '--pending') pending = parseInt(args[++i], 10);
  else if (args[i] === '--host') host = args[++i];
  else if (args[i] === '--svg') svg = args[++i];
  else { console.error('使い方: node tools/make_card.js [--url <URL>] [--age <分>] [--seats <席数>] [--pending <席数>] [--host <名前>] [--svg <ファイル>]'); process.exit(2); }
}
if (!url || !Number.isFinite(ageMin) || !(seatCount >= 1 && seatCount <= 16) || !(pending >= 0 && pending <= seatCount)) {
  console.error('引数が不正です (--seats は 1〜16、--pending は 0〜席数)');
  process.exit(2);
}

const NAMES = ['山田 太郎', 'yamada', '佐藤 花子', '', '高橋', 'Tanaka Ken', '伊藤 美咲', '', 'watanabe', '中村 翔', '小林', '加藤 さくら', '', '吉田', 'Sasaki', '松本 一郎'];
const CHOICES = ['0:うごめく遷移口', '1:赤いキューブ', '2:青の回廊', '3:空魚'];
const now = Math.floor(Date.now() / 1000);
const card = {
  generatedAt: now - Math.round(ageMin * 60),
  sessionStartedAt: now - 25 * 60,
  eventLabel: 'テストイベント',
  hostLabel: host,
  seats: [],
};
for (let i = 0; i < seatCount; i++) {
  card.seats.push({ label: String(i + 1), name: NAMES[i], choice: CHOICES[(i * 3 + 1) % CHOICES.length], confirmed: i < seatCount - pending, guest: NAMES[i] === '' });
}

const full = url.split('#')[0] + CardCodec.toFragment(CardCodec.encode(card));

// QR の大きさ (Host と同じ詰め方)
const cut = full.indexOf('#c=') + 3;
qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
const qr = qrcode(0, 'L');
qr.addData(full.slice(0, cut), 'Byte');
qr.addData(full.slice(cut), 'Alphanumeric');
qr.make();
const n = qr.getModuleCount();
console.error(`${seatCount} 席 (未確定 ${pending})、作成は ${ageMin} 分前、URL ${full.length} 文字 → QR ${n} マス角 (余白込み ${n + 8})`);
if (svg) {
  fs.writeFileSync(svg, qr.createSvgTag({ cellSize: 6, margin: 24, scalable: true }));
  console.error('QR を書きました: ' + svg);
}
console.log(full);
