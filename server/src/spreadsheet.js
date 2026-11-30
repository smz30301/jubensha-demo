import { inflateRawSync } from 'node:zlib';
import { TextDecoder } from 'node:util';

// 轻量电子表格读写：只依赖 Node 自带模块，避免为一次导入引入完整表格库。
// 读取支持 .xlsx（ZIP + XML）和 .csv/.tsv；导出仅用于生成导入模板。

const MAX_UNCOMPRESSED_ENTRY = 20 * 1024 * 1024;
const MAX_CELL_LENGTH = 20000;

const utf8 = new TextDecoder('utf-8', { fatal: true });
let gb18030 = null;
try {
  gb18030 = new TextDecoder('gb18030');
} catch {
  // 精简 ICU 的 Node 构建没有 GB18030；此时只接受 UTF-8 CSV。
}

function swap16(buffer) {
  const copy = Buffer.from(buffer);
  for (let i = 0; i + 1 < copy.length; i += 2) {
    const byte = copy[i];
    copy[i] = copy[i + 1];
    copy[i + 1] = byte;
  }
  return copy;
}

export function decodeText(buffer) {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(buffer.subarray(2));
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    return new TextDecoder('utf-16le').decode(swap16(buffer.subarray(2)));
  }
  const bytes = buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf ? buffer.subarray(3) : buffer;
  try {
    return utf8.decode(bytes);
  } catch {
    // 中文 Excel 另存 CSV 时常是 GBK/GB18030。
    if (!gb18030) throw new Error('CSV 不是 UTF-8 编码，请在 Excel 中另存为 UTF-8 CSV 后重试');
    return gb18030.decode(bytes);
  }
}

function decodeXml(text) {
  return String(text)
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&(lt|gt|amp|quot|apos);/g, (_, name) => ({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" })[name]);
}

function attrs(tag) {
  const out = {};
  for (const match of String(tag).matchAll(/([\w:]+)\s*=\s*"([^"]*)"/g)) out[match[1]] = decodeXml(match[2]);
  return out;
}

function findEndOfCentralDirectory(buffer) {
  const start = Math.max(0, buffer.length - 65557);
  for (let offset = buffer.length - 22; offset >= start; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) return offset;
  }
  return -1;
}

export function unzip(buffer) {
  const eocd = findEndOfCentralDirectory(buffer);
  if (eocd < 0) throw new Error('文件不是有效的 xlsx（ZIP 结构缺失）');
  const count = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  const files = new Map();
  let totalSize = 0;
  for (let index = 0; index < count; index += 1) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error('xlsx 压缩目录损坏');
    }
    const method = buffer.readUInt16LE(offset + 10);
    const compressed = buffer.readUInt32LE(offset + 20);
    const uncompressed = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);
    offset += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith('/')) continue;
    if (compressed === 0xffffffff || uncompressed === 0xffffffff) throw new Error('暂不支持 ZIP64 格式的 xlsx');
    if (uncompressed > MAX_UNCOMPRESSED_ENTRY) throw new Error('xlsx 内单个文件过大');
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error('xlsx 本地文件头损坏');
    }
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + localNameLength + localExtraLength;
    const data = buffer.subarray(start, start + compressed);
    const content = method === 0 ? Buffer.from(data) : inflateRawSync(data, { maxOutputLength: MAX_UNCOMPRESSED_ENTRY });
    totalSize += content.length;
    if (totalSize > MAX_UNCOMPRESSED_ENTRY * 4) throw new Error('xlsx 解压后内容过大，请精简表格');
    files.set(name, content);
  }
  return files;
}

function resolveTarget(target) {
  let value = String(target || '');
  if (value.startsWith('/')) return value.slice(1);
  if (value.startsWith('xl/')) return value;
  const parts = `xl/${value}`.split('/');
  const out = [];
  for (const part of parts) {
    if (part === '..') out.pop();
    else if (part !== '.' && part !== '') out.push(part);
  }
  return out.join('/');
}

