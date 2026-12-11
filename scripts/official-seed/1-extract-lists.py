import json, re
P=open('/tmp/src-lists/moe_paras.txt').read().split('\n')
i=[k for k,p in enumerate(P) if p.startswith('附錄五：參考字彙表')][-1]
t1=[k for k in range(i,len(P)) if P[k].startswith('表一')][0]
t2=[k for k in range(i,len(P)) if P[k].startswith('表二')][0]
end=[k for k in range(t2,len(P)) if P[k].startswith('表三')][0]
def items(a,b):
    out=[]
    for p in P[a+1:b]:
        if re.fullmatch(r'[A-Z]-',p.strip()) or not p.strip(): continue
        # split on commas not inside parentheses
        depth=0;cur=''
        for ch in p:
            if ch=='(': depth+=1
            if ch==')': depth-=1
            if ch==',' and depth==0: out.append(cur.strip()); cur=''
            else: cur+=ch
        if cur.strip(): out.append(cur.strip())
    return [x for x in out if x]
def head(x):
    x=re.sub(r'\s*\(.*?\)\s*','',x).strip()
    if '/' in x: x=x.split('/')[0].strip()
    return x
moe1=[head(x) for x in items(t1,t2)]
moe2=[head(x) for x in items(t2,end)]
print('moe',len(moe1),len(moe2))
ceec=json.load(open('/tmp/src-lists/ceec.json'))
POSMAP={'n':'noun','v':'verb','adj':'adj','adv':'adv','prep':'prep','conj':'conj','pron':'pron','art':'other','aux':'verb','int':'interj','interj':'interj','det':'other','num':'other'}
rows=[]  # (word, pos_hint, level)
FIX={'sportsman/sportswoma n':'sportsman/sportswoman','neither adj./adv./pron./':'neither'}
for w,pos,lv in ceec:
    w=FIX.get(w,w); w=re.sub(r'/\s+','/',w)
    if w=='neither': pos='adj./adv./pron./conj.'
    poss=pos.split('/')
    base=[p.strip('.') for p in poss if not p.startswith('(')]
    der=[p.strip('().') for p in poss if p.startswith('(')]
    w=re.sub(r'\s*\((?:[a-z]+,\s*)+[a-z]+\)','',w).strip()   # you (your, yours...)
    m=re.match(r'^([A-Za-z\- ]+)\(([a-z]+)\)(.*)$',w)
    variants=[v.strip() for v in w.split('/')] if not m else None
    if m:  # achieve(ment) or wood(s) or advertise(ment)/ad
        stem=m[1]; suf=m[2]; rest=m[3]
        if suf=='s': rows.append((stem.strip(),base[0] if base else 'n',lv))
        else:
            rows.append((stem.strip(),base[0] if base else 'v',lv))
            joined=suf if len(suf)>4 and suf.startswith(stem[:3]) else stem+suf
            if stem.endswith('e') and suf in ('ion','ation'): joined=stem[:-1]+suf
            rows.append((joined.strip(),der[0] if der else 'n',lv))
        if rest.startswith('/'): 
            for v in rest[1:].split('/'): rows.append((v.strip(),der[0] if der else 'n',lv))
    else:
        for v in variants:
            if v in ('am','pm','AM','PM') and len(variants)>1: continue
            rows.append((v,base[0] if base else 'n',lv))
rows=[(w.replace('’',"'"),p,l) for w,p,l in rows]
moe1=[w.replace('’',"'") for w in moe1]; moe2=[w.replace('’',"'") for w in moe2]
print('ceec rows',len(rows))
# manual check of odd ones
odd=[r for r in rows if not re.fullmatch(r"[A-Za-z][A-Za-z.' \-]*",r[0])]
print('odd',odd[:40])
json.dump({'moe1':moe1,'moe2':moe2,'ceec':rows},open('/home/claude/wordlists/lists.json','w'),ensure_ascii=False)
allw={}
for w in moe1+moe2: allw.setdefault(w.lower(),w)
for w,_,_ in rows: allw.setdefault(w.lower(),w)
print('unique',len(allw))
