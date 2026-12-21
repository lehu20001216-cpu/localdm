# 拼一张印样：python -X utf8 拼.py <图目录> <输出> <列数> <每张宽> 编号...
import sys
from pathlib import Path
from PIL import Image,ImageDraw,ImageFont
d,o,c,w=Path(sys.argv[1]),sys.argv[2],int(sys.argv[3]),int(sys.argv[4]);ids=[x for x in sys.argv[5:] if (d/(x+'.png')).exists()]
f=ImageFont.truetype('C:/Windows/Fonts/msyh.ttc',15);r=[]
for x in ids:
    m=Image.open(d/(x+'.png')).convert('RGB');r.append(m.resize((w,round(m.height*w/m.width)),Image.LANCZOS))
h=max(m.height for m in r);s=Image.new('RGB',(c*(w+10),-(-len(r)//c)*(h+28)),'#555');g=ImageDraw.Draw(s)
for k,m in enumerate(r):
    x,y=k%c*(w+10),k//c*(h+28);s.paste(m,(x,y+24));g.text((x+4,y+2),ids[k],fill='white',font=f)
s.save(o)
