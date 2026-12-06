/**
 * 노사협의회 설문 시트 → 사이트 연결 스크립트
 *
 * 대시보드의 "새 응답 알림 설정" 창에서 만든 스크립트에는 비밀값과 사이트 주소가 채워져 있습니다.
 * (저장소의 원본은 비어 있어서 그대로 붙이면 동작하지 않습니다.)
 *
 * 붙이는 법 (한 번만):
 *   1. 응답이 쌓이는 구글 시트에서 확장 프로그램 > Apps Script를 엽니다.
 *   2. 원래 있던 내용을 모두 지우고 이 내용을 붙여 넣은 뒤 저장합니다.
 *   3. 위쪽 함수 목록에서 setup을 고르고 실행을 누릅니다. 권한 확인 창이 뜨면 허용합니다.
 *      setup은 "폼 제출 시" 트리거를 만들고, 지금까지의 응답을 한 번에 보냅니다.
 *
 * 그 뒤에는 할 일이 없습니다. 폼에 응답이 들어오면 그 순간 이 스크립트가 사이트를 한 번 부릅니다.
 * 사이트가 시트를 몇 초마다 들여다보는 방식이 아니므로 낭비가 없습니다.
 * 이 스크립트에는 비밀값이 들어 있으니 시트 편집 권한은 필요한 사람에게만 주세요.
 */

const COUNCIL_SECRET = '__COUNCIL_SECRET__';
const COUNCIL_URL = '__COUNCIL_URL__';
const RESPONSE_SHEET = 'Form Responses 1';

function setup() {
  secret_();
  const sheet = responseSheet_();
  for (const trigger of ScriptApp.getProjectTriggers()) {
    if (trigger.getHandlerFunction() === 'onFormSubmitSend') ScriptApp.deleteTrigger(trigger);
  }
  ScriptApp.newTrigger('onFormSubmitSend')
    .forSpreadsheet(sheet.getParent())
    .onFormSubmit()
    .create();
  sendAll();
}

/** 폼 제출 트리거가 부르는 함수입니다. 새로 들어온 한 줄만 보냅니다. */
function onFormSubmitSend(e) {
  const sheet = e && e.range ? e.range.getSheet() : responseSheet_();
  const row = e && e.range ? e.range.getRow() : sheet.getLastRow();
  send_([rowPayload_(sheet, headers_(sheet), row)]);
}

/** 시트에 있는 모든 응답을 다시 보냅니다. 이미 있는 응답은 덮어쓰기만 하고 알림은 가지 않습니다. */
function sendAll() {
  const sheet = responseSheet_();
  const headers = headers_(sheet);
  const last = sheet.getLastRow();
  let batch = [];
  for (let row = 2; row <= last; row++) {
    const payload = rowPayload_(sheet, headers, row);
    if (payload) batch.push(payload);
    if (batch.length === 200) {
      send_(batch);
      batch = [];
    }
  }
  if (batch.length) send_(batch);
}

function responseSheet_() {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  return book.getSheetByName(RESPONSE_SHEET) || book.getSheets()[0];
}

function headers_(sheet) {
  return sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String);
}

function rowPayload_(sheet, headers, row) {
  const cells = sheet.getRange(row, 1, 1, headers.length).getValues()[0];
  const values = {};
  headers.forEach((header, i) => {
    if (!header) return;
    const cell = cells[i];
    values[header] =
      cell instanceof Date
        ? cell.toISOString()
        : String(cell === null || cell === undefined ? '' : cell);
  });
  const stamp = cells[headers.indexOf('Timestamp')];
  if (!(stamp instanceof Date)) return null;
  return {submittedAt: stamp.toISOString(), email: values['Email Address'] || '', values: values};
}

function send_(rows) {
  const response = UrlFetchApp.fetch(COUNCIL_URL, {
    method: 'post',
    contentType: 'application/json',
    headers: {'X-Council-Secret': secret_()},
    payload: JSON.stringify({rows: rows}),
    muteHttpExceptions: true,
  });
  const code = response.getResponseCode();
  if (code !== 200)
    throw new Error(
      '사이트가 응답을 받지 못했습니다 (' + code + '): ' + response.getContentText().slice(0, 200),
    );
  console.log(response.getContentText());
}

function secret_() {
  if (COUNCIL_SECRET === '__COUNCIL_' + 'SECRET__')
    throw new Error('대시보드의 새 응답 알림 설정 창에서 스크립트를 다시 받아 붙여 넣어 주세요.');
  return COUNCIL_SECRET;
}
