// Node での検査: node test/run_node.js  (失敗が 1 件でもあれば終了コード 1)
'use strict';
const path = require('path');
const Codec = require(path.join(__dirname, '..', 'codec.js'));
const Store = require(path.join(__dirname, '..', 'store.js'));
const Tests = require(path.join(__dirname, 'tests.js'));
const qrcode = require(path.join(__dirname, '..', 'vendor', 'qrcode.js'));

const result = Tests.run(Codec, Store);
let pass = result.pass;
const failures = result.failures.slice();
function check(cond, what) { if (cond) pass++; else failures.push(what); }

// QR の大きさ (同梱の qrcode-generator、英数字モード)。app.js の makeQr と同じ選び方: 誤り訂正 M で 57 マス以内なら M、超えたら L
function makeQr(text) {
  let last = null;
  for (const level of ['M', 'L']) {
    try {
      const qr = qrcode(0, level);
      qr.addData(text, 'Alphanumeric');
      qr.make();
      last = { qr, level };
      if (level === 'M' && qr.getModuleCount() > 57) continue;
      return last;
    } catch (e) { /* 入り切らない → 次の水準 */ }
  }
  return last;
}
const nine = [];
for (let n = 0; n < 9; n++) nine.push({ user_code: 'RCDR-26-N0000' + n, username: 'user' + n, issued_at: 1793336730 + n, sig: '8f1b9c4e2a7d3f6b5c8e1a9d2f4b6c8e' });
const sizes = [];
for (const [label, members, max] of [
  ['1 人', nine.slice(0, 1), 4],
  ['4 人 (英数字の名前)', nine.slice(0, 4), 4],
  ['4 人 (日本語 / 絵文字の名前を含む)', Tests.MEMBERS.slice(0, 4), 4],
  ['6 人を 1 枚', nine.slice(0, 6), 8],
  ['8 人を 1 枚', nine.slice(0, 8), 8],
]) {
  const text = Codec.encodeGroup(members, max)[0];
  const made = makeQr(text);
  check(made !== null, label + ' を QR にできる');
  if (made) sizes.push(`${label}: ${text.length} 文字 → ${made.qr.getModuleCount()} マス角 (誤り訂正 ${made.level})`);
}
const typical = makeQr(Codec.encodeGroup(nine.slice(0, 4), 4)[0]);
check(typical && typical.qr.getModuleCount() <= 57, '英数字の名前 4 人は 57 マス角以内');

// 版: version.js と sw.js は同じ値 (ブラウザは sw.js のバイト列の変化で更新を見つけるので、sw.js にも版を書いている)
const fs = require('fs');
const root = path.join(__dirname, '..');
const pageVersion = (/APP_VERSION\s*=\s*'([^']+)'/.exec(fs.readFileSync(path.join(root, 'version.js'), 'utf8')) || [])[1];
const swText = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
const swVersion = (/var VERSION\s*=\s*'([^']+)'/.exec(swText) || [])[1];
check(!!pageVersion && pageVersion === swVersion, `version.js (${pageVersion}) と sw.js (${swVersion}) の版が同じ`);
check(!/importScripts\s*\(/.test(swText.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')), 'sw.js は importScripts を使わない (版を別ファイルに置くと更新が見つからない)');

// Service Worker がキャッシュするファイルが実在し、index.html が読むファイルはすべてキャッシュに入っている
const assets = (/var ASSETS = \[([\s\S]*?)\];/.exec(swText) || [, ''])[1].match(/'([^']+)'/g).map(s => s.slice(1, -1));
for (const a of assets) if (a !== './') check(fs.existsSync(path.join(root, a)), 'キャッシュするファイルがある: ' + a);
// ページごとに: 読むファイルはすべてキャッシュに入っている / インラインの script・style・イベント属性が無い (CSP で禁じている)
const pages = {};
for (const page of ['index.html', 'card.html']) {
  check(assets.includes(page), 'ページがキャッシュに入っている: ' + page);
  const html = fs.readFileSync(path.join(root, page), 'utf8');
  pages[page] = html;
  const referenced = Array.from(html.matchAll(/(?:src|href)="([^"]+)"/g)).map(m => m[1]);
  for (const r of referenced) check(assets.includes(r), page + ' が読むファイルはキャッシュに入れる: ' + r);
  check(!/<script(?![^>]*\ssrc=)[^>]*>/i.test(html), page + ' にインラインの script が無い');
  check(!/<style[\s>]/i.test(html) && !/\sstyle="/i.test(html), page + ' にインラインの style が無い');
  check(!/\son[a-z]+="/i.test(html), page + ' にイベント属性 (on…=) が無い');
}
// 分岐カードはホーム画面に入れるものではない (manifest を読まない)。どこにも送信しないことを CSP でも強制する
check(!/rel="manifest"/.test(pages['card.html']), 'card.html は manifest を読まない');
check(/connect-src 'none'/.test(pages['card.html']), "card.html の CSP は connect-src 'none'");

// e2e (test/e2e_chrome.js) がサイトの写しに入れる一覧に、キャッシュするファイルが全部ある (無いと写しで Service Worker が入らない)
const e2eText = fs.readFileSync(path.join(__dirname, 'e2e_chrome.js'), 'utf8');
const siteItems = (/const SITE_ITEMS = \[([\s\S]*?)\];/.exec(e2eText) || [, ''])[1].match(/'([^']+)'/g).map(s => s.slice(1, -1));
for (const a of assets) if (a !== './') check(siteItems.includes(a) || siteItems.includes(a.split('/')[0]), 'e2e の写しに入れる: ' + a);

// ── 分岐カード (cardcodec.js) ──
const CardCodec = require(path.join(__dirname, '..', 'cardcodec.js'));
const CardTests = require(path.join(__dirname, 'card_tests.js'));
const cardResult = CardTests.run(CardCodec, Codec);
pass += cardResult.pass;
for (const f of cardResult.failures) failures.push('分岐カード: ' + f);

// 分岐カードの QR の大きさ。Host (ZXing の QR_COMPACT) と同じく、URL の前半はバイト、Base32 の部分は英数字のモードで、誤り訂正は L
function makeCardQr(url) {
  const cut = url.indexOf('#c=') + 3;
  qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
  const qr = qrcode(0, 'L');
  qr.addData(url.slice(0, cut), 'Byte');
  qr.addData(url.slice(cut), 'Alphanumeric');
  qr.make();
  return qr;
}
const CARD_PAGE = 'https://mizunon.github.io/mfcore-prereception/card.html';
for (const [label, vector, maxModules] of [
  ['分岐カード 0 席', CardTests.VECTOR_0, 37],
  ['分岐カード 4 席 (日本語 / 絵文字の名前を含む)', CardTests.VECTOR_4, 57],
  ['分岐カード 8 席', CardTests.VECTOR_8, 65],
]) {
  const url = CARD_PAGE + CardCodec.toFragment(vector);
  const n = makeCardQr(url).getModuleCount();
  sizes.push(`${label}: URL ${url.length} 文字 → ${n} マス角 (誤り訂正 L、余白なし)`);
  check(n <= maxModules, `${label} は ${maxModules} マス角以内 (実際 ${n})`);
}

console.log(sizes.join('\n'));
console.log(`pass=${pass} fail=${failures.length}`);
for (const f of failures) console.log('  FAIL ' + f);
process.exit(failures.length === 0 ? 0 : 1);
