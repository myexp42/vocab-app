import json, re, collections
lines=json.load(open('/tmp/src-lists/ceec_lines2.json'))
POS=r'(?:\(?(?:n|v|adj|adv|prep|conj|pron|art|aux|int|interj|det|num)\.?\)?)'
ent=re.compile(r'^(?P<w>.+?)\s+(?P<pos>'+POS+r'(?:/'+POS+r')*)\s+(?P<lv>[1-6])$')
out=[];buf='';bad=[]
for pg,ln in lines:
    if not ln or ln in ('依字母排序',) or re.fullmatch(r'[A-Z]',ln) or (re.fullmatch(r'\d+',ln) and not (buf and re.fullmatch(r'[1-6]',ln))) or '高中英文參考詞彙表' in ln: continue
    s=(buf+' '+ln).strip() if buf else ln
    m=ent.match(s)
    if m: out.append((m['w'],m['pos'],int(m['lv']))); buf=''
    else:
        if re.search(r'\s[1-6]$',s) or len(s)>80: bad.append(s); buf=''
        else: buf=s
print(len(out), len(bad)); print(bad[:30]); print('buf',buf)
c=collections.Counter(l for _,_,l in out); print(sorted(c.items()))
json.dump(out,open('/tmp/src-lists/ceec.json','w'),ensure_ascii=False)
