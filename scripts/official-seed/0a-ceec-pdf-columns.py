import pdfplumber, re, collections, json
pdf = pdfplumber.open('/tmp/src-lists/ceec.pdf')
start=64
lines_all=[]
for i in range(start, len(pdf.pages)):
    p=pdf.pages[i]
    t=p.extract_text() or ''
    if '附錄' in t and i>start+10 and 'Numbers' in t: break
    ws=[w for w in p.extract_words() if 60<w['top']<p.height-50]
    c=collections.Counter(round(w['x0']/4)*4 for w in ws)
    starts=sorted(x for x,_ in c.most_common(3))
    bounds=[0]+[s-3 for s in starts[1:]]+[p.width]
    for k in range(3):
        crop=p.crop((bounds[k],60,bounds[k+1],p.height-50))
        txt=crop.extract_text() or ''
        for ln in txt.split('\n'):
            lines_all.append((i,ln.strip()))
print(len(lines_all))
json.dump(lines_all,open('/tmp/src-lists/ceec_lines.json','w'),ensure_ascii=False)
for x in lines_all[:40]: print(x)