function loadSharedStrings(files) {
  const xml = files.get('xl/sharedStrings.xml')?.toString('utf8');
  if (!xml) return [];
  return [...xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((match) => {
    const body = match[1].replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
    return [...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((item) => decodeXml(item[1])).join('').slice(0, MAX_CELL_LENGTH);
  });
}

function columnIndex(ref) {
  const letters = /^([A-Z]+)/i.exec(String(ref || ''))?.[1]?.toUpperCase();
  if (!letters) return null;
  let index = 0;
  for (const letter of letters) index = index * 26 + (letter.charCodeAt(0) - 64);
  return index - 1;
}

function parseSheetXml(xml, shared) {
  const rows = [];
  for (const rowMatch of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
    const rowAttrs = attrs(`<row ${rowMatch[1]}>`);
    const rowNumber = Number(rowAttrs.r) || rows.length + 1;
    const cells = [];
    for (const cellMatch of rowMatch[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const cellAttrs = attrs(`<c ${cellMatch[1]}>`);
      const body = cellMatch[2] || '';
      const type = cellAttrs.t;
      const value = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? '';
      let text = '';
      if (type === 's') {
        const index = Number(value);
        text = Number.isInteger(index) ? shared[index] ?? '' : '';
      } else if (type === 'inlineStr') {
        text = [...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((item) => decodeXml(item[1])).join('');
      } else if (type === 'b') {
        text = value === '1' ? '是' : '否';
      } else if (type === 'e') {
        text = '';
      } else if (type === 'str') {
        text = decodeXml(value);
      } else {
        text = value === '' ? '' : decodeXml(value);
      }
      const index = cellAttrs.r ? columnIndex(cellAttrs.r) : cells.length;
      if (index == null) continue;
      cells[index] = String(text).slice(0, MAX_CELL_LENGTH);
    }
    rows[rowNumber - 1] = cells;
  }
  for (let index = 0; index < rows.length; index += 1) if (!rows[index]) rows[index] = [];
  return rows;
}

export function parseXlsx(buffer) {
  const files = unzip(buffer);
  const workbook = files.get('xl/workbook.xml')?.toString('utf8');
  if (!workbook) throw new Error('xlsx 缺少工作簿信息（workbook.xml）');
  const rels = files.get('xl/_rels/workbook.xml.rels')?.toString('utf8') || '';
  const relationships = new Map();
  for (const match of rels.matchAll(/<Relationship\b[^>]*\/?>/g)) {
    const item = attrs(match[0]);
    if (item.Id && item.Target) relationships.set(item.Id, { target: item.Target, type: item.Type || '' });
  }
  const shared = loadSharedStrings(files);
  const sheets = [];
  let order = 0;
  for (const match of workbook.matchAll(/<sheet\b[^>]*\/?>/g)) {
    const item = attrs(match[0]);
    if (!item.name) continue;
    order += 1;
    const relation = relationships.get(item['r:id']);
    const target = relation && /worksheet/i.test(relation.type || '')
      ? resolveTarget(relation.target)
      : `xl/worksheets/sheet${order}.xml`;
    const xml = files.get(target)?.toString('utf8');
    if (!xml) continue;
    sheets.push({ name: item.name, rows: parseSheetXml(xml, shared) });
  }
  if (!sheets.length) {
    // 有些工具不写 workbook 关系，退回到按文件名排序的工作表。
    const names = [...files.keys()].filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    for (const [index, name] of names.entries()) {
      sheets.push({ name: `Sheet${index + 1}`, rows: parseSheetXml(files.get(name).toString('utf8'), shared) });
    }
  }
  if (!sheets.length) throw new Error('xlsx 中没有可读取的工作表');
  return sheets;
}

function detectDelimiter(text) {
  const firstLine = text.split(/\r?\n/).find((line) => line.trim()) || '';
  const counts = { ',': 0, '\t': 0, ';': 0 };
  let quoted = false;
  for (const char of firstLine) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && char in counts) counts[char] += 1;
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
}

export function parseCsv(text) {
  const source = String(text).replace(/^\uFEFF/, '');
  // Excel 的“CSV UTF-8”有时会在最前面写 sep=, 指定分隔符。
  const separator = /^sep=(.)\r?\n/i.exec(source);
  const body = separator ? source.slice(separator[0].length) : source;
  const delimiter = separator ? separator[1] : detectDelimiter(body);
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    if (quoted) {
      if (char === '"') {
        if (body[index + 1] === '"') {
          field += '"';
          index += 1;
        } else quoted = false;
      } else field += char;
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === delimiter) {
      row.push(field);
      field = '';
    } else if (char === '\r' || char === '\n') {
      if (char === '\r' && body[index + 1] === '\n') index += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += char;
    }
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows
    .map((line) => line.map((cell) => String(cell).replace(/\u0000/g, '').slice(0, MAX_CELL_LENGTH)))
    .filter((line) => line.some((cell) => cell.trim() !== ''));
}

export function readWorkbook(buffer, filename = '') {
  const lower = String(filename).toLowerCase();
  if (buffer.length >= 1024 * 1024 * 12) throw new Error('文件超过 12 MB，请拆分后导入');
  if (buffer.length < 4) throw new Error('文件是空的');
  if (buffer[0] === 0x50 && buffer[1] === 0x4b) {
    return { format: 'xlsx', sheets: parseXlsx(buffer) };
  }
  if (buffer[0] === 0xd0 && buffer[1] === 0xcf && buffer[2] === 0x11 && buffer[3] === 0xe0 || lower.endsWith('.xls')) {
    throw new Error('不支持旧版 .xls，请在 Excel 中另存为 .xlsx 或 .csv 后再上传');
  }
  const text = decodeText(buffer);
  if (!text.trim()) throw new Error('文件是空的');
  return { format: 'csv', sheets: [{ name: lower.endsWith('.tsv') ? 'TSV' : 'CSV', rows: parseCsv(text) }] };
}

/* ---------------- 模板生成（XLSX） ---------------- */

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[index] = value;
  }
  return table;
})();

