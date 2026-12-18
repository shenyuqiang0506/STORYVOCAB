"""Build an unpublished reading draft from PLOS JATS XML. Requires Python 3."""
import argparse
import datetime
import json
from pathlib import Path
import re
import subprocess
import xml.etree.ElementTree as ET


JOURNALS = {
    'pbio': 'plosbiology', 'pmed': 'plosmedicine', 'pclm': 'climate',
    'pdig': 'digitalhealth', 'pgph': 'globalpublichealth', 'pmen': 'mentalhealth',
    'pone': 'plosone', 'pgen': 'plosgenetics', 'pwat': 'water', 'pcsy': 'complexsystems',
}
LIMIT = 4_000_000
LICENSE = 'https://creativecommons.org/licenses/by/4.0/'


def content(element):
    return ' '.join(''.join(element.itertext()).split())


def extract(xml, doi, count):
    if len(xml) > LIMIT or b'<!ENTITY' in xml:
        raise ValueError('Unsupported XML')
    root = ET.fromstring(xml)
    meta = root.find('front/article-meta')
    if meta is None or meta.findtext('article-id[@pub-id-type="doi"]') != doi:
        raise ValueError('PLOS DOI mismatch')
    license_tag = meta.find('permissions/license')
    href = license_tag.get('{http://www.w3.org/1999/xlink}href', '') if license_tag is not None else ''
    if href.replace('http://', 'https://', 1) != LICENSE:
        raise ValueError('Review needed: missing or unsupported licence')
    authors = []
    for author in meta.findall('contrib-group/contrib[@contrib-type="author"]'):
        name = author.find('name')
        if name is None:
            raise ValueError('Review needed: group author')
        authors.append(' '.join(name.findtext(key) or '' for key in ('given-names', 'surname', 'suffix')).strip())
    if not authors or not all(authors):
        raise ValueError('Missing byline')
    pub = meta.find('pub-date[@pub-type="epub"]')
    date = datetime.date(*(int(pub.findtext(k)) for k in ['year', 'month', 'day']))
    body = root.find('body')
    paragraphs = []
    for p in (body.findall('p') or body.findall('sec/p'))[:count]:
        if any(p.find('.//' + tag) is not None for tag in ('fig', 'table-wrap', 'inline-formula', 'disp-formula')):
            raise ValueError('Review needed: paragraph contains non-text material')
        for x in p.iter('xref'):
            if x.get('ref-type') != 'bibr':
                raise ValueError('Review needed: embedded cross-reference')
            x.text = ''
        text = re.sub(r'\s*\[[,–\s-]*\]', '', content(p))
        paragraphs.append(re.sub(r' +([.,?!;:])', r'\1', text))
    if len(paragraphs) != count or not all(paragraphs):
        raise ValueError('Insufficient paragraphs')
    source = dict(publication=root.findtext('front/journal-meta/journal-title-group/journal-title'),
                  date=date.isoformat(), original_title=content(meta.find('title-group/article-title')),
                  authors=authors, url='https://doi.org/' + doi, license=LICENSE,
                  copyright='© ' + meta.findtext('permissions/copyright-year') + ' ' +
                            meta.findtext('permissions/copyright-holder'),
                  changes='英文原刊节选，省略参考文献编号。中文标题、导读和词义由词境添加。')
    return dict(id=doi.split('journal.')[1].replace('.', '-'), title='', topic='', focus='', guide='',
                source=source, word_count=len(re.findall(r"[a-zA-Z]+(?:[’'-][a-zA-Z]+)*", ' '.join(paragraphs))),
                en_paragraphs=paragraphs, vocabulary=[])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('doi')
    parser.add_argument('--xml', type=Path, help='Read a previously downloaded XML file instead')
    parser.add_argument('--paragraphs', type=int, choices=range(1, 11), default=3)
    args = parser.parse_args()
    match = re.fullmatch(r'10\.1371/journal\.([a-z]+)\.\d+', args.doi)
    if not match or match[1] not in JOURNALS:
        parser.error('Expected a supported PLOS DOI')
    if args.xml:
        with args.xml.open('rb') as file:
            data = file.read(LIMIT + 1)
    else:
        url = 'https://journals.plos.org/' + JOURNALS[match[1]] + '/article/file?id=' + args.doi + '&type=manuscript'
        data = subprocess.check_output(['curl', '--proto', '=https', '--max-time', '30', '--max-filesize',
                                        str(LIMIT), '--compressed', '-fsSL', url])
    print(json.dumps(extract(data, args.doi, args.paragraphs), ensure_ascii=False, indent=2))
