import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { buildWorkbook, parseCsv, readWorkbook } from '../src/spreadsheet.js';

const TABLE = (() => {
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
  for (const byte of buffer) crc = TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ -1) >>> 0;
}

// 独立于生产写入器构造 xlsx：deflate 压缩 + sharedStrings。
// 用来验证从真实 Excel 常见结构读取，而不是只验证自家模板。
function realXlsx(files) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of files) {
    const nameBytes = Buffer.from(name);
    const raw = Buffer.from(content);
    const body = deflateRawSync(raw);
    const crc = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    chunks.push(local, nameBytes, body);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(body.length, 20);
    entry.writeUInt32LE(raw.length, 24);
    entry.writeUInt16LE(nameBytes.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, nameBytes);
    offset += local.length + nameBytes.length + body.length;
  }
  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, ...central, end]);
}

test('CSV：BOM、引号、逗号和换行都能正确读取', () => {
  const rows = parseCsv('\uFEFF剧本名称,人数,简介\r\n"年轮, 重制版",6,"第一行\n第二行"\r\n普通本,5,');
  assert.deepEqual(rows, [
    ['剧本名称', '人数', '简介'],
    ['年轮, 重制版', '6', '第一行\n第二行'],
    ['普通本', '5', ''],
  ]);
  assert.deepEqual(parseCsv('sep=;\r\n剧本名称;人数\r\n年轮;6\r\n'), [
    ['剧本名称', '人数'],
    ['年轮', '6'],
  ]);
});

test('xlsx：读取 deflate 压缩与 sharedStrings 的表格', () => {
  const shared = ['剧本名称', '人数', '测试剧本', '6'];
  const sharedXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="4" uniqueCount="4">${shared.map((text) => `<si><t>${text}</t></si>`).join('')}</sst>`;
  const sheetXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2" t="s"><v>3</v></c></row></sheetData></worksheet>';
  const buffer = realXlsx([
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
    ['xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="剧本" sheetId="1" r:id="rId1"/></sheets></workbook>'],
    ['xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'],
    ['xl/sharedStrings.xml', sharedXml],
    ['xl/worksheets/sheet1.xml', sheetXml],
  ]);
  const workbook = readWorkbook(buffer, '真实结构.xlsx');
  assert.equal(workbook.format, 'xlsx');
  assert.equal(workbook.sheets[0].name, '剧本');
  assert.deepEqual(workbook.sheets[0].rows, [
    ['剧本名称', '人数'],
    ['测试剧本', '6'],
  ]);
});

test('模板写入后能原样读回多张工作表', () => {
  const buffer = buildWorkbook([
    { name: '开本记录', rows: [['日期', '时间'], ['2026-11-25', '19:00']] },
    { name: '玩家明细', rows: [['玩家昵称', '实收（元）'], ['玩家甲', '128']] },
  ]);
  const workbook = readWorkbook(buffer, '模板.xlsx');
  assert.deepEqual(workbook.sheets.map((sheet) => sheet.name), ['开本记录', '玩家明细']);
  assert.deepEqual(workbook.sheets[1].rows[1], ['玩家甲', '128']);
});

test('旧版 .xls 给出可操作的提示', () => {
  const buffer = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  assert.throws(() => readWorkbook(buffer, '旧表.xls'), /另存为 \.xlsx 或 \.csv/);
});
