/*
 * 分岐カード: Host の運用画面の QR を読んで開くページ。席ごとの分岐を大きく出す (レシートの券の代わり)。
 *
 * データは URL の '#c=…' に全部入っている (cardcodec.js)。Host とは通信しない。このページはどこにも送信しない。
 *
 * 読み込みミス / キャッシュミス / タブの選択ミスを防ぐために、開いている間ずっと確かめる:
 *   - 作成時刻 (Host が QR を作った時刻) と、この端末の時刻が 20 分以上ずれていたら警告する。Host は QR を出している間 60 秒ごとに
 *     作り直すので、読んだ直後は「ほぼ今」になる。1 秒ごと + 画面に戻ったとき + '#' が変わったときに判定する。
 *   - このブラウザで、同じ Host のもっと新しい・内容の違うカードを読み込んでいたら警告する (20 分より新しい前のコマのタブや、
 *     未確定のときに読んだタブ。Host の時刻どうしの比較なので、端末の時計には依存しない)。覚えるのは作成時刻と中身の指紋だけ。
 * 警告を出しても内容は隠さない (Host PC の時計がずれていても業務が止まらないように)。全体と各席を「古い」見た目にする。
 * 裏に回るときは「確認中」に落とす (戻った最初の 1 コマに、古い内容が新しい顔で出ないように)。
 *
 * 新しい版への切り替え: このページには失う状態が無いので、新しい版の取得が終わったら聞かずに切り替える (読み込み直すだけ。
 * '#' の中身は残る)。同じ端末で開いている事前受付のタブも読み込み直されるが、そちらのリストは localStorage にあるので残る。
 */