function crc32(buffer) {
  let crc = -1;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ -1) >>> 0;
}

function zipStore(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content] of files) {
    const nameBytes = Buffer.from(name, 'utf8');
    const data = Buffer.from(content, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(0, 10);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBytes, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(0, 12);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + data.length;
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, ...centrals, end]);
}

function escapeXml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function cellRef(column, row) {
  let value = column + 1;
  let letters = '';
  while (value > 0) {
    const remainder = (value - 1) % 26;
    letters = String.fromCharCode(65 + remainder) + letters;
    value = Math.floor((value - 1) / 26);
  }
  return `${letters}${row}`;
}

function sheetXml(rows) {
  const body = rows
    .map((row, rowIndex) => {
      const cells = row
        .map((cell, columnIndex) => {
          const text = cell == null ? '' : String(cell);
          if (text === '') return '';
          return `<c r="${cellRef(columnIndex, rowIndex + 1)}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`;
        })
        .join('');
      return `<row r="${rowIndex + 1}">${cells}</row>`;
    })
    .join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`;
}

export function buildWorkbook(sheets) {
  if (!Array.isArray(sheets) || !sheets.length) throw new Error('模板至少需要一个工作表');
  const names = sheets.map((sheet, index) => String(sheet.name || `Sheet${index + 1}`).slice(0, 31));
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`;
  const rootRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>';
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((_, index) => `<sheet name="${escapeXml(names[index])}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('')}</sheets></workbook>`;
  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join('')}</Relationships>`;
  const files = [
    ['[Content_Types].xml', contentTypes],
    ['_rels/.rels', rootRels],
    ['xl/workbook.xml', workbook],
    ['xl/_rels/workbook.xml.rels', workbookRels],
    ...sheets.map((sheet, index) => [`xl/worksheets/sheet${index + 1}.xml`, sheetXml(sheet.rows || [])]),
  ];
  return zipStore(files);
}
