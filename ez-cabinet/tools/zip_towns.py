#!/usr/bin/env python3
"""Regenerate EZ.ZIP_TOWN (src/js/core.js) from the Census ZCTA-to-Place relationship file.

Usage: python3 -I ez-cabinet/tools/zip_towns.py PATH/tab20_zcta520_place20_natl.txt
Source: https://www2.census.gov/geo/docs/maps-data/data/rel2020/zcta520/tab20_zcta520_place20_natl.txt
The file is not committed. FRANKLIN_ZIPS and TOWNS are read from core.js, so the table cannot drift from them.

Rule, in order:
 (a) a town other than Columbus owns every ZIP whose part of the town is at least 20% of the town's land area;
 (b) otherwise a ZIP goes to the place with the largest land share of that ZIP, if that place is a town;
 (c) otherwise null (no town).
"""
import csv, os, re, sys

CORE = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src', 'js', 'core.js')


def main(path):
    src = open(CORE, encoding='utf-8').read()
    towns = re.findall(r"'([^']+)'", re.search(r'var TOWNS = \[(.*?)\];', src, re.S).group(1))
    zips = re.findall(r"'(\d{5})'", re.search(r'var FRANKLIN_ZIPS = \[(.*?)\];', src, re.S).group(1))
    rows = []     # (zip, place name, land part, land area of the whole place) for Ohio places inside Franklin ZCTAs
    with open(path, encoding='utf-8-sig', newline='') as f:
        for r in csv.DictReader(f, delimiter='|'):
            if r['GEOID_PLACE_20'].startswith('39') and r['GEOID_ZCTA5_20'] in zips:
                name = re.sub(r' (city|village|CDP)$', '', r['NAMELSAD_PLACE_20'])
                rows.append((r['GEOID_ZCTA5_20'], name, int(r['AREALAND_PART']), int(r['AREALAND_PLACE_20'])))
    out = {}
    for z in zips:
        mine = [r for r in rows if r[0] == z]
        main = sorted((part / whole, n) for _, n, part, whole in mine if n in towns and n != 'Columbus' and part / whole >= 0.2)
        if main:
            out[z] = main[-1][1]
            continue
        best = max(mine, key=lambda r: r[2], default=None)
        out[z] = best[1] if best and best[1] in towns else None
    for z in zips:
        print("    '%s': %s," % (z, "'%s'" % out[z] if out[z] else 'null'))


if __name__ == '__main__':
    main(sys.argv[1])
