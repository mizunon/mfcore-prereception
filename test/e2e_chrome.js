/*
 * 通しの検査 (PC の Chrome、スマホ不要): 偽カメラに会員 QR の映像を流し、
 *   カメラ読取 → 一覧 → リロードしても残る → まとめ QR の表示 (画面の QR を読み戻して照合) → 消去
 * を実際のページで確かめる。続けて、版を上げたときの切り替え (設定の「最新版に更新」/ 開いた直後の自動切り替え /
 * 作業中の「新しい版があります」) も確かめる。
 * 分岐カード (card.html) も同じ流れの中で確かめる: 表示 / 開いたまま 20 分を過ぎると警告に変わる / '#' が変わると描き直す /
 * 新しいカードの検査 / 壊れたデータ / 回線なし / 版の切り替え (分岐カードを知らない古い版が入っている端末を含む)。
 *
 *   node test/e2e_chrome.js
 *
 * サイトの写しを作業フォルダに作り、このスクリプト自身が配信する (公開先と同じ Cache-Control: max-age=600 を返す)。
 * 版の切り替えの検査では、その写しの version.js / sw.js を書き換える (リポジトリのファイルは変えない)。
 *
 * 環境変数: CHROME (chrome.exe のパス) / E2E_TMP (作業フォルダ) / E2E_PORT (Chrome の操作用、既定 9333) /
 *   E2E_HTTP_PORT (配信用、既定 8766) / E2E_URL (公開先などを直接検査する。この場合、版の切り替えの検査は省く)
 * Node 22 以上 (組み込みの WebSocket / fetch を使う)。失敗が 1 件でもあれば終了コード 1。
 */
'use strict';
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const qrcode = require(path.join(__dirname, '..', 'vendor', 'qrcode.js'));
const Codec = require(path.join(__dirname, '..', 'codec.js'));
const CardCodec = require(path.join(__dirname, '..', 'cardcodec.js'));

const ROOT = path.join(__dirname, '..');
const EXTERNAL_URL = process.env.E2E_URL || '';
const HTTP_PORT = parseInt(process.env.E2E_HTTP_PORT || '8766', 10);
const URL_BASE = EXTERNAL_URL || `http://127.0.0.1:${HTTP_PORT}/`;
const PORT = parseInt(process.env.E2E_PORT || '9333', 10);
const TMP = process.env.E2E_TMP || fs.mkdtempSync(path.join(os.tmpdir(), 'prereception-e2e-'));
const CHROME = process.env.CHROME || [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find(p => fs.existsSync(p));

let pass = 0;
const failures = [];
function check(cond, what) { if (cond) { pass++; console.log('  ok   ' + what); } else { failures.push(what); console.log('  FAIL ' + what); } }
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ── 偽カメラの映像 (Y4M): 会員 QR を順に映す ──

const W = 480, H = 360, FPS = 30;
const nowSec = Math.floor(Date.now() / 1000);
const SIG = '8f1b9c4e2a7d3f6b5c8e1a9d2f4b6c8e';
const jsonA = JSON.stringify({ user_code: 'RCDR-26-A7K2N5', username: 'yamada', issued_at: nowSec, sig: SIG });
const jsonB = JSON.stringify({ user_code: 'RCDR-26-B3M8Q1', username: '山田 太郎', issued_at: nowSec, sig: '00112233445566778899aabbccddeeff' });
const jsonOld = JSON.stringify({ user_code: 'RCDR-26-C9X4T7', username: 'kinou', issued_at: nowSec - 86400 * 2, sig: SIG });
const jsonD = JSON.stringify({ user_code: 'RCDR-26-D2H6W3', username: '佐藤', sig: 'ffeeddccbbaa99887766554433221100' });   // issued_at 無し、JSON のまま (UTF-8)
const SCENES = [
  { label: 'A (JSON、今日発行)', text: jsonA, mode: 'Byte' },
  { label: 'B (Base32、日本語名)', text: Codec.base32Encode(new TextEncoder().encode(jsonB)), mode: 'Alphanumeric' },
  { label: '一昨日発行', text: jsonOld, mode: 'Byte' },
  { label: '会員 QR でない', text: 'https://example.com/not-a-member', mode: 'Byte' },
  { label: 'D (JSON、日本語名、issued_at 無し)', text: jsonD, mode: 'Byte' },
];

function qrFrame(text, mode) {
  qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
  const q = qrcode(0, 'M');
  q.addData(text, mode);
  q.make();
  const n = q.getModuleCount();
  const px = Math.floor(Math.min(W, H) / (n + 8));
  const size = (n + 8) * px;
  const x0 = Math.floor((W - size) / 2), y0 = Math.floor((H - size) / 2);
  const y = Buffer.alloc(W * H, 110);                    // 灰色の背景
  for (let yy = 0; yy < size; yy++) y.fill(235, (y0 + yy) * W + x0, (y0 + yy) * W + x0 + size);   // 白い余白
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    if (!q.isDark(r, c)) continue;
    for (let yy = 0; yy < px; yy++) {
      const row = (y0 + (r + 4) * px + yy) * W + x0 + (c + 4) * px;
      y.fill(16, row, row + px);
    }
  }
  return y;
}

function writeY4m(file) {
  const uv = Buffer.alloc((W / 2) * (H / 2) * 2, 128);
  const blank = Buffer.alloc(W * H, 110);
  const fd = fs.openSync(file, 'w');
  fs.writeSync(fd, `YUV4MPEG2 W${W} H${H} F${FPS}:1 Ip A1:1 C420jpeg\n`);
  const frame = y => { fs.writeSync(fd, 'FRAME\n'); fs.writeSync(fd, y); fs.writeSync(fd, uv); };
  for (const s of SCENES) {
    const y = qrFrame(s.text, s.mode);
    for (let i = 0; i < 36; i++) frame(y);      // 1.2 秒
    for (let i = 0; i < 12; i++) frame(blank);  // 0.4 秒
  }
  fs.closeSync(fd);
}

// ── Chrome DevTools Protocol ──

async function connect() {
  let target = null;
  for (let i = 0; i < 50 && !target; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      target = list.find(t => t.type === 'page');
    } catch (e) { /* まだ起動中 */ }
    if (!target) await sleep(200);
  }
  if (!target) throw new Error('Chrome に接続できません');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let seq = 0;
  const pending = new Map();
  const consoleErrors = [];
  ws.onmessage = ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); msg.error ? p.rej(new Error(msg.error.message)) : p.res(msg.result); }
    else if (msg.method === 'Runtime.exceptionThrown') consoleErrors.push('例外: ' + (msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text));
    else if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
      // この検査は実際のタップをしないので、振動 (navigator.vibrate) はブラウザに止められる。実機ではタップ後なので鳴る
      if (!/navigator\.vibrate/.test(msg.params.entry.text)) consoleErrors.push('ログ: ' + msg.params.entry.text);
    }
    else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') consoleErrors.push('console.error: ' + msg.params.args.map(a => a.value || a.description).join(' '));
  };
  const send = (method, params) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params: params || {} })); });
  const evaluate = async expr => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('evaluate: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text) + '\n  ' + expr);
    return r.result.value;
  };
  const screenshot = async file => { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(file, Buffer.from(r.data, 'base64')); };
  return { send, evaluate, screenshot, consoleErrors, close: () => ws.close() };
}

