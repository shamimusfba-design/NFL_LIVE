#!/usr/bin/env python3
r"""Makes the empty company report formats in public/report-formats from the factory's own Excel reports.

    python3 -I tools/make-report-formats.py <folder with the three December'26 reports>

The app fills these formats (src/services/companyReports.ts). They keep the look, formulas and charts of the
factory's files. Every figure, buyer, style and name is taken out, because this repository is public.
Needs openpyxl. Run it again only when the factory changes a report.
"""
import json
import os
import re
import sys
import zipfile
from xml.sax.saxutils import escape, unescape

import openpyxl
import openpyxl.reader.excel as reader
from openpyxl.utils import column_index_from_string, coordinate_to_tuple

reader.find_images = lambda archive, path: ([], [])  # charts are copied as they are, not read by openpyxl

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'public', 'report-formats')
DEFECTS_FROM, DEFECTS_TO = 'C', 'Y'

# Per report: file name, then per page: key, sheet to copy, charts to leave out (old ones hidden behind the visible one)
REPORTS = {
    'inspection': ("Daily End Line Inspection Report, December'26.xlsx", {
        'day': ('23.12.26', []), 'summary': ('Total Summary', []), 'yearly': ('Yearly End-Line Inspection', [])}),
    'oql': ("Daily End-line (OQL) Audit Report December'26.xlsx", {
        'day': ('21.12.26', []), 'summary': ('Summary', []), 'yearly': ('Yearly End-Line OQL Audit Repor', []),
        'factory': ('Factory', ['Chart 2', 'Chart 3']), 'sewing1': ('Sewing-1', ['Chart 2', 'Chart 3']),
        'sewing2': ('Sewing-2', ['Chart 2', 'Chart 3']), 'sewing3': ('Sewing-3', ['Chart 2', 'Chart 3'])}),
    'audit': ("Daily End-Line Audit Report, December'26.xlsx", {'day': ('23.12.26', []), 'summary': ('Summary', [])}),
}


def attrs(text):
    return {k: unescape(v, {'&quot;': '"'}) for k, v in re.findall(r'([\w:]+)="([^"]*)"', text)}


def rels(archive, part):
    folder, name = os.path.split(part)
    path = f'{folder}/_rels/{name}.rels'
    if path not in archive.namelist():
        return {}
    found = [attrs(r) for r in re.findall(r'<Relationship ([^>]*)/>', archive.read(path).decode())]
    return {r['Id']: (r['Type'].rsplit('/', 1)[-1], os.path.normpath(f"{folder}/{r['Target']}") if not r['Target'].startswith('/') else r['Target'][1:]) for r in found}


def kept(report, page, ref, value):
    """The text or number a cell keeps in the empty format, or None."""
    row, col = coordinate_to_tuple(ref)
    at = lambda first, last: column_index_from_string(first) <= col <= column_index_from_string(last)
    if page in ('factory', 'sewing1', 'sewing2', 'sewing3'):
        return None
    if isinstance(value, str) and ('rajeshbheda' in value or '#REF' in value):
        return None
    if at('BP', 'BR'):  # a helper table nothing reads, with errors in it
        return None
    if isinstance(value, str) and re.match(r'\s*prepared by', value, re.I):
        return re.split(r'-', value)[0] + '-'
    if report == 'audit':
        return None if row > 3 and (at('C', 'D') or at('P', 'Q')) else value if isinstance(value, str) else None
    if isinstance(value, str):
        value = value.replace('Sub Tota5', 'Sub Total')
        # Below the signatures only the tables' headings stay. The app writes the tables that feed the charts.
        return value if row <= 91 or value.startswith('Sewing-0') or (page, row) == ('day', 94) and not at('F', 'F') and not at('Z', 'Z') else None
    return 0.00001 if page == 'day' and at('AC', 'AC') and value else None