(function () {
  'use strict';

  var Card = self.BranchCardCodec;
  var VERSION = self.APP_VERSION || '?';
  var LATEST_PREFIX = 'mfcore.card.latest.';

  var root = document.documentElement;
  function $(id) { return document.getElementById(id); }
  var el = {
    ver: $('ver'), boot: $('boot'),
    alertAge: $('alertAge'), alertNewer: $('alertNewer'), alertSkew: $('alertSkew'), alertPending: $('alertPending'),
    info: $('info'), eventLine: $('eventLine'), sessionLine: $('sessionLine'), genTime: $('genTime'), ageText: $('ageText'),
    nowTime: $('nowTime'), countLine: $('countLine'),
    seats: $('seats'), problem: $('problem'), problemText: $('problemText'), reloadBtn: $('reloadBtn')
  };

  var current = null;      // { card, digest } / 読めなかったときは null
  var loadedHash = null;   // 最後に読んだ location.hash
  var swReg = null;

  el.ver.textContent = 'v' + VERSION;
  el.boot.hidden = true;

  // ── 時刻の書式 (端末のローカル時刻) ──

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function hm(ms) { var d = new Date(ms); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }
  function hms(ms) { var d = new Date(ms); return hm(ms) + ':' + pad2(d.getSeconds()); }

  /** 今日でなければ "12/6 " (日付の違うカードを見分ける)。今日なら空。 */
  function dayPrefix(ms, nowMs) {
    var d = new Date(ms), n = new Date(nowMs);
    if (d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate()) return '';
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ';
  }

  /** 時間の長さ (ミリ秒、正の値) を「3 分 12 秒」のように書く。 */
  function span(ms) {
    var s = Math.floor(ms / 1000);
    if (s < 60) return s + ' 秒';
    var m = Math.floor(s / 60);
    if (m < 60) return m + ' 分 ' + (s % 60) + ' 秒';
    var h = Math.floor(m / 60);
    if (h < 48) return h + ' 時間 ' + (m % 60) + ' 分';
    return Math.floor(h / 24) + ' 日';
  }

  // ── 警告の出し入れ (中身が変わったときだけ書き換える) ──

  function setAlert(node, title, body) {
    var key = title === null ? '' : title + '\n' + body;
    if (node._key === key) return;
    node._key = key;
    node.textContent = '';
    if (title === null) { node.hidden = true; return; }
    var b = document.createElement('b');
    b.textContent = title;
    node.appendChild(b);
    node.appendChild(document.createTextNode(body));
    node.hidden = false;
  }

  function clearAlerts() {
    setAlert(el.alertAge, null);
    setAlert(el.alertNewer, null);
    setAlert(el.alertSkew, null);
    setAlert(el.alertPending, null);
  }

  // ── 「このタブより新しいカード」の記録 (作成時刻と指紋だけ。名前は入れない) ──

  function latestKey() { return LATEST_PREFIX + (current.card.hostLabel || '-'); }

  function readLatest() {
    try {
      var o = JSON.parse(localStorage.getItem(latestKey()));
      if (o && typeof o.g === 'number' && typeof o.d === 'string') return o;
    } catch (e) { /* 使えない / 壊れている → 記録なしとして扱う */ }
    return null;
  }

  /**
   * 作成時刻が端末の時刻より 20 分以上先の記録は信じない (時計が進んでいた Host のカードを 1 度読むと、その時刻になるまで
   * 正しいカードに「新しいカードがあります」が出続けてしまう)。そういうカードには「時刻が合いません」の警告が別に出る。
   */
  function isFarFuture(generatedAt, now) { return generatedAt * 1000 - now >= Card.STALE_MS; }

  /** 読み込んだカードが、覚えているものより新しければ覚える。 */
  function noteLatest() {
    try {
      var now = Date.now();
      if (isFarFuture(current.card.generatedAt, now)) return;
      var rec = readLatest();
      if (!rec || current.card.generatedAt >= rec.g || isFarFuture(rec.g, now)) {
        localStorage.setItem(latestKey(), JSON.stringify({ g: current.card.generatedAt, d: current.digest }));
      }
    } catch (e) { /* 保存できなくても表示はする (この検査が効かないだけ) */ }
  }

  /** このタブより新しく、内容の違うカードの記録があれば返す。 */
  function findNewer(now) {
    var rec = readLatest();
    if (!rec || rec.g <= current.card.generatedAt || rec.d === current.digest) return null;
    return isFarFuture(rec.g, now) ? null : rec;
  }

  // ── 描画 ──

  function renderCard() {
    var card = current.card;
    el.problem.hidden = true;
    el.reloadBtn.hidden = true;
    el.info.hidden = false;

    el.eventLine.textContent = card.eventLabel || '';
    el.eventLine.hidden = !card.eventLabel;

    var pending = 0;
    el.seats.textContent = '';
    card.seats.forEach(function (s) {
      if (!s.confirmed) pending++;
      var li = document.createElement('li');
      li.className = 'seat' + (s.choice === null ? ' none' : (s.confirmed ? '' : ' pending'));

      // 1 行目 = 呼ぶ名前 (大きく)、その下に席の番号 (小さく)。名前を呼びながらカードを渡すため。
      // 名前の無い席 (ゲスト / Host が名前を入れない設定) は、席の番号を大きいまま出し、ゲストなら横に小さく「ゲスト」
      var head = document.createElement('div');
      var label = document.createElement(s.name ? 'div' : 'span');
      label.className = 'seatLabel';
      label.textContent = '席 ' + s.label;
      if (s.name) {
        head.className = 'seatHead';
        var name = document.createElement('div');
        name.className = 'seatName';
        name.textContent = s.name;
        head.appendChild(name);
        head.appendChild(label);
      } else {
        head.className = 'seatHead unnamed';
        head.appendChild(label);
        if (s.guest) {
          var guest = document.createElement('span');
          guest.className = 'seatName guest';
          guest.textContent = 'ゲスト';
          head.appendChild(guest);
        }
      }
      li.appendChild(head);

      var choice = document.createElement('div');
      choice.className = 'choice';
      if (s.choice === null) {
        choice.textContent = '分岐の記録なし';
      } else {
        if (!s.confirmed) {
          var tag = document.createElement('span');
          tag.className = 'tag';
          tag.textContent = '未確定';
          choice.appendChild(tag);
        }
        choice.appendChild(document.createTextNode(s.choice));
      }
      li.appendChild(choice);
      el.seats.appendChild(li);
    });

    el.countLine.textContent = card.seats.length + ' 席' + (pending > 0 ? ' (未確定 ' + pending + ' 席)' : '');
    current.pending = pending;
    // 題名に作成時刻を入れる (タブの一覧で見分ける。裏のタブでは書き換えられないので、最初から絶対時刻にする)
    document.title = '分岐 ' + hm(card.generatedAt * 1000) + ' 作成' + (card.hostLabel ? ' (' + card.hostLabel + ')' : '');
  }

  function renderProblem(result) {
    el.info.hidden = true;
    el.seats.textContent = '';
    clearAlerts();
    var text;
    var canReload = false;
    switch (result.reason) {
      case 'empty':
        text = 'Host の運用画面の QR を読んで開くページです。分岐が確定すると、運用画面の左下に QR が出ます。';
        break;
      case 'version':
        text = '新しい形式のカードです (版 ' + result.version + ')。ページを新しい版に更新します。少し待っても変わらなければ、下のボタンを押してください。';
        canReload = true;
        if (swReg) swReg.update().catch(function () { /* 回線が無ければ今の版のまま */ });
        break;
      case 'malformed':
        text = 'カードの中身を読めません。Host とこのページの版が合っていない可能性があります。';
        canReload = true;
        break;
      default:   // bad_text / short / crc
        text = '読み取りが欠けています。運用画面の QR をもう一度読んでください。';
    }
    el.problemText.textContent = text;
    el.reloadBtn.hidden = !canReload;
    el.problem.hidden = false;
    document.title = '分岐カード';
  }

  /** '#' の中身を読んで描く。 */
  function load() {
    loadedHash = location.hash;
    var text = Card.parseFragment(location.hash);
    var result = text === null ? { ok: false, reason: 'empty' } : Card.decode(text);
    if (result.ok) {
      current = { card: result.card, digest: result.digest, pending: 0 };
      renderCard();
      noteLatest();
    } else {
      current = null;
      renderProblem(result);
    }
    refresh();
  }

  /** 時刻に依存する部分 (古さの判定 / 経過の表示 / 警告)。1 秒ごとと、画面に戻ったときに呼ぶ。 */
  function refresh() {
    try {
      var now = Date.now();
      if (!current) {
        root.setAttribute('data-age', 'problem');
        return;
      }
      var card = current.card;
      var genMs = card.generatedAt * 1000;
      var diff = now - genMs;
      var age = Card.classifyAge(card.generatedAt, now);
      var newer = findNewer(now);

      el.genTime.textContent = dayPrefix(genMs, now) + hms(genMs);
      el.ageText.textContent = diff >= 0 ? (diff < 5000 ? '(たった今)' : '(' + span(diff) + '前)') : '(' + span(-diff) + '先)';
      el.nowTime.textContent = hms(now);
      el.sessionLine.textContent = card.sessionStartedAt > 0
        ? dayPrefix(card.sessionStartedAt * 1000, now) + hm(card.sessionStartedAt * 1000) + ' 開始のコマ' : '';
      el.sessionLine.hidden = !(card.sessionStartedAt > 0);

      var times = '作成 ' + dayPrefix(genMs, now) + hms(genMs) + ' / この端末の時刻 ' + hms(now);
      if (age === 'stale') {
        setAlert(el.alertAge, 'この画面は古い可能性があります',
          '作成から ' + span(diff) + 'たっています (' + times + ')。運用画面の QR を読み直してください。読んだ直後にこの表示が出るときは、Host PC かこの端末の時計がずれています。');
      } else if (age === 'future') {
        setAlert(el.alertAge, '時刻が合いません',
          '作成時刻がこの端末の時刻より ' + span(-diff) + '先です (' + times + ')。Host PC かこの端末の時計がずれています。');
      } else {
        setAlert(el.alertAge, null);
      }
      if (newer) {
        setAlert(el.alertNewer, 'このタブより新しいカードがあります',
          dayPrefix(newer.g * 1000, now) + hms(newer.g * 1000) + ' 作成の、内容の違うカードを読み込んでいます。新しいほうのタブを見てください (このタブは閉じてかまいません)。');
      } else {
        setAlert(el.alertNewer, null);
      }
      if (age === 'skew') {
        setAlert(el.alertSkew, '時計が少しずれています',
          '作成時刻がこの端末の時刻より ' + span(-diff) + '先です。Host PC かこの端末の時計を合わせてください (20 分以上ずれると警告になります)。');
      } else {
        setAlert(el.alertSkew, null);
      }
      if (current.pending > 0) {
        setAlert(el.alertPending, '未確定の席が ' + current.pending + ' 席あります',
          '黄色の席は仮の値です。運用画面で確定に変わったら、QR を読み直してください。');
      } else {
        setAlert(el.alertPending, null);
      }

      root.setAttribute('data-age', newer ? 'stale' : age);
    } catch (e) {
      root.setAttribute('data-age', 'stale');
      setAlert(el.alertAge, '表示を更新できません', 'ページを読み込み直してください。');
    }
  }

  /** 画面に戻ったとき: '#' が変わっていれば読み直し、同じなら判定だけやり直す。 */
  function resume() {
    if (location.hash !== loadedHash) {
      load();
      window.scrollTo(0, 0);
    } else {
      refresh();
    }
  }

  /** 裏に回るとき: 戻った最初の 1 コマに古い内容が「新しい顔」で出ないよう、確認中に落とす。 */
  function suspend() { root.setAttribute('data-age', 'checking'); }

  // 同じタブ (またはホーム画面のアプリの窓) に別の QR の URL が来ると、読み込み直しにならず '#' だけが変わる
  window.addEventListener('hashchange', function () { load(); window.scrollTo(0, 0); });
  window.addEventListener('pageshow', resume);
  window.addEventListener('pagehide', suspend);
  window.addEventListener('focus', resume);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') suspend(); else resume();
  });
  // 別のタブが新しいカードを読み込んだ
  window.addEventListener('storage', function (e) {
    if (e.key === null || (typeof e.key === 'string' && e.key.indexOf(LATEST_PREFIX) === 0)) {
      if (document.visibilityState !== 'hidden') refresh();
    }
  });
  // 毎回 Date.now() から計算する (積算しない = 端末の時計が飛んでも次の 1 秒で追従する)
  setInterval(function () { if (document.visibilityState !== 'hidden') refresh(); }, 1000);

  el.reloadBtn.addEventListener('click', function () { window.location.reload(); });

  load();

  // ── Service Worker (回線が無くても開けるように。更新は聞かずに切り替える) ──

  if ('serviceWorker' in navigator) {
    var hadController = !!navigator.serviceWorker.controller;   // 初回の登録 (まだ制御されていない) では読み込み直さない
    var reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (reloading || !hadController) return;
      reloading = true;
      window.location.reload();   // '#' の中身は残る
    });
    var applyUpdate = function (worker) {
      // 制御されていない (初回) なら、待機にならずそのまま有効になる。時間で読み込み直す保険は持たない (繰り返さないため)
      if (worker && navigator.serviceWorker.controller) worker.postMessage({ type: 'SKIP_WAITING' });
    };
    var watchWorker = function (worker) {
      if (!worker) return;
      worker.addEventListener('statechange', function () { if (worker.state === 'installed') applyUpdate(worker); });
    };
    // updateViaCache 'none': 事前受付 (app.js) と同じ設定で登録する (違う値で登録すると登録の設定が書き換わる)
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(function (reg) {
      swReg = reg;
      reg.addEventListener('updatefound', function () { watchWorker(reg.installing); });
      watchWorker(reg.installing);
      if (reg.waiting) applyUpdate(reg.waiting);
      else if (navigator.serviceWorker.controller) reg.update().catch(function () { /* 回線が無ければ今の版のまま */ });
    }).catch(function () { /* Service Worker なしでも動く (回線なしでは開けないだけ) */ });
  }
}());