const MEMBERS_JS = `Array.from(document.querySelectorAll('#members li')).map(li => li.querySelector('.name').textContent + '|' + li.querySelector('.code').textContent.split(' ')[0])`;

// ── サイトの写しと配信 ──

// sw.js の ASSETS にあるファイルは全部ここに入れる (無いと写しで cache.addAll が 404 になり Service Worker が入らない。run_node.js が検査する)
const SITE_ITEMS = ['index.html', 'app.css', 'app.js', 'codec.js', 'store.js', 'sw.js', 'version.js', 'card.html', 'card.css', 'card.js', 'cardcodec.js', 'manifest.webmanifest', 'vendor', 'icons'];
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
};

function copySite(dst) {
  fs.rmSync(dst, { recursive: true, force: true });
  fs.mkdirSync(dst, { recursive: true });
  for (const item of SITE_ITEMS) fs.cpSync(path.join(ROOT, item), path.join(dst, item), { recursive: true });
}

/** 公開先 (GitHub Pages) と同じく max-age=600 と ETag を返す静的サーバー。 */
function startServer(dir, port) {
  const server = http.createServer((req, res) => {
    // server.down = true の間は接続を切る (回線なしの再現。Chrome の「オフライン」の模擬はページの通信にしか効かず、
    // Service Worker の更新確認の通信には効かないので、サーバー側でも止める)
    if (server.down) { req.socket.destroy(); return; }
    let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.join(dir, rel);
    if (!file.startsWith(dir) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end('not found'); return; }
    const st = fs.statSync(file);
    const etag = `"${st.size}-${Math.round(st.mtimeMs)}"`;
    const headers = { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'max-age=600', ETag: etag };
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); res.end(); return; }
    res.writeHead(200, headers);
    res.end(fs.readFileSync(file));
  });
  return new Promise((resolve, reject) => { server.on('error', reject); server.listen(port, '127.0.0.1', () => resolve(server)); });
}

function siteVersion(dir) {
  return /APP_VERSION\s*=\s*'([^']+)'/.exec(fs.readFileSync(path.join(dir, 'version.js'), 'utf8'))[1];
}

/** 写しの版を上げる (version.js と sw.js の両方 = 実際の公開と同じ)。 */
function setSiteVersion(dir, to) {
  const from = siteVersion(dir);
  for (const f of ['version.js', 'sw.js']) {
    const p = path.join(dir, f);
    fs.writeFileSync(p, fs.readFileSync(p, 'utf8').split(`'${from}'`).join(`'${to}'`));
  }
}

/** 画面の版表示が v<version> になるまで待つ (読み込み直しの間は評価に失敗するので握る)。 */
async function waitVersion(cdp, version, ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      if (await cdp.evaluate(`document.getElementById('ver') ? document.getElementById('ver').textContent : ''`) === 'v' + version) return true;
    } catch (e) { /* 読み込み直しの途中 */ }
    await sleep(300);
  }
  return false;
}

async function waitFor(cdp, expr, ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try { if (await cdp.evaluate(expr)) return true; } catch (e) { /* 読み込み直しの途中 */ }
    await sleep(300);
  }
  return false;
}

// ── 事前受付の画面 (index.html) の読み込み待ち ──
// 決まった秒数では待たない: 公開先 (E2E_URL) は回線越しなので、キャッシュを通さない再読み込みの直後は、スクリプトの読み込みに
// 1 秒以上かかることがある (画面の部品はあるのに app.js がまだ動いていない状態を検査してしまう)。

/** app.js が動いて最初の描画が終わっている (版の表示があり、グループの行にボタンがある)。__e2eOld = 読み込み直す前の文書の印。 */
const INDEX_READY_JS = `!window.__e2eOld && !!document.getElementById('ver') && document.getElementById('ver').textContent.charAt(0) === 'v' && document.querySelectorAll('#groups button').length > 0`;

/** 今の文書に印を付ける (この後の読み込み直し / 移動が終わる前の、古い文書を「準備できた」と見間違えないため)。 */
async function markOldDocument(cdp) {
  try { await cdp.evaluate(`window.__e2eOld = true`); } catch (e) { /* 評価できない文書 (読み込みの途中) はそのまま */ }
}

async function waitIndexReady(cdp) {
  const ok = await waitFor(cdp, INDEX_READY_JS, 20000);
  if (!ok) console.log('  (注意) 事前受付の画面の準備を 20 秒待っても終わりませんでした');
  await sleep(200);
  return ok;
}

/** 事前受付の画面を読み込み直して、描画が終わるまで待つ。ignoreCache = キャッシュ (Service Worker を含む) を通さない。 */
async function reloadIndex(cdp, ignoreCache) {
  await markOldDocument(cdp);
  await cdp.send('Page.reload', ignoreCache ? { ignoreCache: true } : {});
  return waitIndexReady(cdp);
}

// ── 分岐カード (card.html) ──

const CARD_HOST = 'e2e-host';
const CARD_LATEST_KEY = 'mfcore.card.latest.' + CARD_HOST;
const unixNow = () => Math.floor(Date.now() / 1000);
const CARD_SESSION_AT = unixNow() - 30 * 60;   // コマの開始は固定 (作成時刻だけ違うカードを「同じ内容」にするため)

/** 検査用のカード (4 席: 確定の会員 / 確定のゲスト / 未確定 / 分岐の記録なし)。edit で中身を変える。 */
function sampleCard(generatedAt, edit) {
  const card = {
    generatedAt, sessionStartedAt: CARD_SESSION_AT, eventLabel: 'テストイベント', hostLabel: CARD_HOST,
    seats: [
      { label: '1', name: '山田 太郎', choice: '3:空魚', confirmed: true, guest: false },
      { label: '2', name: '', choice: '0:うごめく遷移口', confirmed: true, guest: true },
      { label: '3', name: 'sato', choice: '3:空魚', confirmed: false, guest: false },
      { label: '4', name: 'tanaka', choice: null, confirmed: false, guest: false },
    ],
  };
  if (edit) edit(card);
  return card;
}

const cardFragment = card => CardCodec.toFragment(CardCodec.encode(card));
const cardUrl = card => URL_BASE + 'card.html' + cardFragment(card);

/** Base32 の中身 (CRC を除く) を書き換えて CRC を付け直す (版の違うデータなどを作る)。 */
function rebuildCardText(text, edit) {
  const body = Array.from(Codec.base32Decode(text)).slice(0, -2);
  edit(body);
  const crc = Codec.crc16(body, 0, body.length);
  body.push((crc >> 8) & 0xFF, crc & 0xFF);
  return Codec.base32Encode(body);
}