def page_xml(archive, part, report, page, sheet):
    xml = archive.read(part).decode()
    formulas = {c.coordinate: c.value for row in sheet.iter_rows() for c in row}

    def cell(match):
        a = attrs(match.group(1))
        ref, style = a['r'], a.get('s', '0')
        value = formulas.get(ref)
        head = f'<c r="{ref}" s="{style}"'
        if coordinate_to_tuple(ref)[1] >= column_index_from_string('BP'):
            return ''
        if isinstance(value, str) and value.startswith('='):
            formula = value[1:]
            if page in ('factory', 'sewing1', 'sewing2', 'sewing3') or '#REF' in formula:
                return f'{head}/>'
            # Months without figures, and a last hour nobody typed, stay empty instead of showing #DIV/0!
            if page == 'yearly' and '/' in formula or report == 'audit' and ref == 'H71' or 'AVERAGE' in formula:
                formula = f'IFERROR({formula},"")'
            if report == 'audit' and ref == 'N71':  # the factory's file adds up the three averages
                formula = 'IFERROR(AVERAGE(N4:N27,N29:N46,N48:N69),"")'
            # A sum over the day sheets: the app writes it for the days in the file
            if len(re.findall(r"'\d\d\.\d\d\.\d\d'!", formula)) > 1:
                formula = '#DAYS'
            return f'{head}><f>{escape(formula)}</f></c>'
        value = kept(report, page, ref, value) if value is not None else None
        if value is None:
            return f'{head}/>'
        if isinstance(value, str):
            return f'{head} t="inlineStr"><is><t xml:space="preserve">{escape(value)}</t></is></c>'
        return f'{head}><v>{value}</v></c>'

    xml = re.sub(r'<c ([^>]*?)(?:/>|>.*?</c>)', cell, xml, flags=re.S)
    xml = re.sub(r'<(hyperlinks|autoFilter|sortState|extLst)\b[^>]*?(?:/>|>.*?</\1>)', '', xml, flags=re.S)
    xml = re.sub(r'(<pageSetup[^>]*?) r:id="[^"]*"', r'\1', xml)
    xml = re.sub(r'<drawing r:id="[^"]*"/>', '<drawing r:id="rId1"/>', xml)
    xml = re.sub(r' (?:tabSelected|xr:uid|codeName|filterMode)="[^"]*"', '', xml)
    return xml


def make(folder, report):
    name, pages = REPORTS[report]
    source = os.path.join(folder, name)
    book = openpyxl.load_workbook(source)
    parts, prints = {}, {}
    with zipfile.ZipFile(source) as archive:
        listed = {attrs(s)['name']: attrs(s)['r:id'] for s in re.findall(r'<sheet ([^>]*)/>', archive.read('xl/workbook.xml').decode())}
        targets = rels(archive, 'xl/workbook.xml')
        parts['styles.xml'] = archive.read('xl/styles.xml')
        parts['theme.xml'] = archive.read('xl/theme/theme1.xml')
        for page, (title, hidden) in pages.items():
            part = targets[listed[title]][1]
            prints[page] = book[title].print_area.split('!')[-1]
            parts[f'{page}/sheet.xml'] = page_xml(archive, part, report, page, book[title])
            drawing = next((t for kind, t in rels(archive, part).values() if kind == 'drawing'), None)
            if not drawing:
                continue
            xml, links, number = archive.read(drawing).decode(), rels(archive, drawing), 0
            for anchor in re.findall(r'<xdr:twoCellAnchor\b.*?</xdr:twoCellAnchor>', xml, re.S):
                chart_id = re.search(r'<c:chart [^>]*r:id="([^"]+)"', anchor)
                if not chart_id:
                    continue
                if re.search(r'<xdr:cNvPr [^>]*name="([^"]*)"', anchor).group(1) in hidden:
                    xml = xml.replace(anchor, '')
                    continue
                number += 1
                xml = xml.replace(anchor, anchor.replace(f'r:id="{chart_id.group(1)}"', f'r:id="rId{number}"'))
                path = links[chart_id.group(1)][1]
                chart = archive.read(path).decode()
                chart = re.sub(r'<c:pt idx=.*?</c:pt>', '', chart, flags=re.S)
                chart = re.sub(r'<c:printSettings>.*?</c:printSettings>', '', chart, flags=re.S)
                # The sheet's name is written by the app
                chart = re.sub(r"<c:f>(?:'[^']*'|\w+)!", lambda m: '<c:f>{SUMMARY}!' if page == 'factory' and 'Summary' in m.group(0) else '<c:f>{SHEET}!', chart)
                chart = chart.replace('$I$163:$I$184', '$I$163:$I$185')
                shapes = next((t for kind, t in rels(archive, path).values() if kind == 'chartUserShapes'), None)
                if shapes:
                    chart = re.sub(r'<c:userShapes r:id="[^"]*"/>', '<c:userShapes r:id="rId1"/>', chart)
                    parts[f'{page}/shapes{number}.xml'] = archive.read(shapes)
                parts[f'{page}/chart{number}.xml'] = chart
            parts[f'{page}/drawing.xml'] = xml
    parts['print.json'] = json.dumps(prints)
    os.makedirs(OUT, exist_ok=True)
    with zipfile.ZipFile(os.path.join(OUT, f'{report}.zip'), 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as out:
        for path, content in sorted(parts.items()):
            info = zipfile.ZipInfo(path, (2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            out.writestr(info, content)
    print(report, len(parts), 'parts', os.path.getsize(os.path.join(OUT, f'{report}.zip')), 'bytes')


if __name__ == '__main__':
    for key in REPORTS:
        make(sys.argv[1], key)
