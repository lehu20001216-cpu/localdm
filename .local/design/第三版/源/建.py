# 源/*.css *.js -> 第三版.html（引用 图/ 前/ 字/）；加 --one 另出 第三版-单文件.html。python -X utf8 源/建.py [--one]
import re,json,sys,base64
from pathlib import Path
from PIL import Image
from fontTools import subset
from fontTools.ttLib import TTFont
S=Path(__file__).resolve().parent;H=S.parent
rd=lambda n:(S/n).read_text(encoding='utf-8')
css,pc,tb,cmpjs,cmpcss,note=map(rd,['屏.css','电脑.js','平板.js','对照.js','对照.css','说明.js'])
js=pc+'\n'+tb
L=H.parent/'第二版/工具/图标/package/icons'
names={x for x in re.findall(r"'([a-z0-9-]+)'",js) if (L/(x+'.svg')).exists()}
def svg(n):
    s=(L/(n+'.svg')).read_text(encoding='utf-8');s=s[s.index('>',s.index('<svg'))+1:s.index('</svg>')];return ''.join(x.strip() for x in s.splitlines())
icons={n:svg(n) for n in sorted(names)}
chars=''.join(sorted(set(js+cmpjs+note+''.join(map(chr,range(32,127)))+'…·')))
F=H/'字';F.mkdir(exist_ok=True)
def font(src,out,chars=chars):
    mark=F/(out+'.txt')
    if mark.exists() and mark.read_text(encoding='utf-8')==chars:return
    o=subset.Options();o.flavor='woff2';o.layout_features=['kern','liga','tnum','vert','vrt2'];f=TTFont(src);s=subset.Subsetter(o);s.populate(text=chars);s.subset(f);f.flavor='woff2';f.save(F/out);mark.write_text(chars,encoding='utf-8')
font('D:/2/dev/dm/apps/pc-ui/src/fonts/NotoSerifSC-variable.woff2','song.woff2');font('C:/Windows/Fonts/NotoSansSC-VF.ttf','hei.woff2')
HW=''.join(sorted(set(re.sub(r'<[^>]*>','',''.join(re.findall(r'const TM=.*',tb)+re.findall(r'class="hw"[^\n]*',tb))))));font('C:/Windows/Fonts/FZSTK.TTF','shou.woff2',HW)
J=lambda x:json.dumps(x,ensure_ascii=False)
W=H/'前/网';W.mkdir(parents=True,exist_ok=True);bef={}
for f in sorted((H/'前').glob('*.png')):
    o=W/(f.stem+'.webp')
    if not o.exists() or o.stat().st_mtime<f.stat().st_mtime:Image.open(f).convert('RGB').save(o,quality=84)
    bef[f.stem]='前/网/'+o.name
skip=set(json.loads(rd('不用.json'))) if (S/'不用.json').exists() else set()
bef={k:v for k,v in bef.items() if k not in skip}
def page(src,bf,fs,fh,fw):
    c=css.replace('FONT_SONG','"%s"'%fs).replace('FONT_HEI','"%s"'%fh).replace('FONT_SHOU','"%s"'%fw)
    return f'<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>LocalDm 第三版，改进前后</title><style>{cmpcss}\n{c}</style></head><body><nav id="nav" aria-label="所有界面"></nav><main id="m"></main><script>const I={J(icons)};{src}\n{js}\n{note}\nconst BEF={J(bf)};\n{cmpjs}</script></body></html>'
(H/'第三版.html').write_text(page("const SRC=n=>'图/'+n+'.webp';",bef,'字/song.woff2','字/hei.woff2','字/shou.woff2'),encoding='utf-8',newline='\n')
if '--one' in sys.argv:
    b=lambda p,m:'data:%s;base64,'%m+base64.b64encode(Path(p).read_bytes()).decode()
    used={p.stem:b(p,'image/webp') for p in (H/'图').glob('*.webp')}
    out=page('const P0='+J(used)+',SRC=n=>P0[n];',{k:b(H/v,'image/webp') for k,v in bef.items()},b(F/'song.woff2','font/woff2'),b(F/'hei.woff2','font/woff2'),b(F/'shou.woff2','font/woff2'))
    (H/'第三版-单文件.html').write_text(out,encoding='utf-8',newline='\n');print('单文件',round(len(out)/1e6,1),'MB')
print('图标',len(icons),'前',len(bef))
