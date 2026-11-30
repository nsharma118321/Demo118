"""Exercise the Worker's XLSX reader with a freshly compressed multi-sheet workbook."""
import io
import json
import subprocess
import sys
import zipfile
from pathlib import Path

checkout = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else Path(__file__).resolve().parents[1]
runner = """
import { workbookTables } from './worker/workbook.js';
const parts = [];
for await (const part of process.stdin) parts.push(part);
console.log(JSON.stringify(await workbookTables(new Uint8Array(Buffer.concat(parts)))));
"""

for since_1904 in [False, True]:
    content = io.BytesIO()
    with zipfile.ZipFile(content, "w", zipfile.ZIP_DEFLATED) as bundle:
        bundle.writestr("xl/workbook.xml",
            f'<workbook xmlns:r="relations"><workbookPr date1904="{int(since_1904)}"/>'
            '<sheets><sheet name="RELIANCE" r:id="p"/><sheet name="TCS" r:id="q"/></sheets></workbook>')
        rel = '<Relationship Id="{}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/{}" Target="{}"/>'
        bundle.writestr("xl/_rels/workbook.xml.rels", '<Relationships>' +
            rel.format('p','worksheet','worksheets/sheet1.xml') +
            rel.format('q','worksheet','/xl/worksheets/sheet2.xml') +
            rel.format('s','sharedStrings','sharedStrings.xml') + '</Relationships>')
        bundle.writestr("xl/sharedStrings.xml", '<sst><si><r><t>Da</t></r><r><t>te</t></r></si></sst>')
        sheet = ('<worksheet><sheetData><row><c r="A1" t="s"><v>0</v></c>'
                 '<c r="B1" t="inlineStr"><is><t>Time</t></is></c>'
                 '<c r="D1" t="inlineStr"><is><t>Close</t></is></c></row>'
                 '<row><c r="A2"><v>45000</v></c><c r="B2"><v>0.5</v></c>'
                 '<c r="D2"><f>1+2</f><v>3</v></c></row></sheetData></worksheet>')
        for n in (1, 2):
            bundle.writestr(f"xl/worksheets/sheet{n}.xml", sheet)
    process = subprocess.run(["node","--input-type=module","-e",runner], input=content.getvalue(),
                             cwd=checkout, stdout=subprocess.PIPE, check=True)
    tables = json.loads(process.stdout)
    assert [table["name"] for table in tables] == ["RELIANCE", "TCS"]
    for table in tables:
        assert table["rows"] == [["Date", "Time", None, "Close"],
                                 ["2027-03-16" if since_1904 else "2023-03-15", "12:00:00.000", None, 3]]
print("Excel parsing passed for both date systems, two sheets, sparse cells, rich text and cached formulas.")