const CARD_AGE_JS = `document.documentElement.getAttribute('data-age')`;
const CARD_SEATS_JS = `Array.from(document.querySelectorAll('#seats .seat')).map(li => li.querySelector('.seatLabel').textContent + '|' + (li.querySelector('.seatName') ? li.querySelector('.seatName').textContent : '') + '|' + li.querySelector('.choice').textContent + '|' + li.className)`;
const CARD_SEATS_4 = JSON.stringify(['席 1|山田 太郎|3:空魚|seat', '席 2|ゲスト|0:うごめく遷移口|seat', '席 3|sato|未確定3:空魚|seat pending', '席 4|tanaka|分岐の記録なし|seat none']);
const cardAlertJs = id => `(() => { const a = document.getElementById('${id}'); return a.hidden ? '' : a.textContent; })()`;

/** 別のページを挟んでから分岐カードを開く (同じ文書のまま '#' だけ変わるのを避ける = QR を読んで新しく開いたのと同じ)。 */
async function openCard(cdp, card) {
  await cdp.send('Page.navigate', { url: 'about:blank' });
  await sleep(200);
  await cdp.send('Page.navigate', { url: cardUrl(card) });
  await waitFor(cdp, `${CARD_AGE_JS} !== 'checking' && !!document.getElementById('ver').textContent`, 5000);
}

