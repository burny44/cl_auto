/**
 * cl_auto — Google Sheet backend for the reference lists.
 *
 * Paste this into the Sheet: Extensions → Apps Script, replace everything,
 * save, run `setup` once (it creates the three tabs and prints the secret key
 * in the execution log), then Deploy → New deployment → Web app:
 *   Execute as: Me    Who has access: Anyone
 * Put the /exec URL and the key into config.env:
 *   REFERENCE_SHEET_URL=https://script.google.com/macros/s/.../exec
 *   REFERENCE_SHEET_KEY=<the key from the log>
 *
 * The URL alone is useless without the key; the Sheet itself stays private.
 *
 * GET  ?key=K                         -> {"ok":true,"tables":{tab:[{col:val}]}}
 * POST {"key":K,"action":"append","tables":{tab:[{col:val}]}}
 * POST {"key":K,"action":"seed",  "tables":{tab:[{col:val}]}}  (only into empty tabs)
 */

const TABLES = {
  people: ['nume', 'functie', 'variante', 'verificat', 'observatii', 'prima_aparitie'],
  locations: ['nume', 'zona', 'tip', 'variante', 'verificat', 'observatii', 'prima_aparitie'],
  organizations: ['nume', 'tip', 'relatie', 'variante', 'verificat', 'observatii', 'prima_aparitie'],
};

function setup() {
  const ss = SpreadsheetApp.getActive();
  for (const [name, fields] of Object.entries(TABLES)) {
    const sh = ss.getSheetByName(name) || ss.insertSheet(name);
    if (sh.getLastRow() === 0) {
      sh.getRange(1, 1, 1, fields.length).setValues([fields]).setFontWeight('bold');
      sh.setFrozenRows(1);
    }
    // Keep everything as plain text, so "23.11.2026" never becomes a date.
    sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).setNumberFormat('@');
  }
  // Drop the empty default tab ("Sheet1" / "Foaie1") if it is still there.
  for (const sh of ss.getSheets()) {
    if (!(sh.getName() in TABLES) && sh.getLastRow() === 0 && ss.getSheets().length > 1) {
      ss.deleteSheet(sh);
    }
  }
  const props = PropertiesService.getScriptProperties();
  let key = props.getProperty('KEY');
  if (!key) {
    key = Utilities.getUuid().replace(/-/g, '');
    props.setProperty('KEY', key);
  }
  Logger.log('REFERENCE_SHEET_KEY=' + key);
}

function doGet(e) {
  return handle_(() => {
    checkKey_(e.parameter.key);
    const out = {};
    for (const name of Object.keys(TABLES)) out[name] = readTab_(name);
    return { ok: true, tables: out };
  });
}

function doPost(e) {
  return handle_(() => {
    const body = JSON.parse(e.postData.contents);
    checkKey_(body.key);
    const lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
      const added = {};
      for (const [name, rows] of Object.entries(body.tables || {})) {
        if (!(name in TABLES)) throw new Error('unknown tab: ' + name);
        const sh = sheet_(name);
        if (body.action === 'seed' && sh.getLastRow() > 1) {
          throw new Error('tab "' + name + '" is not empty; refusing to seed');
        }
        if (body.action !== 'seed' && body.action !== 'append') {
          throw new Error('unknown action: ' + body.action);
        }
        added[name] = appendRows_(sh, rows);
      }
      return { ok: true, added: added };
    } finally {
      lock.releaseLock();
    }
  });
}

// ------------------------------------------------------------------ helpers

function handle_(fn) {
  let result;
  try {
    result = fn();
  } catch (err) {
    result = { ok: false, error: String(err && err.message ? err.message : err) };
  }
  return ContentService.createTextOutput(JSON.stringify(result))
    .setMimeType(ContentService.MimeType.JSON);
}

function checkKey_(key) {
  const expected = PropertiesService.getScriptProperties().getProperty('KEY');
  if (!expected || key !== expected) throw new Error('bad key');
}

function sheet_(name) {
  const sh = SpreadsheetApp.getActive().getSheetByName(name);
  if (!sh) throw new Error('missing tab "' + name + '" (run setup)');
  return sh;
}

function header_(sh) {
  const width = sh.getLastColumn();
  if (width === 0) throw new Error('tab "' + sh.getName() + '" has no header row');
  return sh.getRange(1, 1, 1, width).getDisplayValues()[0]
    .map((h) => String(h).trim().toLowerCase());
}

function readTab_(name) {
  const sh = sheet_(name);
  const header = header_(sh);
  if (sh.getLastRow() < 2) return [];
  // Display values: exactly what the user sees, always strings.
  const values = sh.getRange(2, 1, sh.getLastRow() - 1, header.length).getDisplayValues();
  return values
    .map((row) => Object.fromEntries(header.map((h, i) => [h, String(row[i]).trim()])))
    .filter((row) => row.nume);
}

function appendRows_(sh, rows) {
  if (!rows || !rows.length) return 0;
  const header = header_(sh);
  const values = rows.map((row) => header.map((h) => (row[h] == null ? '' : String(row[h]))));
  const start = sh.getLastRow() + 1;
  const range = sh.getRange(start, 1, values.length, header.length);
  range.setNumberFormat('@');
  range.setValues(values);
  return values.length;
}
