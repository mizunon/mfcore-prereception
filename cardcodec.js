/*
 * 分岐カード: Host の運用画面の QR に入っているデータの符号化・復号と、古さの判定 (ブラウザ / Node 共用、DOM なし)。
 *
 * QR の中身は URL: …/card.html#c=<Base32 (RFC 4648、A-Z2-7、パディングなし)>。データは '#' の後ろに全部入っている
 * (Host とスマホは通信しない。'#' の後ろは Web サーバーへ送られない)。Base32 の中身:
 *   [0]     形式の版 (1)
 *   [1..4]  作成時刻 (u32 BE、UNIX 秒)。Host が QR を作った時刻 = 「古い」の判定の基準
 *   [5..8]  コマの開始時刻 (u32 BE、UNIX 秒。0 = 不明)
 *   str8    イベントの表示名
 *   str8    Host の名前 (題名と「新しいカード」の検査の鍵)
 *   u8 n    分岐の呼び名の数 (0..255)   + str8 × n (席の順で初出順、重複なし)
 *   u8 m    席の数 (0..255)             + 席 × m: str8 席ラベル / str8 名前 / u8 分岐の番号 (0xFF = なし) / u8 flags (bit0 確定、bit1 ゲスト)
 *   …       余り (版 1 の復号は無視する。将来の追加用)
 *   末尾 2  CRC-16/CCITT-FALSE (ここまでの全バイト、BE)
 * str8 = 長さ 1 バイト + UTF-8。
 *
 * 先頭の版と末尾の CRC は、今後の版でも位置と算法を変えない (復号の順は CRC → 版 → 中身)。未定義の flags のビットは 0 で送り、
 * 受け取る側は無視する。
 *
 * 作る側 (Host) の実装と同じ規則・同じ固定ベクタで検査している (test/card_tests.js)。片方だけ変えないこと。
 * CRC と Base32 は codec.js のものを使う (v1.0.2 から変えていない関数だけ = 古い版の codec.js がキャッシュから出ても動く)。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./codec.js'));
  else root.BranchCardCodec = factory(root.PreReceptionCodec);
}(typeof self !== 'undefined' ? self : this, function (Base) {
  'use strict';

  var FORMAT_VERSION = 1;
  var FRAGMENT_KEY = 'c';
  var HEADER_BYTES = 9;          // 版 + 作成時刻 + コマの開始時刻
  var NO_CHOICE = 0xFF;
  var FLAG_CONFIRMED = 1;
  var FLAG_GUEST = 2;
  var MAX_TEXT_LENGTH = 8192;    // これより長い '#' の後ろは読まない (QR 1 枚に入る量を大きく超えている)

  /** 作成時刻と端末の時刻がこれ以上ずれていたら警告する (20 分)。 */
  var STALE_MS = 20 * 60 * 1000;
  /** 作成時刻が端末の時刻よりこれ以上先なら、時計のずれとして注記する (90 秒)。 */
  var SKEW_MS = 90 * 1000;

  var encoder = new TextEncoder();
  // ignoreBOM: 先頭の BOM を黙って捨てない (作る側の厳格な UTF-8 と同じ結果にする)
  var strictDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

  function pushU32(out, v) {
    out.push(Math.floor(v / 0x1000000) & 0xFF, (v >>> 16) & 0xFF, (v >>> 8) & 0xFF, v & 0xFF);
  }

  function readU32(data, pos) {
    return data[pos] * 0x1000000 + (data[pos + 1] << 16) + (data[pos + 2] << 8) + data[pos + 3];
  }

  function pushStr8(out, s, what) {
    var bytes = encoder.encode(s);
    if (bytes.length > 255) throw new Error(what + ' は 255 バイトまで');
    out.push(bytes.length);
    for (var i = 0; i < bytes.length; i++) out.push(bytes[i]);
  }

  function isU32(v) {
    return typeof v === 'number' && v >= 0 && v <= 0xFFFFFFFF && Math.floor(v) === v;
  }

  /**
   * カードを Base32 の文字列にする (検査と道具用。本番で作るのは Host)。
   * card = { generatedAt, sessionStartedAt, eventLabel, hostLabel, seats: [{ label, name, choice, confirmed, guest }] }
   * choice が null / '' の席は「分岐なし」。
   */
  function encode(card) {
    if (!card || !isU32(card.generatedAt) || !isU32(card.sessionStartedAt)) throw new Error('時刻は 0〜4294967295');
    var seats = card.seats || [];
    if (seats.length > 255) throw new Error('席は 255 まで');

    var choices = [];
    var indexOf = {};
    var i;
    for (i = 0; i < seats.length; i++) {
      var c = seats[i].choice;
      if (c === null || c === undefined || c === '') continue;
      if (!Object.prototype.hasOwnProperty.call(indexOf, c)) {
        if (choices.length >= NO_CHOICE) throw new Error('分岐の呼び名は 255 種類まで');
        indexOf[c] = choices.length;
        choices.push(c);
      }
    }

    var bytes = [FORMAT_VERSION];
    pushU32(bytes, card.generatedAt);
    pushU32(bytes, card.sessionStartedAt);
    pushStr8(bytes, card.eventLabel || '', 'イベントの表示名');
    pushStr8(bytes, card.hostLabel || '', 'Host の名前');
    bytes.push(choices.length);
    for (i = 0; i < choices.length; i++) pushStr8(bytes, choices[i], '分岐の呼び名');
    bytes.push(seats.length);
    for (i = 0; i < seats.length; i++) {
      var s = seats[i];
      pushStr8(bytes, s.label || '', '席ラベル');
      pushStr8(bytes, s.name || '', '名前');
      var choice = s.choice;
      bytes.push(choice === null || choice === undefined || choice === '' ? NO_CHOICE : indexOf[choice]);
      bytes.push((s.confirmed ? FLAG_CONFIRMED : 0) | (s.guest ? FLAG_GUEST : 0));
    }
    var crc = Base.crc16(bytes, 0, bytes.length);
    bytes.push((crc >> 8) & 0xFF, crc & 0xFF);
    return Base.base32Encode(bytes);
  }

  /**
   * Base32 の文字列をカードにする。
   * 成功: { ok: true, card, digest }  digest = 作成時刻を除いた中身の指紋 (同じ内容の作り直しかどうかの比較用)
   * 失敗: { ok: false, reason }  reason = 'empty' / 'bad_text' (字母に無い文字) / 'short' / 'crc' / 'version' / 'malformed'
   */
  function decode(text) {
    if (typeof text !== 'string') return { ok: false, reason: 'empty' };
    var t = text.replace(/\s+/g, '');
    if (t.length === 0) return { ok: false, reason: 'empty' };
    if (t.length > MAX_TEXT_LENGTH) return { ok: false, reason: 'bad_text' };
    var data = Base.base32Decode(t);
    if (!data) return { ok: false, reason: 'bad_text' };
    if (data.length < HEADER_BYTES + 4 + 2) return { ok: false, reason: 'short' };   // 版 + 時刻 2 つ + 空の str8 × 2 + 数 2 つ + CRC
    var crcPos = data.length - 2;
    if (Base.crc16(data, 0, crcPos) !== ((data[crcPos] << 8) | data[crcPos + 1])) return { ok: false, reason: 'crc' };
    if (data[0] !== FORMAT_VERSION) return { ok: false, reason: 'version', version: data[0] };

    var pos = HEADER_BYTES;
    var failed = false;
    function readByte() {
      if (pos >= crcPos) { failed = true; return 0; }
      return data[pos++];
    }
    function readStr8() {
      var len = readByte();
      if (failed || pos + len > crcPos) { failed = true; return ''; }
      var s;
      try { s = strictDecoder.decode(data.subarray(pos, pos + len)); } catch (e) { failed = true; return ''; }
      pos += len;
      return s;
    }

    var card = {
      generatedAt: readU32(data, 1),
      sessionStartedAt: readU32(data, 5),
      eventLabel: readStr8(),
      hostLabel: readStr8(),
      seats: []
    };
    var choiceCount = readByte();
    var choices = [];
    var i;
    for (i = 0; i < choiceCount && !failed; i++) choices.push(readStr8());
    var seatCount = readByte();
    for (i = 0; i < seatCount && !failed; i++) {
      var label = readStr8();
      var name = readStr8();
      var index = readByte();
      var flags = readByte();
      if (failed) break;
      if (index !== NO_CHOICE && index >= choices.length) { failed = true; break; }
      card.seats.push({
        label: label,
        name: name,
        choice: index === NO_CHOICE ? null : choices[index],
        confirmed: (flags & FLAG_CONFIRMED) !== 0,
        guest: (flags & FLAG_GUEST) !== 0
      });
    }
    if (failed) return { ok: false, reason: 'malformed' };
    // pos から crcPos までの余りは無視する (将来の追加用)
    return { ok: true, card: card, digest: contentDigest(data) };
  }

  /**
   * 作成時刻を除いた中身の指紋 (16 進 8 桁)。Host は同じ内容でも 60 秒ごとに作り直して作成時刻だけ新しくするので、
   * 「内容が変わったか」は作成時刻を除いて比べる。
   */
  function contentDigest(data) {
    var crcPos = data.length - 2;
    var copy = [];
    for (var i = 0; i < crcPos; i++) copy.push(i >= 1 && i <= 4 ? 0 : data[i]);
    var a = Base.crc16(copy, 0, copy.length);
    copy.reverse();
    var b = Base.crc16(copy, 0, copy.length);
    return ('0000' + a.toString(16)).slice(-4) + ('0000' + b.toString(16)).slice(-4);
  }

  /** URL の '#' の部分 (location.hash) から、カードの文字列を取り出す。無ければ null。 */
  function parseFragment(hash) {
    if (typeof hash !== 'string') return null;
    var h = hash.charAt(0) === '#' ? hash.slice(1) : hash;
    var parts = h.split('&');
    for (var i = 0; i < parts.length; i++) {
      var eq = parts[i].indexOf('=');
      if (eq > 0 && parts[i].slice(0, eq) === FRAGMENT_KEY) return parts[i].slice(eq + 1);
    }
    return null;
  }

  /** カードの文字列を URL の '#' の部分にする。 */
  function toFragment(text) { return '#' + FRAGMENT_KEY + '=' + text; }

  /**
   * 作成時刻 (UNIX 秒) と今 (ミリ秒) を比べる。
   *   'fresh'  … ずれは 20 分未満
   *   'skew'   … 作成時刻が 90 秒以上先 (20 分未満)。時計のずれでしか起きない
   *   'stale'  … 作成から 20 分以上たっている
   *   'future' … 作成時刻が 20 分以上先
   */
  function classifyAge(generatedAtSec, nowMs) {
    var age = nowMs - generatedAtSec * 1000;
    if (age >= STALE_MS) return 'stale';
    if (age <= -STALE_MS) return 'future';
    if (age <= -SKEW_MS) return 'skew';
    return 'fresh';
  }

  return {
    FORMAT_VERSION: FORMAT_VERSION,
    STALE_MS: STALE_MS,
    SKEW_MS: SKEW_MS,
    encode: encode,
    decode: decode,
    contentDigest: contentDigest,
    parseFragment: parseFragment,
    toFragment: toFragment,
    classifyAge: classifyAge
  };
}));