/** 分岐カードの表示と警告 (Service Worker の有無に関係しない部分)。終わったら事前受付の画面に戻す。 */
async function testCardPage(cdp, backToIndex) {
  console.log('== 分岐カード: 表示');
  await cdp.evaluate(`localStorage.removeItem('${CARD_LATEST_KEY}')`);
  await openCard(cdp, sampleCard(unixNow() - 30));
  check(await cdp.evaluate(CARD_AGE_JS) === 'fresh', '読んだ直後は警告なし (fresh)');
  let seats = JSON.stringify(await cdp.evaluate(CARD_SEATS_JS));
  check(seats === CARD_SEATS_4, '席ごとに 席ラベル / 名前 (ゲスト) / 分岐 (未確定・記録なし) が出る: ' + seats);
  check(await cdp.evaluate(`document.title.includes('作成') && document.title.includes('${CARD_HOST}')`), '題名に作成時刻と Host の名前');
  check(await cdp.evaluate(`document.getElementById('eventLine').textContent === 'テストイベント' && document.getElementById('sessionLine').textContent.includes('開始のコマ')`), 'イベント名とコマの開始時刻');
  check((await cdp.evaluate(cardAlertJs('alertPending'))).includes('2 席'), '未確定の席の数を知らせる');
  check(await cdp.evaluate(cardAlertJs('alertAge')) === '' && await cdp.evaluate(cardAlertJs('alertNewer')) === '' && await cdp.evaluate(cardAlertJs('alertSkew')) === '', '古さ / 新しいカード / 時計の警告は出ていない');
  check(await cdp.evaluate(`document.getElementById('ver').textContent.startsWith('v')`), '版が出ている');
  // 見た目の約束 (v1.1.1): 見出しなし・版は一番下 / 名前は大きく、その下に席の番号を小さく (名前を呼びながら渡す) / 名前の無い席は席の番号が大きい
  check(await cdp.evaluate(`!document.querySelector('h1') && !document.querySelector('header')`), '見出し (分岐カード) は出さない');
  check(await cdp.evaluate(`document.getElementById('ver').getBoundingClientRect().top >= document.querySelector('main > .note').getBoundingClientRect().bottom`), '版はページの一番下');
  const look = await cdp.evaluate(`(() => {
    const seats = document.querySelectorAll('#seats .seat');
    const cs = (el) => { const s = getComputedStyle(el); return { size: s.fontSize, weight: s.fontWeight, color: s.color, top: el.getBoundingClientRect().top, bottom: el.getBoundingClientRect().bottom }; };
    return {
      name1: cs(seats[0].querySelector('.seatName')), label1: cs(seats[0].querySelector('.seatLabel')),
      label2: cs(seats[1].querySelector('.seatLabel')), guest2: cs(seats[1].querySelector('.seatName')),
      sub: cs(document.getElementById('nowTime').parentElement),
      gap: seats[1].getBoundingClientRect().top - seats[0].getBoundingClientRect().bottom,
    };
  })()`);
  check(look.name1.size === '24px' && look.name1.weight === '800', '名前は 24 px の太字 (以前の「席」と同じ大きさ): ' + look.name1.size + ' / ' + look.name1.weight);
  check(look.label1.size === look.sub.size && look.label1.color === look.sub.color && look.label1.top >= look.name1.bottom - 1,
    '席の番号は名前の下に、「この端末の時刻」と同じ大きさ・色: ' + look.label1.size + ' / ' + look.sub.size);
  check(look.label2.size === '24px' && look.label2.weight === '800', '名前の無い席 (ゲスト) は 1 行目の席の番号が大きい: ' + look.label2.size);
  check(look.guest2.size === look.sub.size && look.guest2.color === look.sub.color && look.guest2.top >= look.label2.bottom - 1, '「ゲスト」は 2 行目に小さく: ' + look.guest2.size);
  check(look.gap <= 6.5, '席と席の間は 6 px 以下: ' + look.gap);
  check(await cdp.evaluate(`document.documentElement.scrollWidth <= window.innerWidth`), '横にはみ出していない');
  check(await cdp.evaluate(`getComputedStyle(document.querySelector('.choice')).fontSize`).then(s => parseFloat(s) >= 28), '分岐の文字は 28 px 以上');
  await cdp.screenshot(path.join(TMP, 'shot_card_1_fresh.png'));

  // 1 行目は省略しない: 席の ID が端末の ID そのままの会場 (v1.1.2、「席 CLIENT_…」で ID が読めなかった)。長くても全部出して、折り返す
  const LONG_ID = 'CLIENT_Q3D12_VENUE-A_0123456789';
  await openCard(cdp, sampleCard(unixNow() - 25, c => { c.seats[1].label = LONG_ID; c.seats[0].name = 'とても長い名前の体験者さんのお名前です山田太郎'; }));
  check(await cdp.evaluate(`document.querySelectorAll('#seats .seat')[1].querySelector('.seatLabel').textContent`) === '席 ' + LONG_ID, '長い席の ID を省略しない');
  check(await cdp.evaluate(`document.querySelectorAll('#seats .seat')[0].querySelector('.seatName').textContent`) === 'とても長い名前の体験者さんのお名前です山田太郎', '長い名前を省略しない');
  check(await cdp.evaluate(`(() => { const s = document.querySelectorAll('#seats .seat'); const fits = el => el.getBoundingClientRect().right <= s[0].getBoundingClientRect().right + 0.5 && getComputedStyle(el).textOverflow !== 'ellipsis'; return fits(s[1].querySelector('.seatLabel')) && fits(s[0].querySelector('.seatName')) && document.documentElement.scrollWidth <= window.innerWidth; })()`),
    '長い 1 行目は枠の中で折り返す (横にはみ出さない・「…」にしない)');
  await cdp.screenshot(path.join(TMP, 'shot_card_1b_long_id.png'));
  await cdp.evaluate(`localStorage.removeItem('${CARD_LATEST_KEY}')`);   // この後の検査は元の内容のカードで続ける

  console.log('== 分岐カード: 開いたまま 20 分を過ぎると警告に変わる (読み込み直しなし)');
  await openCard(cdp, sampleCard(unixNow() - (20 * 60 - 6)));
  await cdp.evaluate(`window.__mark = 'same-document'`);
  check(await cdp.evaluate(CARD_AGE_JS) === 'fresh', '作成から 19 分 54 秒 = まだ警告なし');
  check(await waitFor(cdp, `${CARD_AGE_JS} === 'stale'`, 15000), '開いたまま 20 分を過ぎると stale になる');
  check(await cdp.evaluate(`window.__mark`) === 'same-document', '読み込み直さずに変わった (開いている間ずっと判定している)');
  const staleText = await cdp.evaluate(cardAlertJs('alertAge'));
  check(staleText.includes('古い可能性') && staleText.includes('この端末の時刻') && staleText.includes('読み直して'), '警告に作成時刻と端末の時刻、読み直しの案内: ' + staleText.slice(0, 60));
  check(JSON.stringify(await cdp.evaluate(CARD_SEATS_JS)) === CARD_SEATS_4, '警告を出しても内容は隠さない');
  check(await cdp.evaluate(`getComputedStyle(document.querySelector('.seat'), '::after').content.includes('古い')`), '各席にも「古い可能性」の印');
  await cdp.screenshot(path.join(TMP, 'shot_card_2_stale.png'));

  console.log('== 分岐カード: 時計のずれ (作成時刻が先)');
  await openCard(cdp, sampleCard(unixNow() + 25 * 60));
  check(await cdp.evaluate(CARD_AGE_JS) === 'future', '作成時刻が 25 分先 = 警告 (future)');
  check((await cdp.evaluate(cardAlertJs('alertAge'))).includes('時刻が合いません'), '「時刻が合いません」');
  check(await cdp.evaluate(`localStorage.getItem('${CARD_LATEST_KEY}')`).then(v => !v || JSON.parse(v).g < unixNow() + 60), '時計が大きく進んだカードは「新しいカード」の記録にしない');
  await openCard(cdp, sampleCard(unixNow() + 5 * 60));
  check(await cdp.evaluate(CARD_AGE_JS) === 'skew' && (await cdp.evaluate(cardAlertJs('alertSkew'))).includes('時計が少しずれています'), '作成時刻が 5 分先 = 黄色の注記 (skew)');
  check(await cdp.evaluate(cardAlertJs('alertAge')) === '', '5 分のずれでは赤い警告にしない');
  await cdp.evaluate(`localStorage.removeItem('${CARD_LATEST_KEY}')`);

  console.log("== 分岐カード: '#' が変わると描き直す (同じタブに別の QR が来た)");
  const cardA = sampleCard(unixNow() - 90);                                             // 未確定あり
  const cardB = sampleCard(unixNow() - 20, c => { c.seats[2].confirmed = true; });      // 席 3 が確定に変わった
  await openCard(cdp, cardA);
  await cdp.evaluate(`window.__mark = 'same-document'`);
  await cdp.evaluate(`location.hash = ${JSON.stringify(cardFragment(cardB))}`);
  check(await waitFor(cdp, `document.querySelectorAll('#seats .seat.pending').length === 0`, 4000), "location.hash を変えると新しい内容になる (席 3 が確定)");
  await cdp.send('Page.navigate', { url: cardUrl(cardA) });   // '#' だけ違う URL への移動 = 読み込み直しにならない
  check(await waitFor(cdp, `document.querySelectorAll('#seats .seat.pending').length === 1`, 4000), "'#' だけ違う URL を開いても描き直す");
  check(await cdp.evaluate(`window.__mark`) === 'same-document', '読み込み直しは起きていない (hashchange で描いた)');

  console.log('== 分岐カード: このタブより新しいカードがある');
  // この時点の記録は cardB (新しい・内容が違う)。表示中は cardA (古い)
  const newerText = await cdp.evaluate(cardAlertJs('alertNewer'));
  check(newerText.includes('新しいカードがあります') && await cdp.evaluate(CARD_AGE_JS) === 'stale', '古いほうのタブに「このタブより新しいカードがあります」: ' + newerText.slice(0, 40));
  await cdp.screenshot(path.join(TMP, 'shot_card_3_newer.png'));
  await openCard(cdp, cardB);
  check(await cdp.evaluate(cardAlertJs('alertNewer')) === '' && await cdp.evaluate(CARD_AGE_JS) === 'fresh', '新しいほうには出ない');
  await openCard(cdp, sampleCard(cardB.generatedAt - 60, c => { c.seats[2].confirmed = true; }));
  check(await cdp.evaluate(cardAlertJs('alertNewer')) === '', '内容が同じで作成時刻だけ古い (同じ QR の 1 分前) なら出ない');
  await openCard(cdp, cardB);
  await cdp.evaluate(`localStorage.setItem('${CARD_LATEST_KEY}', JSON.stringify({ g: ${cardB.generatedAt + 5}, d: 'ffffffff' }))`);   // 別のタブが新しいカードを読んだ
  check(await waitFor(cdp, `${cardAlertJs('alertNewer')} !== ''`, 4000), '開いている間に別のタブが新しいカードを読むと、読み込み直しなしで警告が出る');
  await cdp.evaluate(`localStorage.removeItem('${CARD_LATEST_KEY}')`);

  console.log('== 分岐カード: 読めないデータ');
  const good = CardCodec.encode(sampleCard(unixNow()));
  const problemJs = `(() => { const p = document.getElementById('problem'); return p.hidden ? '' : document.getElementById('problemText').textContent; })()`;
  const openRaw = async frag => {
    await cdp.send('Page.navigate', { url: 'about:blank' });
    await sleep(200);
    await cdp.send('Page.navigate', { url: URL_BASE + 'card.html' + frag });
    await waitFor(cdp, `${CARD_AGE_JS} !== 'checking'`, 5000);
  };
  await openRaw('');
  check((await cdp.evaluate(problemJs)).includes('QR を読んで開くページ') && await cdp.evaluate(CARD_AGE_JS) === 'problem', "'#' なしで開くと使い方を出す");
  check(await cdp.evaluate(`document.querySelectorAll('#seats .seat').length === 0 && document.getElementById('info').hidden`), '席は出さない');
  await openRaw('#c=' + good.slice(0, good.length - 12));
  check((await cdp.evaluate(problemJs)).includes('読み取りが欠けています'), '途中で切れた URL は「読み取りが欠けています」');
  await openRaw('#c=' + good.slice(0, 30) + (good.charAt(30) === 'A' ? 'B' : 'A') + good.slice(31));
  check((await cdp.evaluate(problemJs)).includes('読み取りが欠けています') && await cdp.evaluate(`document.querySelectorAll('#seats .seat').length`) === 0, '1 文字違いは席を出さない');
  await openRaw('#c=' + rebuildCardText(good, b => { b[0] = 2; }));
  check((await cdp.evaluate(problemJs)).includes('新しい形式') && await cdp.evaluate(`!document.getElementById('reloadBtn').hidden`), '版の違うデータは「新しい形式」と読み込み直しのボタン');
  await cdp.screenshot(path.join(TMP, 'shot_card_4_problem.png'));

  await backToIndex();
}

