# 產生 src/db/seed-data/official.ts：教育部 2,000 字＋大考中心高中參考詞彙表，中文由 Claude 補寫
import json, os, re
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
d=json.load(open(os.path.join(HERE, 'lists.json'), encoding='utf-8'))
old=json.load(open(os.path.join(HERE, 'old_gloss.json'), encoding='utf-8'))
CEECPOS={'n':'n','v':'v','adj':'a','adv':'d','prep':'p','conj':'c','pron':'r','art':'o','aux':'v','int':'o','interj':'o','det':'o','num':'o'}
MANUAL={'a few':'o','a little':'o','a lot':'o','actually':'d','could':'v','should':'v','good-bye':'o','hey':'o','hi':'o',
        'hard-working':'a','unhappy':'a','yummy':'a'}
NUM=set('one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety'.split())
# 舊小卡中文的詞性修正（依中文第一個意思）與大小寫同字合併（May/may、Miss/miss）
POSFIX={'bear':'n','bite':'v','boil':'v','break':'v','close':'v','comic':'n','cross':'v','dance':'v','deal':'v',
 'excuse':'n','fall':'v','far':'a','fast':'a','fat':'a','first':'a','front':'n','giant':'n','hello':'o','kind':'n',
 'key':'n','last':'a','left':'n','like':'v','loud':'a','magic':'n','middle':'n','open':'v','orange':'n','pack':'v',
 'past':'n','paste':'v','pop':'a','present':'n','pretty':'a','relative':'n','ride':'v','right':'n','rise':'v',
 'sleep':'v','smell':'v','study':'v','taste':'v','touch':'v','total':'n','that':'r','where':'d','wave':'v',
 'enough':'a','straight':'a','back':'n','below':'p','less':'a','miss':'v','may':'v','zero':'o','hundred':'o',
 'thousand':'o','million':'o'}
ZHFIX={'may':'可以；可能（May：五月）','miss':'想念；錯過（Miss：小姐）','bear':'熊；忍受','fat':'胖的；脂肪',
 'clean':'乾淨的；打掃','cook':'煮；廚師','light':'光；燈；輕的'}
ceecpos={}
for w,p,lv in d['ceec']: ceecpos.setdefault(w.lower(),p)
gl={}
for f in [os.path.join(HERE, 'glosses-new.txt')]:
    for l in open(f, encoding='utf-8'):
        l=l.strip()
        if l:
            w,c,zh=l.split('|'); gl[w.lower()]=(c,zh)
for k,zh in old.items():
    if k in gl: continue
    if k in MANUAL: c=MANUAL[k]
    elif k in NUM: c='o'
    elif k in ceecpos: c=CEECPOS.get(ceecpos[k].split('/')[0].strip('.()'),'o')
    else: c='n'
    gl[k]=(c,zh)
for k,c in POSFIX.items():
    if k in gl: gl[k]=(c,gl[k][1])
for k,zh in ZHFIX.items():
    if k in gl: gl[k]=(gl[k][0],zh)
def row(w):
    c,zh=gl[w.lower()]
    assert '|' not in zh and '\n' not in zh
    return f"{w}|{c}|{zh}"
books=[]
def uniq(ws):
    seen=set(); out=[]
    for w in ws:
        if w.lower() in seen: continue
        seen.add(w.lower()); out.append(w)
    return out
books.append(('builtin-moe-basic','elementary','國中小基本字彙（教育部 1,200 字）',uniq(d['moe1'])))
books.append(('builtin-moe-advanced','junior_high','國中進階字彙（教育部 800 字）',uniq(d['moe2'])))
for lv in range(1,7):
    books.append((f'builtin-ceec-{lv}','senior_high',f'高中參考詞彙 第 {lv} 級（大考中心）',uniq([w for w,p,l in d['ceec'] if l==lv])))
missing=[w for b in books for w in b[3] if w.lower() not in gl]
assert not missing, missing[:20]
total=sum(len(b[3]) for b in books)
uniqw=len({w.lower() for b in books for w in b[3]})
out=["// 自動產生（scripts/official-seed/2-build-seed.py），請勿手動修改。",
"// 字表來源：教育部《十二年國教課綱 英語文》附錄五 參考字彙表（2,000 字）；",
"// 大學入學考試中心《高中英文參考詞彙表》（111 學年度起適用；著作權屬大考中心基金會，非營利使用）。",
"// 中文意思與詞性由 Claude 補寫，未經人工校對。",
"import type { SeedBook, SeedData, SeedRow } from '../seed';",
"import type { PartOfSpeech } from '../../domain/catalog';",
"",
"const P: Record<string, PartOfSpeech> = { n: 'noun', v: 'verb', a: 'adj', d: 'adv', p: 'prep', c: 'conj', r: 'pron', o: 'other' };",
"const rows = (s: string): SeedRow[] =>",
"  s.split('\\n').map((l) => {",
"    const [w, p, zh] = l.split('|') as [string, string, string];",
"    return [w, P[p] ?? 'other', zh];",
"  });",
"",
"const BOOKS: [string, SeedBook['level'], string, string][] = ["]
for bid,lvl,name,ws in books:
    body='\\n'.join(row(w).replace('\\','\\\\').replace('`','\\`') for w in ws)
    out.append(f"  ['{bid}', '{lvl}', '{name}', `{body}`],")
out+=["];","",
"export const OFFICIAL_SEED: SeedData = {",
"  version: 2,",
"  label: '教育部國中小 2,000 字＋大考中心高中參考詞彙表',",
"  source: '教育部十二年國教英語文課綱附錄五參考字彙表（2,000 字）；大學入學考試中心「高中英文參考詞彙表」（111 學年度起適用，著作權屬財團法人大學入學考試中心基金會，僅供非營利使用）。中文意思與詞性由 Claude 補寫，未經人工校對。',",
"  retired_book_ids: ['builtin-elementary', 'builtin-junior', 'builtin-senior'],",
"  books: BOOKS.map(([id, level, name, body]) => ({ id, level, name, rows: rows(body) })),",
"};",""]
open(os.path.join(ROOT, 'src', 'db', 'seed-data', 'official.ts'), 'w', encoding='utf-8').write('\n'.join(out))
print('books',[(b[0],len(b[3])) for b in books],'rows',total,'unique',uniqw)
