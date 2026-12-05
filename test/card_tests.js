/*
 * cardcodec.js (分岐カード) の検査 (ブラウザの test.html と Node の run_node.js の両方から呼ぶ)。
 * 固定ベクタは作る側 (Host) のテストと同じ値。片方だけ変えないこと。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BranchCardTests = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var GENERATED_AT = 1796535665;   // 2026-12-06 14:41:05 JST
  var SESSION_AT = 1796534400;     // 2026-12-06 14:20:00 JST

  // 0 席 (最小)
  var SAMPLE_0 = { generatedAt: GENERATED_AT, sessionStartedAt: 0, eventLabel: '', hostLabel: 'host-01', seats: [] };
  // 4 席: 日本語 / 絵文字 / ゲスト / 未確定 / 分岐なし
  var SAMPLE_4 = {
    generatedAt: GENERATED_AT, sessionStartedAt: SESSION_AT, eventLabel: 'テストイベント', hostLabel: 'host-01',
    seats: [
      { label: '1', name: '山田 太郎', choice: '3:空魚', confirmed: true, guest: false },
      { label: '2', name: 'Élodie \u{1F3AE}', choice: '0:うごめく遷移口', confirmed: true, guest: false },
      { label: '3', name: '', choice: '3:空魚', confirmed: false, guest: true },
      { label: 'A-4', name: 'sato', choice: null, confirmed: false, guest: false }
    ]
  };
  // 8 席
  var NAMES_8 = ['yamada', '佐藤 花子', 'suzuki_k', '高橋', 'Tanaka Ken', '伊藤 美咲', 'watanabe', '中村 翔'];
  var CHOICES_8 = ['0:うごめく遷移口', '1:赤いキューブ', '2:青の回廊', '3:空魚'];
  var PICK_8 = [3, 0, 3, 1, 2, 0, 3, 1];
  var SAMPLE_8 = {
    generatedAt: GENERATED_AT, sessionStartedAt: SESSION_AT, eventLabel: 'テストイベント', hostLabel: 'host-01',
    seats: NAMES_8.map(function (n, i) { return { label: String(i + 1), name: n, choice: CHOICES_8[PICK_8[i]], confirmed: true, guest: false }; })
  };

  var VECTOR_0 = 'AFVRJ5LRAAAAAAAAA5UG643UFUYDCAAAJPRA';
  var VECTOR_4 = 'AFVRJ5LRNMKPBAAV4OBYNY4CXHRYHCHDQKSOHA4Z4OB3HY4DRADWQ33TOQWTAMICBAZTVZ5JXLU23GQXGA5OHAMG4OAZJY4CQHRYDD7JQG36PJ534WH2GBABGEG6LMNR46KLAIHFUSVOTA4OAAAQCMQMYOEWY33ENFSSB4E7R2XACAIBGMAAAAQDIEWTIBDTMF2G77YAZNAA';
  var VECTOR_8 = 'AFVRJ5LRNMKPBAAV4OBYNY4CXHRYHCHDQKSOHA4Z4OB3HY4DRADWQ33TOQWTAMIEBAZTVZ5JXLU23GQXGA5OHAMG4OAZJY4CQHRYDD7JQG36PJ534WH2GFBRHLULLJHDQGCOHAVN4OB2LY4DXTRYHFQOGI5OTHMS4OA25ZM3T3S3XCQIAEYQM6LBNVQWIYIAAEATEDPEXWIORF5EEDUIVMPFVWIACAIBGMEHG5L2OVVWSX3LAAAQCNAG5GVZRZVJRMBACAJVBJKGC3TBNNQSAS3FNYBQCAJWBXSLZCXIS6SCBZ56R3SZFMQBAEATOCDXMF2GC3TBMJSQAAIBHAFOJOFN42OZCIHHX6KAEALIQ4';

  /**
   * @param Card cardcodec.js (BranchCardCodec)
   * @param Base codec.js (PreReceptionCodec。壊れたデータを作るのに CRC / Base32 を使う)
   * @returns {{pass:number, failures:string[]}}
   */
  function run(Card, Base) {
    var pass = 0;
    var failures = [];
    function check(cond, what) { if (cond) pass++; else failures.push(what); }
    function eq(expected, actual, what) {
      if (expected === actual) pass++;
      else failures.push(what + ': expected <' + expected + '> actual <' + actual + '>');
    }
    function throws(fn) { try { fn(); return false; } catch (e) { return true; } }
    function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

    /** Base32 の中身 (CRC を除く) を書き換えて、CRC を付け直した文字列を返す。 */
    function rebuild(vector, edit) {
      var data = Array.prototype.slice.call(Base.base32Decode(vector));
      var body = data.slice(0, data.length - 2);
      body = edit(body) || body;
      var crc = Base.crc16(body, 0, body.length);
      body.push((crc >> 8) & 0xFF, crc & 0xFF);
      return Base.base32Encode(body);
    }

    // ── 固定ベクタ (Host のテストと同じ値) ──
    eq(VECTOR_0, Card.encode(SAMPLE_0), '固定ベクタ: 0 席');
    eq(VECTOR_4, Card.encode(SAMPLE_4), '固定ベクタ: 4 席');
    eq(VECTOR_8, Card.encode(SAMPLE_8), '固定ベクタ: 8 席');
    check(/^[A-Z2-7]+$/.test(VECTOR_8), 'Base32 の字母だけ (QR の英数字モードに入る)');

    // ── 復号 (往復) ──
    [[SAMPLE_0, VECTOR_0, '0 席'], [SAMPLE_4, VECTOR_4, '4 席'], [SAMPLE_8, VECTOR_8, '8 席']].forEach(function (c) {
      var d = Card.decode(c[1]);
      check(d.ok, c[2] + ' を復号できる');
      if (d.ok) check(same(c[0], d.card), c[2] + ' の復号結果が元と同じ');
    });
    var d4 = Card.decode(VECTOR_4);
    if (d4.ok) {
      eq('3:空魚', d4.card.seats[0].choice, '1 席目の分岐');
      eq(true, d4.card.seats[0].confirmed, '1 席目は確定');
      eq(true, d4.card.seats[2].guest, '3 席目はゲスト');
      eq(false, d4.card.seats[2].confirmed, '3 席目は未確定');
      eq(null, d4.card.seats[3].choice, '4 席目は分岐なし');
    }
    check(Card.decode(VECTOR_4.toLowerCase()).ok, '小文字でも復号できる');
    check(Card.decode(' ' + VECTOR_4.slice(0, 40) + '\n' + VECTOR_4.slice(40) + ' ').ok, '空白・改行が混ざっても復号できる');

    // ── 指紋 (作成時刻を除いた中身) ──
    var later = JSON.parse(JSON.stringify(SAMPLE_4));
    later.generatedAt = GENERATED_AT + 60;
    var dLater = Card.decode(Card.encode(later));
    check(dLater.ok && d4.ok && dLater.digest === d4.digest, '作成時刻だけ違うカードは同じ指紋');
    var changed = JSON.parse(JSON.stringify(SAMPLE_4));
    changed.seats[2].confirmed = true;
    var dChanged = Card.decode(Card.encode(changed));
    check(dChanged.ok && d4.ok && dChanged.digest !== d4.digest, '未確定 → 確定で指紋が変わる');
    check(/^[0-9a-f]{8}$/.test(d4.ok ? d4.digest : ''), '指紋は 16 進 8 桁');

    // ── 壊れたデータ ──
    eq('empty', Card.decode('').reason, '空');
    eq('empty', Card.decode(null).reason, 'null');
    eq('empty', Card.decode('   ').reason, '空白だけ');
    eq('bad_text', Card.decode(VECTOR_4.slice(0, 10) + '1' + VECTOR_4.slice(11)).reason, '字母に無い文字');
    eq('short', Card.decode('AFVRJ5LR').reason, '短すぎる');
    eq('crc', Card.decode(VECTOR_4.slice(0, 20) + (VECTOR_4.charAt(20) === 'A' ? 'B' : 'A') + VECTOR_4.slice(21)).reason, '1 文字違い');
    eq('crc', Card.decode(VECTOR_4.slice(0, VECTOR_4.length - 16)).reason, '途中で切れている');
    var v2 = Card.decode(rebuild(VECTOR_4, function (b) { b[0] = 2; }));
    eq('version', v2.reason, '版 2 (CRC は正しい)');
    eq(2, v2.version, '版の番号を返す');
    // 4 席の 1 席目の名前 (山田 太郎) の先頭バイトを不正な UTF-8 にする
    eq('malformed', Card.decode(rebuild(VECTOR_4, function (b) {
      var enc = new TextEncoder().encode('山田 太郎');
      for (var i = 0; i + enc.length <= b.length; i++) {
        var hit = true;
        for (var k = 0; k < enc.length; k++) if (b[i + k] !== enc[k]) { hit = false; break; }
        if (hit) { b[i] = 0xFF; return; }
      }
      throw new Error('名前が見つからない');
    })).reason, '不正な UTF-8 (CRC は正しい)');
    // 0 席のカードに「分岐の表は空なのに番号 0 を指す席」を足す
    eq('malformed', Card.decode(rebuild(VECTOR_0, function (b) {
      b[b.length - 1] = 1;          // 席の数 0 → 1
      b.push(1, 0x31, 0, 0, 1);     // 席ラベル "1" / 名前 "" / 分岐の番号 0 / flags 確定
    })).reason, '分岐の番号が表の外');
    eq('malformed', Card.decode(rebuild(VECTOR_0, function (b) { b[b.length - 1] = 3; })).reason, '席の数より中身が短い');

    // ── 将来の追加に備えた寛容さ ──
    var extra = Card.decode(rebuild(VECTOR_4, function (b) { b.push(0xAB, 0xCD, 0xEF); }));
    check(extra.ok && same(SAMPLE_4, extra.card), '末尾の余りは無視する');
    var flags = Card.decode(rebuild(VECTOR_0, function (b) {
      b[b.length - 1] = 1;
      b.push(1, 0x31, 0, 0xFF, 0xF1);   // 未定義の flags のビットが立っている
    }));
    check(flags.ok && flags.card.seats[0].confirmed === true && flags.card.seats[0].guest === false && flags.card.seats[0].choice === null,
      '未定義の flags のビットは無視する');

    // ── 符号化の制限 ──
    var longName = '';
    for (var n = 0; n < 86; n++) longName += 'あ';   // 258 バイト
    check(throws(function () {
      Card.encode({ generatedAt: 1, sessionStartedAt: 0, eventLabel: '', hostLabel: '', seats: [{ label: '1', name: longName, choice: null }] });
    }), '255 バイトを超える名前は符号化しない');
    check(throws(function () { Card.encode({ generatedAt: -1, sessionStartedAt: 0, seats: [] }); }), '負の時刻は符号化しない');
    var big = Card.decode(Card.encode({ generatedAt: 0xF0000001, sessionStartedAt: 0xFFFFFFFF, eventLabel: '', hostLabel: '', seats: [] }));
    check(big.ok && big.card.generatedAt === 0xF0000001 && big.card.sessionStartedAt === 0xFFFFFFFF, '最上位ビットの立った時刻が負にならない');

    // ── URL の '#' の部分 ──
    eq(VECTOR_0, Card.parseFragment('#c=' + VECTOR_0), "'#c=…'");
    eq(VECTOR_0, Card.parseFragment('c=' + VECTOR_0), "'#' なし");
    eq(VECTOR_0, Card.parseFragment('#x=1&c=' + VECTOR_0 + '&y=2'), '他のキーと一緒');
    eq(null, Card.parseFragment(''), '空');
    eq(null, Card.parseFragment('#'), "'#' だけ");
    eq(null, Card.parseFragment('#' + VECTOR_0), 'キーなし');
    eq(null, Card.parseFragment('#cc=' + VECTOR_0), '別のキー');
    eq('#c=' + VECTOR_0, Card.toFragment(VECTOR_0), 'toFragment');
    check(Card.decode(Card.parseFragment(Card.toFragment(VECTOR_8))).ok, 'toFragment → parseFragment → decode');

    // ── 古さの判定 (20 分) ──
    var t0 = GENERATED_AT * 1000;
    var MIN = 60 * 1000;
    eq(20 * MIN, Card.STALE_MS, '警告は 20 分');
    eq('fresh', Card.classifyAge(GENERATED_AT, t0), '作成と同時');
    eq('fresh', Card.classifyAge(GENERATED_AT, t0 + 20 * MIN - 1000), '19 分 59 秒後');
    eq('stale', Card.classifyAge(GENERATED_AT, t0 + 20 * MIN), '20 分後 (ちょうど)');
    eq('stale', Card.classifyAge(GENERATED_AT, t0 + 24 * 60 * MIN), '1 日後');
    eq('fresh', Card.classifyAge(GENERATED_AT, t0 - 89 * 1000), '89 秒前 (時計の小さなずれ)');
    eq('skew', Card.classifyAge(GENERATED_AT, t0 - 90 * 1000), '90 秒前');
    eq('skew', Card.classifyAge(GENERATED_AT, t0 - 20 * MIN + 1000), '19 分 59 秒前');
    eq('future', Card.classifyAge(GENERATED_AT, t0 - 20 * MIN), '20 分前 (ちょうど)');

    return { pass: pass, failures: failures };
  }

  return {
    SAMPLE_0: SAMPLE_0, SAMPLE_4: SAMPLE_4, SAMPLE_8: SAMPLE_8,
    VECTOR_0: VECTOR_0, VECTOR_4: VECTOR_4, VECTOR_8: VECTOR_8,
    GENERATED_AT: GENERATED_AT,
    run: run
  };
}));