async function main() {
  if (!CHROME) throw new Error('Chrome が見つかりません (環境変数 CHROME にパスを指定)');
  // 同じポートで別の Chrome (直前に流した検査の終了しきっていないものなど) が動いていると、そちらにつながってしまい、
  // 前の回の保存データや偽カメラの映像で検査してしまう。先に確かめて止める
  let portBusy = false;
  try {
    await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(1500) });
    portBusy = true;
  } catch (e) { /* 何も動いていない = 正常 */ }
  if (portBusy) throw new Error(`ポート ${PORT} で別の Chrome が動いています。少し待ってから流し直すか、環境変数 E2E_PORT で別のポートを指定してください`);
  fs.mkdirSync(TMP, { recursive: true });
  const siteDir = path.join(TMP, 'site');
  let server = null;
  if (!EXTERNAL_URL) {
    copySite(siteDir);
    server = await startServer(siteDir, HTTP_PORT);
  }
  const y4m = path.join(TMP, 'member_qr.y4m');
  writeY4m(y4m);
  // プロフィールのパスは短く (Windows: 長いと Service Worker のキャッシュのファイル名が 260 文字を超え、
  // cache.addAll が "Entry already exists" で失敗して Service Worker が登録されない)
  const profile = path.join(TMP, 'p' + (Date.now() % 100000));
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-video-capture=${y4m}`,
    '--autoplay-policy=no-user-gesture-required', '--mute-audio',   // 読取音を PC のスピーカーから鳴らさない
    '--window-size=520,1100', 'about:blank',
  ], { stdio: 'ignore' });

  let cdp;
  try {
    cdp = await connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 412, height: 915, deviceScaleFactor: 2, mobile: true });

    const open = async () => { await markOldDocument(cdp); await cdp.send('Page.navigate', { url: URL_BASE + 'index.html' }); await waitIndexReady(cdp); };
    await open();

    console.log('== 最初の画面');
    check(await cdp.evaluate(`document.getElementById('ver').textContent.startsWith('v')`), '版が出ている');
    check((await cdp.evaluate(MEMBERS_JS)).length === 0, '最初は誰もいない');
    check(await cdp.evaluate(`document.getElementById('showBtn').disabled`), '空のグループでは「Host に渡す」を押せない');
    check(await cdp.evaluate(`document.documentElement.scrollWidth <= window.innerWidth`), '横にはみ出していない');
    await cdp.screenshot(path.join(TMP, 'shot_1_first.png'));

    console.log('== カメラ読取 (偽カメラの映像を 2 周ぶん)');
    await cdp.evaluate(`document.getElementById('camBtn').click()`);
    const seen = new Set();
    const until = Date.now() + SCENES.length * 1600 * 2 + 2000;
    while (Date.now() < until) {
      seen.add(await cdp.evaluate(`document.getElementById('scanMsg').textContent`));
      await sleep(150);
    }
    const msgs = Array.from(seen);
    const has = s => msgs.some(m => m.includes(s));
    check(await cdp.evaluate(`document.getElementById('videoWrap').className === 'on'`), 'カメラが動いている');
    check(has('読取 OK: yamada'), '読取 OK (JSON)');
    check(has('読取 OK: 山田 太郎'), '読取 OK (Base32、日本語名)');
    check(has('読取 OK: 佐藤'), '読取 OK (JSON の日本語名、issued_at 無し)');
    check(has('発行日が本日ではありません') && has('kinou'), '一昨日発行の QR は「発行日が本日ではありません」');
    check(has('会員 QR ではありません'), '会員 QR でないものは断る');
    check(has('読取済みです'), '2 周目は「読取済み」');
    let members = await cdp.evaluate(MEMBERS_JS);
    check(JSON.stringify(members) === JSON.stringify(['yamada|RCDR-26-A7K2N5', '山田 太郎|RCDR-26-B3M8Q1', '佐藤|RCDR-26-D2H6W3']), '一覧は読めた 3 人だけ (順番どおり): ' + JSON.stringify(members));
    if (!has('読取 OK')) console.log('     見えた文: ' + JSON.stringify(msgs));
    await cdp.screenshot(path.join(TMP, 'shot_2_scanned.png'));

    console.log('== リロード / 開き直しても残る');
    await reloadIndex(cdp, true);
    members = await cdp.evaluate(MEMBERS_JS);
    check(members.length === 3, 'リロード後も 3 人: ' + JSON.stringify(members));
    await cdp.send('Page.navigate', { url: 'about:blank' });
    await sleep(300);
    await open();
    check((await cdp.evaluate(MEMBERS_JS)).length === 3, 'ページを閉じて開き直しても 3 人');
    check(await cdp.evaluate(`document.getElementById('videoWrap').className === ''`), '開き直した直後はカメラ停止 (勝手に読まない)');

    console.log('== 発行日の判定を OFF にすると古い QR も受ける');
    await cdp.evaluate(`(() => { const c = document.getElementById('setToday'); c.checked = false; c.dispatchEvent(new Event('change')); })()`);
    await cdp.evaluate(`document.getElementById('camBtn').click()`);
    await sleep(SCENES.length * 1600 + 1500);
    members = await cdp.evaluate(MEMBERS_JS);
    check(members.length === 4 && members.includes('kinou|RCDR-26-C9X4T7'), '判定 OFF なら 4 人目として入る: ' + JSON.stringify(members));
    await cdp.evaluate(`(() => { const c = document.getElementById('setToday'); c.checked = true; c.dispatchEvent(new Event('change')); })()`);
    check(await cdp.evaluate(`!!document.querySelector('#members .stale')`), '判定を ON に戻すと、古い QR の会員に印が付く (消しはしない)');
    check((await cdp.evaluate(MEMBERS_JS)).length === 4, '印が付くだけで 4 人のまま');

    console.log('== まとめ QR (画面の QR を読み戻して照合)');
    await cdp.evaluate(`document.getElementById('camBtn').click()`);   // カメラを止める
    await cdp.evaluate(`document.getElementById('showBtn').click()`);
    await sleep(300);
    check(await cdp.evaluate(`!document.getElementById('qrOverlay').hidden`), 'まとめ QR の画面が開く');
    const readBack = `(() => { const c = document.getElementById('qrCanvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height); const r = jsQR(d.data, c.width, c.height); return r ? r.data : null; })()`;
    const shown = await cdp.evaluate(readBack);
    const expected = await cdp.evaluate(`(() => { const s = JSON.parse(localStorage.getItem(PreReceptionStore.KEY)); const g = s.groups.find(x => x.id === s.currentGroupId); return PreReceptionCodec.encodeGroup(g.members, s.settings.maxPerPart); })()`);
    check(expected.length === 1 && shown === expected[0], '4 人は 1 枚で、画面の QR の中身が符号化した文字列と同じ');
    const decoded = Codec.decodeBatch(shown || '');
    check(decoded.ok && decoded.batch.members.length === 4 && decoded.batch.members[1].username === '山田 太郎' && decoded.batch.members[0].issued_at === nowSec && decoded.batch.members[2].issued_at === 0,
      '読み戻したまとめ QR を復号すると 4 人 (名前 / issued_at がそのまま)');
    check(await cdp.evaluate(`document.getElementById('qrTitle').textContent.includes('4 名')`), '人数の表示');
    await cdp.screenshot(path.join(TMP, 'shot_3_batch_qr.png'));
    await cdp.evaluate(`document.getElementById('qrClose').click()`);
    check(await cdp.evaluate(`!document.getElementById('dialog').hidden && document.getElementById('dialogText').textContent.includes('このグループを削除して閉じますか') && document.getElementById('dialogText').textContent.includes('4 名')`),
      '「閉じる」で「このグループを削除して閉じますか？」が出る');
    check(await cdp.evaluate(`document.getElementById('dialogOk').textContent === '削除して閉じる' && document.getElementById('dialogCancel').textContent === '残して閉じる'`), 'ボタンは「削除して閉じる」「残して閉じる」');
    check(await cdp.evaluate(`!document.getElementById('qrOverlay').hidden`), '選ぶまではまとめ QR を出したまま');
    await cdp.evaluate(`document.getElementById('dialogCancel').click()`);
    check(await cdp.evaluate(`document.getElementById('qrOverlay').hidden && document.getElementById('dialog').hidden`), '「残して閉じる」で閉じる');
    check((await cdp.evaluate(MEMBERS_JS)).length === 4, '「残して閉じる」なら一覧は消えない');
    check(await cdp.evaluate(`document.getElementById('groups').textContent.includes('表示済み')`), 'グループに「表示済み」の印');

    console.log('== 1 枚あたり 2 人にすると 2 枚に分かれて自動で切り替わる');
    await cdp.evaluate(`(() => { const s = document.getElementById('setMax'); s.value = '2'; s.dispatchEvent(new Event('change')); })()`);
    await cdp.evaluate(`document.getElementById('showBtn').click()`);
    await sleep(300);
    const first = await cdp.evaluate(readBack);
    check(await cdp.evaluate(`document.getElementById('qrPart').textContent.startsWith('1 / 2 枚目')`), '1 / 2 枚目');
    await sleep(1700);
    const second = await cdp.evaluate(readBack);
    check(await cdp.evaluate(`document.getElementById('qrPart').textContent.startsWith('2 / 2 枚目')`), '1.5 秒後に 2 / 2 枚目');
    const d1 = Codec.decodeBatch(first || ''), d2 = Codec.decodeBatch(second || '');
    check(d1.ok && d2.ok && d1.batch.members.length === 2 && d2.batch.members.length === 2 && d1.batch.groupId === d2.batch.groupId && d1.batch.partIndex === 0 && d2.batch.partIndex === 1,
      '2 枚とも読み戻せて、2 人ずつ・同じグループ ID');
    await cdp.screenshot(path.join(TMP, 'shot_4_batch_part2.png'));
    await cdp.evaluate(`document.getElementById('qrClose').click()`);
    await cdp.evaluate(`document.getElementById('dialogCancel').click()`);
    await cdp.evaluate(`(() => { const s = document.getElementById('setMax'); s.value = '4'; s.dispatchEvent(new Event('change')); })()`);

    console.log('== 新しいグループ');
    await cdp.evaluate(`document.querySelector('#groups button.add').click()`);
    check((await cdp.evaluate(MEMBERS_JS)).length === 0, '新しいグループは空');
    check(await cdp.evaluate(`document.querySelectorAll('#groups button:not(.add)').length === 2`), 'グループが 2 つ');
    await cdp.evaluate(`document.querySelector('#groups button:not(.add)').click()`);
    check((await cdp.evaluate(MEMBERS_JS)).length === 4, '元のグループに戻ると 4 人');

    console.log('== 消えるのは消去ボタン (確認つき) だけ');
    await cdp.evaluate(`document.querySelector('#members li button').click()`);
    check(await cdp.evaluate(`!document.getElementById('dialog').hidden && document.getElementById('dialogText').textContent.includes('yamada')`), '削除は確認が出る');
    await cdp.evaluate(`document.getElementById('dialogCancel').click()`);
    check((await cdp.evaluate(MEMBERS_JS)).length === 4, 'キャンセルなら消えない');
    await cdp.evaluate(`document.querySelector('#members li button').click()`);
    await cdp.evaluate(`document.getElementById('dialogOk').click()`);
    members = await cdp.evaluate(MEMBERS_JS);
    check(members.length === 3 && !members.includes('yamada|RCDR-26-A7K2N5'), '「削除する」で 1 人だけ消える: ' + JSON.stringify(members));
    await reloadIndex(cdp, true);
    check((await cdp.evaluate(MEMBERS_JS)).length === 3, '削除した結果もリロード後に同じ');
    await cdp.screenshot(path.join(TMP, 'shot_5_after_delete.png'));
    await cdp.evaluate(`document.getElementById('settings').open = true`);
    await cdp.evaluate(`document.getElementById('clearAllBtn').click()`);
    check(await cdp.evaluate(`document.getElementById('dialogText').textContent.includes('すべてのグループ')`), 'すべて消去も確認が出る');
    await cdp.evaluate(`document.getElementById('dialogOk').click()`);
    check((await cdp.evaluate(MEMBERS_JS)).length === 0 && await cdp.evaluate(`document.querySelectorAll('#groups button:not(.add)').length === 1`), 'すべて消去で空のグループ 1 つに');

    console.log('== まとめ QR を閉じるときに「削除して閉じる」');
    // 2 つのグループに会員を入れておく (保存の API で直接。読取は上で確かめた)
    await cdp.evaluate(`(() => {
      const s = PreReceptionStore.createStore(localStorage);
      const sig = '8f1b9c4e2a7d3f6b5c8e1a9d2f4b6c8e';
      s.addMember({ user_code: 'RCDR-26-K0001', username: 'keep1', issued_at: 0, sig });
      s.newGroup();
      s.addMember({ user_code: 'RCDR-26-H0001', username: 'handed1', issued_at: 0, sig });
      s.addMember({ user_code: 'RCDR-26-H0002', username: 'handed2', issued_at: 0, sig });
    })()`);
    await reloadIndex(cdp, true);
    check(JSON.stringify(await cdp.evaluate(MEMBERS_JS)) === JSON.stringify(['handed1|RCDR-26-H0001', 'handed2|RCDR-26-H0002']), '渡すグループ (2 人) を選んでいる');
    await cdp.evaluate(`document.getElementById('showBtn').click()`);
    await sleep(300);
    await cdp.evaluate(`document.getElementById('qrClose').click()`);
    check(await cdp.evaluate(`document.getElementById('dialogText').textContent.includes('グループ 2 (2 名)')`), '確認にグループの名前と人数が出る');
    await cdp.screenshot(path.join(TMP, 'shot_6_close_dialog.png'));
    await cdp.evaluate(`document.getElementById('dialogOk').click()`);
    check(await cdp.evaluate(`document.getElementById('qrOverlay').hidden && document.getElementById('dialog').hidden`), '「削除して閉じる」で閉じる');
    check(await cdp.evaluate(`document.querySelectorAll('#groups button:not(.add)').length === 1`), '渡したグループだけ消える (グループが 1 つに)');
    check(JSON.stringify(await cdp.evaluate(MEMBERS_JS)) === JSON.stringify(['keep1|RCDR-26-K0001']), '残りのグループの会員はそのまま');
    check(await cdp.evaluate(`document.getElementById('scanMsg').textContent.includes('グループ 2 を削除しました')`), '削除したことを知らせる');
    await reloadIndex(cdp, true);
    check(JSON.stringify(await cdp.evaluate(MEMBERS_JS)) === JSON.stringify(['keep1|RCDR-26-K0001']), 'リロード後も同じ');
    await cdp.screenshot(path.join(TMP, 'shot_7_after_close_delete.png'));

    await testCardPage(cdp, open);
    check(JSON.stringify(await cdp.evaluate(MEMBERS_JS)) === JSON.stringify(['keep1|RCDR-26-K0001']), '分岐カードを開いた後も、事前受付の一覧はそのまま');

    console.log('== Service Worker / 回線なし');
    const sw = await cdp.evaluate(`navigator.serviceWorker.getRegistration().then(r => !!(r && (r.active || r.installing || r.waiting)))`);
    check(sw, 'Service Worker が登録されている');
    const cached = await cdp.evaluate(`caches.keys().then(async ks => { const k = ks.find(x => x.startsWith('prereception-')); if (!k) return -1; return (await (await caches.open(k)).keys()).length; })`);
    check(cached >= 17, 'アプリ一式 (事前受付 + 分岐カード) がキャッシュに入っている (' + cached + ' 件)');
    check(cdp.consoleErrors.length === 0, 'ここまで画面のエラーなし' + (cdp.consoleErrors.length ? ': ' + cdp.consoleErrors.join(' / ') : ''));
    await cdp.send('Network.enable');
    if (server) server.down = true;
    await cdp.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await reloadIndex(cdp, false);
    check(await cdp.evaluate(`!!document.getElementById('camBtn') && document.getElementById('ver').textContent.startsWith('v')`), '回線なしでも開ける');
    check(JSON.stringify(await cdp.evaluate(MEMBERS_JS)) === JSON.stringify(['keep1|RCDR-26-K0001']), '回線なしでも一覧が出る');
    await openCard(cdp, sampleCard(unixNow() - 10));
    check(JSON.stringify(await cdp.evaluate(CARD_SEATS_JS)) === CARD_SEATS_4 && await cdp.evaluate(CARD_AGE_JS) === 'fresh', '回線なしでも分岐カードが開ける (データは QR の URL に入っている)');
    await open();
    check(await cdp.evaluate(`!!document.getElementById('camBtn')`), '回線なしのまま事前受付に戻れる');
    if (server) {
      await cdp.evaluate(`document.getElementById('settings').open = true`);
      await cdp.evaluate(`document.getElementById('updateBtn').click()`);
      const said = await waitFor(cdp, `document.getElementById('updateInfo').textContent.includes('確認できませんでした')`, 15000);
      check(said, '回線なしで「最新版に更新」を押すと「確認できませんでした」: ' + await cdp.evaluate(`document.getElementById('updateInfo').textContent`));
      check(await cdp.evaluate(`!!document.getElementById('camBtn')`) && JSON.stringify(await cdp.evaluate(MEMBERS_JS)) === JSON.stringify(['keep1|RCDR-26-K0001']), '確認に失敗しても今の版のまま使える');
      server.down = false;
    }
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    cdp.consoleErrors.length = 0;   // 回線なしの間の「読み込めません」は想定どおり

    if (!EXTERNAL_URL) {
      const KEEP = JSON.stringify(['keep1|RCDR-26-K0001']);
      const cachesJs = `caches.keys().then(ks => ks.filter(k => k.startsWith('prereception-')).sort().join(','))`;
      const clearGuard = `sessionStorage.removeItem('prereception.applyAt')`;   // 「直前に切り替えた」の 30 秒の歯止めを外す

      console.log('== 版を上げる: 設定の「最新版に更新」');
      await reloadIndex(cdp, false);
      const v0 = siteVersion(siteDir);
      check(await waitVersion(cdp, v0, 5000), '今の版 v' + v0 + ' で開いている');
      await cdp.evaluate(`document.getElementById('settings').open = true`);
      await cdp.evaluate(`document.getElementById('updateBtn').click()`);
      check(await waitFor(cdp, `document.getElementById('updateInfo').textContent.includes('最新の版です')`, 8000), '新しい版が無ければ「最新の版です」');
      setSiteVersion(siteDir, '9.9.1');
      await cdp.evaluate(`document.getElementById('updateBtn').click()`);
      check(await waitVersion(cdp, '9.9.1', 25000), '版を上げて「最新版に更新」→ 聞かずに v9.9.1 に切り替わる (配信は max-age=600 のまま)');
      await sleep(800);
      check(JSON.stringify(await cdp.evaluate(MEMBERS_JS)) === KEEP, '切り替えても一覧は残る');
      check(await cdp.evaluate(cachesJs) === 'prereception-9.9.1', '古い版のキャッシュは消えている: ' + await cdp.evaluate(cachesJs));

      console.log('== 版を上げる: 開いた直後 (未操作) は自動で切り替わる');
      await cdp.evaluate(clearGuard);
      setSiteVersion(siteDir, '9.9.2');
      await cdp.send('Page.navigate', { url: 'about:blank' });
      await sleep(300);
      await cdp.send('Page.navigate', { url: URL_BASE + 'index.html' });
      check(await waitVersion(cdp, '9.9.2', 25000), '開き直すだけで v9.9.2 に切り替わる');
      await sleep(800);
      check(JSON.stringify(await cdp.evaluate(MEMBERS_JS)) === KEEP, '自動で切り替わっても一覧は残る');

      console.log('== 版を上げる: 作業中は「新しい版があります」を出して待つ');
      await cdp.evaluate(clearGuard);
      await cdp.evaluate(`document.dispatchEvent(new Event('pointerdown'))`);   // 画面に触れた = 作業中
      setSiteVersion(siteDir, '9.9.3');
      await cdp.evaluate(`navigator.serviceWorker.getRegistration().then(r => r.update()).then(() => true)`);
      check(await waitFor(cdp, `!!document.querySelector('.banner.info button')`, 20000), '「新しい版があります」が出る');
      check(await cdp.evaluate(`document.getElementById('ver').textContent`) === 'v9.9.2', '作業中は勝手に切り替えない (v9.9.2 のまま)');
      await cdp.screenshot(path.join(TMP, 'shot_8_update_banner.png'));
      await cdp.evaluate(`document.querySelector('.banner.info button').click()`);
      check(await waitVersion(cdp, '9.9.3', 15000), '「更新する」で v9.9.3 に切り替わる');
      await sleep(800);
      check(JSON.stringify(await cdp.evaluate(MEMBERS_JS)) === KEEP, '切り替えても一覧は残る (3 回目)');
      check(await cdp.evaluate(cachesJs) === 'prereception-9.9.3', 'キャッシュは最新の版だけ');

      const countCacheJs = `caches.keys().then(async ks => { const k = ks.find(x => x.startsWith('prereception-')); if (!k) return -1; return (await (await caches.open(k)).keys()).length; })`;
      const noReloadFor = async ms => {
        const t1 = await cdp.evaluate(`performance.timeOrigin`);
        await sleep(ms);
        return await cdp.evaluate(`performance.timeOrigin`) === t1;
      };

      console.log('== 版を上げる: 分岐カードは開くだけで切り替わる (聞かない)');
      setSiteVersion(siteDir, '9.9.4');
      const cardV = sampleCard(unixNow() - 5);
      await cdp.send('Page.navigate', { url: 'about:blank' });
      await sleep(300);
      await cdp.send('Page.navigate', { url: cardUrl(cardV) });
      check(await waitVersion(cdp, '9.9.4', 25000), '分岐カードを開くだけで v9.9.4 に切り替わる');
      await sleep(800);
      check(JSON.stringify(await cdp.evaluate(CARD_SEATS_JS)) === CARD_SEATS_4, "切り替え (読み込み直し) の後も同じカードが出る ('#' の中身が残る)");
      check(await cdp.evaluate(cachesJs) === 'prereception-9.9.4', 'キャッシュは最新の版だけ: ' + await cdp.evaluate(cachesJs));
      check(await noReloadFor(6000), '切り替えた後、読み込み直しを繰り返さない');

      console.log('== 分岐カードを知らない古い版が入っている端末 (今の公開版 v1.0.2 に当たる) で、分岐カードの QR を読む');
      const swPath = path.join(siteDir, 'sw.js');
      const swFull = fs.readFileSync(swPath, 'utf8');
      const swOld = swFull.replace(/\s*'card\.html',\s*'card\.css',\s*'card\.js',\s*'cardcodec\.js',/, '');
      check(swOld !== swFull, '(準備) 写しの sw.js から分岐カードのファイルを外せた');
      fs.writeFileSync(swPath, swOld);
      setSiteVersion(siteDir, '9.9.5');
      await cdp.evaluate(clearGuard);
      await cdp.send('Page.navigate', { url: 'about:blank' });
      await sleep(300);
      await cdp.send('Page.navigate', { url: URL_BASE + 'index.html' });
      check(await waitVersion(cdp, '9.9.5', 25000), '(準備) 古い版 v9.9.5 (分岐カードなし) に切り替えた');
      await sleep(800);
      check(await cdp.evaluate(countCacheJs) === 13, '(準備) 古い版のキャッシュは 13 件 (分岐カードなし): ' + await cdp.evaluate(countCacheJs));
      fs.writeFileSync(swPath, swFull.split("'9.9.4'").join("'9.9.5'"));   // 分岐カード入りの sw.js に戻して…
      setSiteVersion(siteDir, '9.9.6');                                     // …新しい版として公開する
      await cdp.send('Page.navigate', { url: 'about:blank' });
      await sleep(300);
      await cdp.send('Page.navigate', { url: cardUrl(cardV) });
      check(await waitFor(cdp, `document.querySelectorAll('#seats .seat').length === 4`, 8000), '古い版の端末でも、回線があれば分岐カードが開く (キャッシュに無いので回線から)');
      check(await waitVersion(cdp, '9.9.6', 25000), '開いたまま新しい版 v9.9.6 に切り替わる');
      await sleep(800);
      check(JSON.stringify(await cdp.evaluate(CARD_SEATS_JS)) === CARD_SEATS_4, '切り替えの後も同じカードが出る');
      check(await cdp.evaluate(countCacheJs) === 17, '切り替えの後は分岐カードもキャッシュに入っている: ' + await cdp.evaluate(countCacheJs));
      check(await noReloadFor(6000), '読み込み直しを繰り返さない');
      server.down = true;
      await cdp.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
      await cdp.send('Page.reload', {});
      await sleep(1500);
      check(JSON.stringify(await cdp.evaluate(CARD_SEATS_JS)) === CARD_SEATS_4, 'その後は回線なしでも分岐カードが開ける');
      server.down = false;
      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      cdp.consoleErrors.length = 0;   // 回線なしの間の「読み込めません」は想定どおり

      console.log('== 事前受付を開いたことのない端末 (Service Worker なし) で、分岐カードの QR を読む');
      await cdp.evaluate(`navigator.serviceWorker.getRegistrations().then(rs => Promise.all(rs.map(r => r.unregister()))).then(() => caches.keys()).then(ks => Promise.all(ks.map(k => caches.delete(k)))).then(() => true)`);
      await cdp.send('Page.navigate', { url: 'about:blank' });
      await sleep(500);
      await cdp.send('Page.navigate', { url: cardUrl(cardV) });
      check(await waitFor(cdp, `document.querySelectorAll('#seats .seat').length === 4`, 8000), '初めての端末でも分岐カードが開く');
      await cdp.evaluate(`window.__mark = 'first-visit'`);
      check(await waitFor(cdp, `navigator.serviceWorker.getRegistration().then(r => !!(r && r.active))`, 15000), '分岐カードのページだけで Service Worker が入る');
      check(await waitFor(cdp, `${countCacheJs}.then(n => n === 17)`, 15000), '分岐カードのページだけでアプリ一式がキャッシュに入る');
      await sleep(1500);
      check(await cdp.evaluate(`window.__mark`) === 'first-visit', '初回の登録では読み込み直さない');
    }

    check(cdp.consoleErrors.length === 0, '画面のエラーなし' + (cdp.consoleErrors.length ? ': ' + cdp.consoleErrors.join(' / ') : ''));
  } finally {
    // ブラウザを閉じてから終わる: kill だけだと Chrome が残ることがあり (Windows)、次に流した検査がその Chrome につながってしまう
    if (cdp) {
      try { await Promise.race([cdp.send('Browser.close'), sleep(3000)]); } catch (e) { /* もう閉じている */ }
      cdp.close();
    }
    chrome.kill();
    if (server) server.close();
    for (let i = 0; i < 25; i++) {   // ポートが空くまで待つ (最大 5 秒)
      try { await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(500) }); } catch (e) { break; }
      await sleep(200);
    }
  }

  console.log(`\npass=${pass} fail=${failures.length}  (スクリーンショット: ${TMP})`);
  for (const f of failures) console.log('  FAIL ' + f);
  process.exit(failures.length === 0 ? 0 : 1);
}

main().catch(e => { console.error(e); process.exit(1); });
