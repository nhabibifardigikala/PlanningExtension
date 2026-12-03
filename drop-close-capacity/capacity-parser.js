(function (root) {
  'use strict';

  const digitMap = {
    '۰':'0','۱':'1','۲':'2','۳':'3','۴':'4','۵':'5','۶':'6','۷':'7','۸':'8','۹':'9',
    '٠':'0','١':'1','٢':'2','٣':'3','٤':'4','٥':'5','٦':'6','٧':'7','٨':'8','٩':'9'
  };

  function normalizeText(value) {
    return String(value ?? '')
      .replace(/[۰-۹٠-٩]/g, ch => digitMap[ch])
      .replace(/[\u200c\u200f\u202a-\u202e]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  function normalizeHeader(value) {
    return normalizeText(value).replace(/[\s_\-./:()[\]{}*]+/g, '');
  }

  function normalizeNumber(value) {
    return normalizeText(value)
      .replace(/[٬،,]/g, '')
      .replace(/[\u00a0\u202f ]/g, '');
  }

  const ID_HEADERS = new Set([
    'ایدیپوینت', 'شناسهپوینت', 'شناسهشیپینگپوینت', 'shippingpointid', 'pointid',
    'hubnetworkid', 'hubid', 'شناسههابنتورک', 'ایدیهابنتورک', 'شناسههاب', 'id'
  ]);
  const CAPACITY_HEADERS = new Set([
    'ظرفیت', 'ظرفیتجدید', 'capacity', 'newcapacity', 'updatedcapacity'
  ]);
  const NAME_HEADERS = new Set([
    'shippingpoint', 'hubnetwork', 'name', 'نام', 'نامپوینت', 'نامهاب', 'نامهابنتورک'
  ]);

  function parseCapacityRows(rows, mode) {
    if (!Array.isArray(rows) || rows.length === 0) {
      throw new Error('هیچ ردیفی در فایل اکسل پیدا نشد.');
    }

    let headerIndex = -1;
    let idCol = mode === 'network' ? 0 : 0;
    let capacityCol = 2;
    let nameCol = 1;

    // Search the first 10 rows so a title or note above the header is harmless.
    for (let i = 0; i < Math.min(rows.length, 10); i++) {
      const cells = rows[i].cells || [];
      let foundId = -1;
      let foundCapacity = -1;
      let foundName = -1;
      cells.forEach((cell, col) => {
        const h = normalizeHeader(cell);
        if (foundId < 0 && ID_HEADERS.has(h)) foundId = col;
        if (foundCapacity < 0 && CAPACITY_HEADERS.has(h)) foundCapacity = col;
        if (foundName < 0 && NAME_HEADERS.has(h)) foundName = col;
      });
      if (foundId >= 0 && foundCapacity >= 0) {
        headerIndex = i;
        idCol = foundId;
        capacityCol = foundCapacity;
        nameCol = foundName;
        break;
      }
    }

    const items = [];
    const invalid = [];
    const seen = new Set();
    const start = headerIndex >= 0 ? headerIndex + 1 : 0;

    for (let i = start; i < rows.length; i++) {
      const row = rows[i];
      const cells = row.cells || [];
      const rawId = normalizeText(cells[idCol]);
      const rawCapacity = normalizeNumber(cells[capacityCol]);
      const rawName = nameCol >= 0 ? normalizeText(cells[nameCol]) : '';
      if (!rawId && !rawCapacity && !rawName) continue;

      const rowNumber = Number(row.number) || i + 1;
      if (!/^\d+$/.test(rawId)) {
        invalid.push({ row: rowNumber, id: rawId, name: rawName, capacity: rawCapacity, reason: 'شناسه پوینت/هاب خالی یا غیرعددی است' });
        continue;
      }
      if (!rawCapacity) {
        invalid.push({ row: rowNumber, id: rawId, name: rawName, capacity: '', reason: 'ظرفیت ستون مربوطه خالی است' });
        continue;
      }
      if (!/^\d+$/.test(rawCapacity)) {
        invalid.push({ row: rowNumber, id: rawId, name: rawName, capacity: rawCapacity, reason: 'ظرفیت باید عدد صحیح و بدون اعشار باشد' });
        continue;
      }
      const capacity = Number(rawCapacity);
      if (!Number.isSafeInteger(capacity) || capacity < 0) {
        invalid.push({ row: rowNumber, id: rawId, name: rawName, capacity: rawCapacity, reason: 'ظرفیت خارج از محدوده عدد مجاز است' });
        continue;
      }
      if (seen.has(rawId)) {
        invalid.push({ row: rowNumber, id: rawId, name: rawName, capacity: rawCapacity, reason: 'شناسه تکراری است؛ فقط اولین ردیف پردازش می‌شود' });
        continue;
      }
      seen.add(rawId);
      items.push({ id: rawId, capacity, row: rowNumber, name: rawName });
    }

    return {
      items,
      invalid,
      headerRow: headerIndex >= 0 ? (Number(rows[headerIndex].number) || headerIndex + 1) : null,
      columns: { id: idCol, name: nameCol, capacity: capacityCol },
      usedFallbackColumns: headerIndex < 0
    };
  }

  const api = { parseCapacityRows, normalizeHeader, normalizeNumber };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.CapacityParser = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
