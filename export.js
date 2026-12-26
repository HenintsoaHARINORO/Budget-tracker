/**
 * Statement exports for the offline budget app.
 *
 * Dependency-free XLSX and PDF writers. The browser loads this as
 * `window.BudgetExport`; Node loads it via `require`. Everything is generated
 * locally on the device — nothing is uploaded.
 */
(function (root, factory) {
  const Core = (typeof module !== 'undefined' && module.exports)
    ? require('./budget-core.js')
    : root.BudgetCore;
  const api = factory(Core);
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.BudgetExport = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Core) {
  'use strict';

  // ---------- Statement model ----------

  function potDelta(type) {
    if (type === 'topup' || type === 'from_savings') return 1;
    if (type === 'to_pocket' || type === 'to_savings') return -1;
    return 0;
  }

  function savingsDelta(type) {
    if (type === 'to_savings') return 1;
    if (type === 'from_savings') return -1;
    return 0;
  }

  function round2(n) {
    return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  }

  function timeOf(createdAt) {
    if (typeof createdAt !== 'number') return '';
    const d = new Date(createdAt);
    if (isNaN(d.getTime())) return '';
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  function includeEntry(e, from, to) {
    if (!e || typeof e.date !== 'string') return false;
    if (from && e.date < from) return false;
    if (to && e.date > to) return false;
    return true;
  }

  function sumsFor(entries) {
    let pot = 0;
    let savings = 0;
    for (const e of entries) {
      const amount = Number(e.amount) || 0;
      pot += potDelta(e.type) * amount;
      savings += savingsDelta(e.type) * amount;
    }
    return { pot: round2(pot), savings: round2(savings) };
  }

  function buildStatement(entries, rate, options) {
    options = options || {};
    const all = Core.sortEntries(entries || []);
    const mainCurrency = Core.normalizeCurrency(options.mainCurrency, 'MUR');
    const altCurrency = Core.normalizeCurrency(options.altCurrency, 'Ar');
    const from = options.from || null;
    const to = options.to || null;
    const scoped = all.filter((e) => includeEntry(e, from, to));
    const groups = {};

    for (const e of scoped) {
      (groups[e.date] || (groups[e.date] = [])).push(e);
    }

    const dates = Object.keys(groups).sort();
    const days = [];
    const today = options.today || Core.todayISO();
    let previous = from
      ? Core.computeTotals(all.filter((e) => e.date < from), today)
      : { pot: 0, savings: 0 };

    for (const date of dates) {
      const dayEntries = groups[date].slice().sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      const opening = { pot: previous.pot, savings: previous.savings };
      let pot = opening.pot;
      let savings = opening.savings;
      let inflow = 0;
      let outflow = 0;
      let expenses = 0;
      let saved = 0;

      const pocket = dayEntries
        .filter((e) => e.type === 'to_pocket')
        .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);

      const makeRow = (e, mur, label) => ({
        id: e.id,
        date,
        time: timeOf(e.createdAt),
        type: label,
        rawType: e.type,
        note: e.note && e.note.trim() ? e.note.trim() : label,
        mur,
        ar: round2(mur * rate),
        potAfter: pot,
        savingsAfter: savings
      });

      const rows = dayEntries.map((e) => {
        const amount = Number(e.amount) || 0;
        let change = potDelta(e.type) * amount;
        if (e.type === 'expense') {
          const before = Math.max(0, expenses - pocket);
          expenses = round2(expenses + amount);
          change = -(Math.max(0, expenses - pocket) - before);
        }
        pot = round2(pot + change);
        savings = round2(savings + savingsDelta(e.type) * amount);
        if (change > 0) inflow += change; else outflow += -change;
        if (e.type === 'to_savings') saved += amount;
        const shown = e.type === 'expense' ? -amount : potDelta(e.type) * amount;
        return makeRow(e, shown, Core.typeLabel(e.type));
      });

      const returned = date < today ? Math.max(0, round2(pocket - expenses)) : 0;
      if (returned > 0) {
        pot = round2(pot + returned);
        inflow += returned;
        rows.push(makeRow({ id: 'return-' + date, type: 'pocket_return' }, returned, 'Pocket return'));
      }

      days.push({
        date,
        rows,
        openingPot: opening.pot,
        openingSavings: opening.savings,
        closingPot: pot,
        closingSavings: savings,
        inflow: round2(inflow),
        outflow: round2(outflow),
        expenses: round2(expenses),
        saved: round2(saved),
        net: round2(inflow - outflow)
      });
      previous = { pot, savings };
    }

    const totals = days.reduce((acc, day) => {
      acc.inflow = round2(acc.inflow + day.inflow);
      acc.outflow = round2(acc.outflow + day.outflow);
      acc.expenses = round2(acc.expenses + day.expenses);
      acc.saved = round2(acc.saved + day.saved);
      acc.net = round2(acc.net + day.net);
      return acc;
    }, { inflow: 0, outflow: 0, expenses: 0, saved: 0, net: 0 });

    return {
      rate,
      mainCurrency,
      altCurrency,
      generatedAt: options.generatedAt instanceof Date
        ? options.generatedAt.toISOString()
        : (options.generatedAt || new Date().toISOString()),
      from: from || (dates[0] || null),
      to: to || (dates[dates.length - 1] || null),
      days,
      totals,
      openingPot: days.length ? days[0].openingPot : 0,
      closingPot: days.length ? days[days.length - 1].closingPot : 0,
      openingSavings: days.length ? days[0].openingSavings : 0,
      closingSavings: days.length ? days[days.length - 1].closingSavings : 0,
      entryCount: scoped.length
    };
  }

  // ---------- Small binary helpers ----------

  const encoder = new TextEncoder();

  function bytesOf(text) {
    return encoder.encode(String(text));
  }

  function concatBytes(parts) {
    let length = 0;
    for (const p of parts) length += p.length;
    const out = new Uint8Array(length);
    let offset = 0;
    for (const p of parts) {
      out.set(p, offset);
      offset += p.length;
    }
    return out;
  }

  const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      table[n] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function u16(value) {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setUint16(0, value, true);
    return b;
  }

  function u32(value) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, value >>> 0, true);
    return b;
  }

  // A stored (uncompressed) ZIP is small enough for these text-based formats
  // and avoids shipping a compression library to the browser.
  function zipStore(files) {
    const local = [];
    const central = [];
    let offset = 0;

    for (const file of files) {
      const name = bytesOf(file.name);
      const data = bytesOf(file.content);
      const crc = crc32(data);
      const header = concatBytes([
        u32(0x04034b50), u16(20), u16(0), u16(0), u16(0), u16(0x0021),
        u32(crc), u32(data.length), u32(data.length),
        u16(name.length), u16(0), name
      ]);
      local.push(header, data);

      central.push(concatBytes([
        u32(0x02014b50), u16(20), u16(20), u16(0), u16(0), u16(0), u16(0x0021),
        u32(crc), u32(data.length), u32(data.length),
        u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset), name
      ]));
      offset += header.length + data.length;
    }

    const centralBytes = concatBytes(central);
    const end = concatBytes([
      u32(0x06054b50), u16(0), u16(0), u16(files.length), u16(files.length),
      u32(centralBytes.length), u32(offset), u16(0)
    ]);
    return concatBytes([...local, centralBytes, end]);
  }

  // ---------- XLSX ----------

  function xmlEscape(text) {
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  function num(value) {
    const n = round2(value);
    return Object.is(n, -0) ? '0' : String(n);
  }

  function textCell(ref, value, style) {
    return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`;
  }

  function numberCell(ref, value, style, formula) {
    const f = formula ? `<f>${xmlEscape(formula)}</f>` : '';
    return `<c r="${ref}" s="${style}">${f}<v>${num(value)}</v></c>`;
  }

  function colName(index) {
    let n = index;
    let name = '';
    while (n > 0) {
      const rem = (n - 1) % 26;
      name = String.fromCharCode(65 + rem) + name;
      n = Math.floor((n - 1) / 26);
    }
    return name;
  }

  function ref(col, row) {
    return colName(col) + row;
  }

  function contentTypesXml() {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      + '<Default Extension="xml" ContentType="application/xml"/>'
      + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
      + '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
      + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
      + '</Types>';
  }

  function rootRelsXml() {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
      + '</Relationships>';
  }

  function workbookXml() {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
      + '<sheets><sheet name="Daily Statement" sheetId="1" r:id="rId1"/></sheets>'
      + '</workbook>';
  }

  function workbookRelsXml() {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
      + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
      + '</Relationships>';
  }

  function stylesXml() {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
      + '<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00;[Red](#,##0.00);-"/></numFmts>'
      + '<fonts count="4">'
      + '<font><sz val="11"/><name val="Arial"/></font>'
      + '<font><b/><sz val="14"/><color rgb="FF1F6F5C"/><name val="Arial"/></font>'
      + '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Arial"/></font>'
      + '<font><i/><sz val="10"/><color rgb="FF6A7A76"/><name val="Arial"/></font>'
      + '</fonts>'
      + '<fills count="3">'
      + '<fill><patternFill patternType="none"/></fill>'
      + '<fill><patternFill patternType="gray125"/></fill>'
      + '<fill><patternFill patternType="solid"><fgColor rgb="FF1F6F5C"/><bgColor indexed="64"/></patternFill></fill>'
      + '</fills>'
      + '<borders count="2">'
      + '<border><left/><right/><top/><bottom/><diagonal/></border>'
      + '<border><left/><right/><top/><bottom style="thin"><color rgb="FFDBE3DD"/></bottom><diagonal/></border>'
      + '</borders>'
      + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
      + '<cellXfs count="10">'
      + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
      + '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
      + '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
      + '<xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>'
      + '<xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"/>'
      + '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
      + '<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/>'
      + '<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/>'
      + '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/>'
      + '<xf numFmtId="164" fontId="1" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>'
      + '</cellXfs>'
      + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
      + '<dxfs count="0"/>'
      + '<tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/>'
      + '</styleSheet>';
  }

  function sheetXml(statement) {
    const rows = [];
    const dayTotalRefs = [];
    let r = 0;

    r++;
    rows.push(`<row r="${r}">${textCell(ref(1, r), 'Budget daily statement', 1)}</row>`);
    r++;
    rows.push(`<row r="${r}">${textCell(ref(1, r),
      `1 ${statement.mainCurrency} = ${statement.rate} ${statement.altCurrency} | Generated ${statement.generatedAt} | ${statement.entryCount} entries`, 2)}</row>`);
    r++;
    rows.push(`<row r="${r}">`
      + textCell('A3', 'Date', 3) + textCell('B3', 'Time', 3) + textCell('C3', 'Type', 3)
      + textCell('D3', 'Details', 3) + textCell('E3', statement.mainCurrency, 3)
      + textCell('F3', statement.altCurrency, 3)
      + textCell('G3', `Pot after (${statement.mainCurrency})`, 3)
      + textCell('H3', `Savings after (${statement.mainCurrency})`, 3)
      + '</row>');

    if (statement.days.length === 0) {
      r++;
      rows.push(`<row r="${r}">${textCell(ref(1, r), 'No transactions in this period.', 8)}</row>`);
    }

    for (const day of statement.days) {
      r++;
      rows.push(`<row r="${r}">`
        + textCell(ref(1, r), day.date, 4)
        + textCell(ref(2, r), 'OPENING', 5)
        + numberCell(ref(5, r), day.openingPot, 6)
        + textCell(ref(7, r), 'Opening savings', 5)
        + numberCell(ref(8, r), day.openingSavings, 6)
        + '</row>');

      
      for (const row of day.rows) {
        r++;
        rows.push(`<row r="${r}">`
          + textCell(ref(1, r), row.date, 8)
          + textCell(ref(2, r), row.time, 8)
          + textCell(ref(3, r), row.type, 8)
          + textCell(ref(4, r), row.note, 8)
          + numberCell(ref(5, r), row.mur, 6)
          + numberCell(ref(6, r), row.ar, 7, `E${r}*${num(statement.rate)}`)
          + numberCell(ref(7, r), row.potAfter, 6)
          + numberCell(ref(8, r), row.savingsAfter, 6)
          + '</row>');
      }
      

      r++;
      rows.push(`<row r="${r}">`
        + textCell(ref(1, r), day.date, 4)
        + textCell(ref(4, r), 'DAY NET', 5)
        + numberCell(ref(5, r), day.net, 9)
        + numberCell(ref(6, r), day.net * statement.rate, 9, `E${r}*${num(statement.rate)}`)
        + numberCell(ref(7, r), day.closingPot, 9)
        + numberCell(ref(8, r), day.closingSavings, 9)
        + '</row>');
      dayTotalRefs.push(`E${r}`);
    }

    r++;
    const totalFormula = dayTotalRefs.length
      ? `SUM(${dayTotalRefs.join(',')})`
      : '0';
    rows.push(`<row r="${r}">`
      + textCell(ref(1, r), 'TOTAL', 4)
      + textCell(ref(4, r), 'ALL-TIME NET', 5)
      + numberCell(ref(5, r), statement.totals.net, 9, totalFormula)
      + numberCell(ref(6, r), statement.totals.net * statement.rate, 9, `E${r}*${num(statement.rate)}`)
      + numberCell(ref(7, r), statement.closingPot, 9)
      + numberCell(ref(8, r), statement.closingSavings, 9)
      + '</row>');

    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
      + '<dimension ref="A1:H' + r + '"/>'
      + '<sheetViews><sheetView workbookViewId="0"><pane ySplit="3" topLeftCell="A4" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
      + '<sheetFormatPr defaultRowHeight="15"/>'
      + '<cols><col min="1" max="1" width="13" customWidth="1"/><col min="2" max="2" width="8" customWidth="1"/>'
      + '<col min="3" max="3" width="14" customWidth="1"/><col min="4" max="4" width="34" customWidth="1"/>'
      + '<col min="5" max="6" width="14" customWidth="1"/><col min="7" max="8" width="19" customWidth="1"/></cols>'
      + `<sheetData>${rows.join('')}</sheetData>`
      + '<mergeCells count="2"><mergeCell ref="A1:H1"/><mergeCell ref="A2:H2"/></mergeCells>'
      + '</worksheet>';
  }

  function buildXlsx(statement) {
    return zipStore([
      { name: '[Content_Types].xml', content: contentTypesXml() },
      { name: '_rels/.rels', content: rootRelsXml() },
      { name: 'xl/workbook.xml', content: workbookXml() },
      { name: 'xl/_rels/workbook.xml.rels', content: workbookRelsXml() },
      { name: 'xl/styles.xml', content: stylesXml() },
      { name: 'xl/worksheets/sheet1.xml', content: sheetXml(statement) }
    ]);
  }

  // ---------- PDF ----------

  function ascii(text) {
    return String(text)
      .replace(/−/g, '-')
      .replace(/[·•]/g, '-')
      .replace(/[‘’]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/→/g, '->')
      .replace(/[^\x20-\x7E]/g, '?');
  }

  function pdfEscape(text) {
    return ascii(text).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  }

  function money(value, unit) {
    const n = round2(value);
    const sign = n < 0 ? '-' : '';
    return sign + Math.abs(n).toLocaleString('en-US', {
      minimumFractionDigits: 2, maximumFractionDigits: 2
    }) + ' ' + unit;
  }

  function clip(text, max) {
    const s = ascii(text);
    return s.length <= max ? s : s.slice(0, max - 1) + '.';
  }

  function buildPdf(statement) {
    const pageWidth = 595;
    const pageHeight = 842;
    const left = 40;
    const right = pageWidth - 40;
    const pages = [];
    let ops = [];
    let y = 0;

    function text(x, posY, value, font, size) {
      ops.push(`BT /${font} ${size} Tf 1 0 0 1 ${x} ${posY} Tm (${pdfEscape(value)}) Tj ET`);
    }

    function line(x1, y1, x2, y2, shade) {
      ops.push(`${shade || 0.85} ${shade || 0.85} ${shade || 0.85} RG 0.6 w ${x1} ${y1} m ${x2} ${y2} l S`);
    }

    function newPage() {
      if (ops.length) pages.push(ops.join('\n'));
      ops = [];
      y = pageHeight - 44;
      text(left, y, 'Budget daily statement', 'F2', 16);
      y -= 20;
      text(left, y, `1 ${statement.mainCurrency} = ${statement.rate} ${statement.altCurrency}  |  Generated ${statement.generatedAt}`, 'F1', 9);
      y -= 14;
      line(left, y, right, y, 0.75);
      y -= 22;
    }

    function needsSpace(height) {
      if (y - height < 56) newPage();
    }

    newPage();

    if (statement.days.length === 0) {
      text(left, y, 'No transactions in this period.', 'F1', 10);
      y -= 18;
    }

    for (const day of statement.days) {
      needsSpace(74 + day.rows.length * 14);
      text(left, y, day.date, 'F2', 11);
      text(left + 120, y, `Opening: ${money(day.openingPot, statement.mainCurrency)}`, 'F1', 9);
      y -= 15;
      text(left + 120, y, `Closing: ${money(day.closingPot, statement.mainCurrency)}`, 'F1', 9);
      y -= 16;
      text(left, y, 'TIME', 'F2', 8);
      text(left + 46, y, 'TYPE', 'F2', 8);
      text(left + 122, y, 'DETAILS', 'F2', 8);
      text(left + 300, y, statement.mainCurrency, 'F2', 8);
      text(left + 388, y, 'AR', 'F2', 8);
      text(left + 458, y, 'POT', 'F2', 8);
      text(left + 512, y, 'SAVINGS', 'F2', 8);
      y -= 5;
      line(left, y, right, y, 0.9);
      y -= 13;

      for (const row of day.rows) {
        needsSpace(20);
        text(left, y, row.time || '-', 'F1', 8);
        text(left + 46, y, clip(row.type, 12), 'F1', 8);
        text(left + 122, y, clip(row.note, 32), 'F1', 8);
        text(left + 300, y, money(row.mur, ''), 'F1', 8);
        text(left + 388, y, money(row.ar, ''), 'F1', 8);
        text(left + 458, y, money(row.potAfter, ''), 'F1', 8);
        text(left + 512, y, money(row.savingsAfter, ''), 'F1', 8);
        y -= 13;
      }

      needsSpace(24);
      text(left + 122, y, `Day net: ${money(day.net, statement.mainCurrency)}`, 'F2', 9);
      text(left + 300, y, `Spent: ${money(day.expenses, statement.mainCurrency)}`, 'F1', 8);
      text(left + 460, y, `Saved: ${money(day.saved, statement.mainCurrency)}`, 'F1', 8);
      y -= 10;
      line(left, y, right, y, 0.9);
      y -= 18;
    }

    needsSpace(30);
    text(left, y, 'ALL-TIME NET', 'F2', 10);
    text(left + 300, y, money(statement.totals.net, statement.mainCurrency), 'F2', 10);
    y -= 15;
    text(left, y, `Closing pot: ${money(statement.closingPot, statement.mainCurrency)}`, 'F1', 9);
    text(left + 300, y, `Closing savings: ${money(statement.closingSavings, statement.mainCurrency)}`, 'F1', 9);
    y -= 14;

    pages.push(ops.join('\n'));

    const objects = [];
    objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
    const pageIds = pages.map((_, i) => 5 + i * 2);
    objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => id + ' 0 R').join(' ')}] /Count ${pages.length} >>`;
    objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
    objects[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';

    pages.forEach((content, i) => {
      const pageId = pageIds[i];
      const contentId = pageId + 1;
      const footer = `BT /F1 8 Tf 1 0 0 1 ${left} 28 Tm (Page ${i + 1} of ${pages.length} - saved locally on this device) Tj ET`;
      const stream = content + '\n' + footer;
      objects[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] `
        + `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`;
      objects[contentId] = `<< /Length ${bytesOf(stream).length} >>\nstream\n${stream}\nendstream`;
    });

    let pdf = '%PDF-1.4\n';
    const offsets = [0];
    for (let i = 1; i < objects.length; i++) {
      offsets[i] = bytesOf(pdf).length;
      pdf += `${i} 0 obj\n${objects[i]}\nendobj\n`;
    }
    const xrefStart = bytesOf(pdf).length;
    pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
    for (let i = 1; i < objects.length; i++) {
      pdf += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
    }
    pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;
    return bytesOf(pdf);
  }

  // ---------- Filenames ----------

  function filename(statement, extension) {
    const from = statement.from || 'all';
    const to = statement.to || from;
    const range = (from === to) ? from : `${from}_to_${to}`;
    return `budget-statement-${range}.${extension}`;
  }

  return {
    buildStatement,
    buildXlsx,
    buildPdf,
    filename,
    potDelta,
    savingsDelta,
    sumsFor,
    crc32,
    zipStore,
    xmlEscape,
    pdfEscape,
    money,
    ascii
  };
});
