/*
 * Minimal, dependency-free CSV parser + serializer.
 * Handles: quoted fields, embedded commas / newlines / escaped quotes,
 * a leading UTF-8 BOM, and CRLF or LF line endings.
 *
 * parseCSV(text)  -> { headers: string[], rows: Array<Object> }
 *   Each row is an object keyed by the (trimmed) header names.
 * toCSV(headers, rows) -> string
 */
(function (global) {
  'use strict';

  function parseCSV(text) {
    if (text == null) return { headers: [], rows: [] };
    // Strip BOM
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);

    const records = [];
    let field = '';
    let record = [];
    let inQuotes = false;
    let i = 0;
    const n = text.length;

    while (i < n) {
      const c = text[i];

      if (inQuotes) {
        if (c === '"') {
          if (text[i + 1] === '"') {
            field += '"';
            i += 2;
            continue;
          }
          inQuotes = false;
          i++;
          continue;
        }
        field += c;
        i++;
        continue;
      }

      if (c === '"') {
        inQuotes = true;
        i++;
        continue;
      }
      if (c === ',') {
        record.push(field);
        field = '';
        i++;
        continue;
      }
      if (c === '\r') {
        // swallow, handled on \n (or treat lone \r as newline)
        if (text[i + 1] === '\n') {
          i++;
        }
        record.push(field);
        records.push(record);
        field = '';
        record = [];
        i++;
        continue;
      }
      if (c === '\n') {
        record.push(field);
        records.push(record);
        field = '';
        record = [];
        i++;
        continue;
      }
      field += c;
      i++;
    }
    // Flush the final field / record if there is any pending content.
    if (field.length > 0 || record.length > 0) {
      record.push(field);
      records.push(record);
    }

    // Drop fully-empty trailing records.
    const cleaned = records.filter(
      (r) => !(r.length === 1 && r[0].trim() === '')
    );
    if (cleaned.length === 0) return { headers: [], rows: [] };

    const headers = cleaned[0].map((h) => h.trim());
    const rows = [];
    for (let r = 1; r < cleaned.length; r++) {
      const cols = cleaned[r];
      const obj = {};
      for (let c = 0; c < headers.length; c++) {
        obj[headers[c]] = (cols[c] !== undefined ? cols[c] : '').trim();
      }
      rows.push(obj);
    }
    return { headers, rows };
  }

  function escapeField(v) {
    const s = v == null ? '' : String(v);
    if (/[",\r\n]/.test(s)) {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  }

  function toCSV(headers, rows) {
    const lines = [headers.map(escapeField).join(',')];
    for (const row of rows) {
      lines.push(headers.map((h) => escapeField(row[h])).join(','));
    }
    return lines.join('\r\n');
  }

  const api = { parseCSV, toCSV };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    global.CSV = api;
  }
})(typeof self !== 'undefined' ? self : this);
