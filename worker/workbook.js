import { summarizeZip, readMemberBytes } from './archives.js';

async function workbookTables(bytes) {
  const reject = message => { throw Error('Excel workbook: ' + message); };
  const bucket = { async get(key, {range}) {
    return new Response(bytes.slice(range.offset, range.offset + range.length));
  }};
  const files = new Map();
  await summarizeZip(bucket, '', bytes.length, entry => {
    if (files.size >= 2048 || files.has(entry.path)) reject('invalid or oversized package directory.');
    files.set(entry.path, entry);
  });

  let remaining = 24 * 1024 * 1024;
  async function xml(path) {
    const entry = files.get(path);
    if (!entry) reject('missing package part ' + path + '.');
    if (entry.flags & 1 || ![0,8].includes(entry.method)) reject('encrypted or unsupported workbook compression.');
    if (!entry.bytes || entry.bytes > Math.min(16 * 1024 * 1024, remaining)) reject('expanded worksheets exceed the workbook size limit.');
    remaining -= entry.bytes;
    const raw = await readMemberBytes(bucket, '', entry);
    const encoding = raw[0] === 255 && raw[1] === 254 ? 'utf-16le' : raw[0] === 254 && raw[1] === 255 ? 'utf-16be' : 'utf-8';
    const source = new TextDecoder(encoding, {fatal:true}).decode(raw);
    if (/<!DOCTYPE|<!ENTITY/i.test(source)) reject('XML entity declarations are unsupported.');
    return source.replace(/<!--[\s\S]*?-->/g,'');
  }
  function unescape(value) {
    const named = {amp:'&',quot:'"',apos:"'",lt:'<',gt:'>'};
    return value.replace(/&(amp|quot|apos|lt|gt|#\d+|#x[\da-fA-F]+);/g, (_, entity) => {
      if (entity[0] !== '#') return named[entity];
      const point = entity[1] === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
      if (point > 0x10ffff) reject('invalid XML character.');
      return String.fromCodePoint(point);
    });
  }
  function attributes(tag) {
    const attrs = Object.create(null);
    for (const match of tag.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g))
      attrs[match[1]] = unescape(match[2] ?? match[3]);
    return attrs;
  }
  // Each requested OOXML element is non-nesting within its containing part.
  function* elements(source, name) {
    const tags = new RegExp('<(/?)(?:[\\w.-]+:)?' + name + '(?=[\\s/>])((?:[^>"\']|"[^"]*"|\'[^\']*\')*)>', 'g');
    let open;
    for (const m of source.matchAll(tags)) {
      if (m[1]) {
        if (!open) reject('unexpected closing ' + name + ' tag.');
        yield {tag:open.tag, body:source.slice(open.end,m.index)};
        open = null;
      } else {
        if (open) reject('nested ' + name + ' tags.');
        if (m[2].trimEnd().endsWith('/')) yield {tag:m[2], body:''};
        else open = {tag:m[2], end:m.index + m[0].length};
      }
    }
    if (open) reject('unclosed ' + name + ' tag.');
  }
  function cellText(source) {
    let result = '';
    const withoutPhonetics = source.replace(/<(?:[\w.-]+:)?rPh\b[^>]*>[\s\S]*?<\/(?:[\w.-]+:)?rPh\s*>/g,'');
    for (const part of elements(withoutPhonetics,'t')) result += unescape(part.body);
    return result;
  }
  const wbPath = 'xl/workbook.xml';
  if (!files.has(wbPath)) reject('expected an XLSX workbook containing xl/workbook.xml.');
  const book = await xml(wbPath);
  const props = elements(book,'workbookPr').next().value;
  const since1904 = /^(?:1|true)$/i.test(attributes(props?.tag || '').date1904 || '');
  const relationships = new Map();
  for (const el of elements(await xml('xl/_rels/workbook.xml.rels'),'Relationship')) {
    const rel = attributes(el.tag);
    if (!rel.Target || rel.TargetMode === 'External') continue;
    const path = new URL(rel.Target,'https://workbook.invalid/' + wbPath);
    if (path.origin !== 'https://workbook.invalid') continue;
    relationships.set(rel.Id,{type:rel.Type?.split('/').pop(),path:decodeURIComponent(path.pathname.slice(1))});
  }
  const strings = [];
  const stringRel = [...relationships.values()].find(rel => rel.type === 'sharedStrings');
  if (stringRel) for (const item of elements(await xml(stringRel.path),'si')) {
    if (strings.length >= 200000) reject('too many shared strings.');
    strings.push(cellText(item.body));
  }
  function excelDate(value, kind) {
    if (typeof value !== 'number') return value;
    if (kind === 'clock' && value >= 0 && value < 1)
      return new Date(Math.round(value * 86400000)).toISOString().slice(11,23);
    if (value < 0 || value >= 2958466) return value; // Keep Unix and YYYYMMDD timestamps.
    if (!since1904 && Math.floor(value) === 60) reject('invalid Excel leap day 1900-02-29.');
    const epoch = Date.UTC(since1904 ? 1904 : 1899,since1904 ? 0 : 11,since1904 ? 1 : 31);
    const serial = value - (!since1904 && value >= 61 ? 1 : 0);
    const iso = new Date(epoch + Math.round(serial * 86400000)).toISOString();
    return value % 1 === 0 ? iso.slice(0,10) : iso.slice(0,23);
  }
  const dateKeys = /^(timestamp|datetime|utctimestamp|timeperiodstart|ts|t|date|tradingdate|tradedate|tradingsession|traddt|businessdate|bizdt|sessionopen|sessionclose)$/;
  const timeKeys = /^(time|tradetime|barstarttime)$/;
  const tables = [];
  let cells = 0, slots = 0, textUnits = 0, rowCount = 0, sheetCount = 0;
  for (const el of elements(book,'sheet')) {
    const attrs = attributes(el.tag);
    const idKey = Object.keys(attrs).find(k => k.endsWith(':id'));
    const rel = relationships.get(attrs[idKey]);
    if (!rel) reject('missing worksheet relationship.');
    if (rel.type !== 'worksheet') continue;
    if (++sheetCount > 128) reject('split workbooks with more than 128 worksheets.');
    const rows = [], kinds = [];
    const sheet = await xml(rel.path);
    for (const row of elements(sheet,'row')) {
      if (++rowCount > 150128) reject('split workbooks with over 150,000 data rows.');
      const values = [];
      for (const cell of elements(row.body,'c')) {
        if (++cells > 1000000) reject('split workbooks with over one million cells.');
        const a = attributes(cell.tag);
        let index = values.length;
        if (a.r) {
          const ref = /^([A-Z]{1,3})[1-9]\d*$/i.exec(a.r);
          if (!ref) reject('invalid worksheet cell reference.');
          index = 0;
          for (const ch of ref[1].toUpperCase()) index = index * 26 + ch.charCodeAt(0) - 64;
          index--;
        }
        if (index > 511) reject('split worksheets wider than 512 columns.');
        const v = elements(cell.body,'v').next().value?.body;
        let value = '';
        if (a.t === 'inlineStr') value = cellText(cell.body);
        else if (v != null && v !== '') {
          if (a.t === 's') {
            if (!/^\d+$/.test(v) || strings[Number(v)] === undefined) reject('invalid shared string index.');
            value = strings[Number(v)];
          } else if (!a.t || a.t === 'n') value = Number(v);
          else value = unescape(v);
        }
        if (typeof value === 'string' && (textUnits += value.length) > 16 * 1024 * 1024)
          reject('expanded worksheet text exceeds 16 Mi characters.');
        values[index] = kinds[index] ? excelDate(value,kinds[index]) : value;
      }
      if (!values.some(v => v !== '')) continue;
      if ((slots += values.length) > 1000000) reject('split worksheets with over one million cell positions.');
      if (!kinds.length) values.forEach((v,i) => {
        const key = String(v).toLowerCase().replace(/[^a-z0-9]/g,'');
        if (dateKeys.test(key)) kinds[i] = 'date';
        if (timeKeys.test(key)) kinds[i] = 'clock';
      });
      rows.push(Array.from(values));
    }
    if (rows.length) tables.push({name:attrs.name, rows});
  }
  return tables;
}
export { workbookTables };
