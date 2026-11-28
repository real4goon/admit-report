/**
 * 입원예정환자 주간보고 - 구글시트 저장용 Apps Script
 *
 * 사용법 (README.md 참고)
 *  1) 구글시트를 새로 만들고  확장 프로그램 → Apps Script  를 엽니다.
 *  2) 이 파일 내용을 통째로 붙여넣고, 아래 TEAM_KEY 를 팀 비밀번호로 바꿉니다.
 *  3) 배포 → 새 배포 → 유형: 웹 앱
 *       - 다음 사용자로 실행: 나
 *       - 액세스 권한이 있는 사용자: 모든 사용자
 *  4) 나온 웹 앱 주소(…/exec)를 config.js 의 API_URL 에 넣습니다.
 *
 * 시트 구성 (자동 생성)
 *  - _data      : 앱이 쓰는 원본 데이터 (건드리지 마세요)
 *  - 주별합계    : 사람이 보기 쉬운 표 (저장할 때마다 새로 그림)
 *  - _변경이력   : 저장할 때마다 직전 데이터를 한 줄씩 보관 (최근 300건)
 */

const TEAM_KEY = '여기에_팀_비밀번호를_입력하세요';

const SHEET_DATA = '_data';
const SHEET_VIEW = '주별합계';
const SHEET_LOG  = '_변경이력';
const LOG_KEEP   = 300;

function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.key !== TEAM_KEY) return out_({ ok: false, error: 'key' });
  return out_(Object.assign({ ok: true }, readData_()));
}

function doPost(e) {
  let b;
  try { b = JSON.parse(e.postData.contents); } catch (_) { return out_({ ok: false, error: 'bad' }); }
  if (!b || b.key !== TEAM_KEY) return out_({ ok: false, error: 'key' });
  const s = b.state;
  if (!s || !s.current || !Array.isArray(s.history)) return out_({ ok: false, error: 'bad' });

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return out_({ ok: false, error: 'busy' });
  try {
    const cur = readData_();
    // 다른 사람이 먼저 저장했으면 덮어쓰지 않고 알려줌
    if (!b.force && cur.version && String(b.baseVersion) !== String(cur.version)) {
      return out_(Object.assign({ ok: false, error: 'conflict' }, cur));
    }
    const version = String(Date.now());
    if (cur.state) logPrev_(cur);
    writeData_(s, version);
    try { writeView_(s); } catch (err) { /* 보기용 표 실패는 저장에 영향 없음 */ }
    return out_({ ok: true, version: version });
  } finally {
    lock.releaseLock();
  }
}

/* ---------- 내부 함수 ---------- */
function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
function sheet_(name) {
  const ss = SpreadsheetApp.getActive();
  return ss.getSheetByName(name) || ss.insertSheet(name);
}
function readData_() {
  const sh = sheet_(SHEET_DATA);
  const v = sh.getRange('A1:C1').getValues()[0];
  let state = null;
  try { if (v[0]) state = JSON.parse(v[0]); } catch (_) {}
  return { state: state, version: v[1] ? String(v[1]) : null, updatedAt: v[2] ? String(v[2]) : null };
}
function writeData_(state, version) {
  const sh = sheet_(SHEET_DATA);
  sh.getRange('B1').setNumberFormat('@');
  sh.getRange('A1:C1').setValues([[JSON.stringify(state), version, new Date()]]);
}
function logPrev_(cur) {
  const sh = sheet_(SHEET_LOG);
  if (sh.getLastRow() === 0) sh.appendRow(['저장 시각', '버전', '직전 데이터(JSON)']);
  sh.appendRow([new Date(), "'" + cur.version, JSON.stringify(cur.state)]);
  const extra = sh.getLastRow() - 1 - LOG_KEEP;
  if (extra > 0) sh.deleteRows(2, extra);
}

/* 주차: 그 주의 목요일이 속한 달 기준 (앱과 동일) */
function weekLabel_(monday) {
  const p = monday.split('-').map(Number);
  const thu = new Date(p[0], p[1] - 1, p[2] + 3);
  const m = thu.getMonth();
  let n = 0;
  const d = new Date(thu);
  while (d.getMonth() === m) { n++; d.setDate(d.getDate() - 7); }
  return (m + 1) + '월 ' + n + '주차';
}
function num_(v) { return (v === '' || v == null || isNaN(v)) ? 0 : Number(v); }
function writeView_(s) {
  const sh = sheet_(SHEET_VIEW);
  sh.clear();
  const rows = [['주차', '월요일', '월', '화', '수', '목', '금', '토', '일', '합계']];
  const curTot = s.current.rows.map(function (r) { return num_(r[0]) - num_(r[1]) + num_(r[1]) + num_(r[2]); });
  rows.push([weekLabel_(s.current.monday) + ' (입력중)', s.current.monday].concat(curTot, [curTot.reduce(function (a, b) { return a + b; }, 0)]));
  s.history.forEach(function (w) {
    const t = w.totals.map(num_);
    rows.push([weekLabel_(w.monday), w.monday].concat(t, [t.reduce(function (a, b) { return a + b; }, 0)]));
  });
  sh.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
  sh.getRange(1, 1, 1, rows[0].length).setFontWeight('bold').setBackground('#404040').setFontColor('#ffffff');
  sh.getRange(2, 1, 1, rows[0].length).setBackground('#FDE9D9');
  sh.setFrozenRows(1);
}
