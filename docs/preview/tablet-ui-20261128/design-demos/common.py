# 三个方向共用：图标、字体、令牌、原件图。生成 dir-*.html。
ICONS = {
 'pen': '<path d="M4 20l4-1 11-11-3-3L5 16z"/>',
 'hl': '<path d="M9 11l-4 4v4h4l4-4M9 11l6-6 4 4-6 6M9 11l4 4"/>',
 'eraser': '<path d="M7 21h10M5 15l9-9 5 5-7 7H8z"/>',
 'undo': '<path d="M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3"/>',
 'redo': '<path d="M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3"/>',
 'trash': '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
 'note': '<path d="M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5"/>',
 'set': '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
 'full': '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>',
 'hide': '<path d="M3 3l18 18M10.6 6.1A10 10 0 0 1 21 12a14 14 0 0 1-2.2 3M6.6 6.6A14 14 0 0 0 3 12s3.5 7 9 7a9 9 0 0 0 4.4-1.1"/>',
 'mic': '<rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
 'hand': '<path d="M7 11V6a1.5 1.5 0 0 1 3 0v4M10 10V4.5a1.5 1.5 0 0 1 3 0V10M13 10V5.5a1.5 1.5 0 0 1 3 0V12M16 9.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-1a6 6 0 0 1-5-2.7L4.5 14a1.5 1.5 0 0 1 2.5-1.7L7 12"/>',
 'send': '<path d="M4 12l16-8-6 16-2-7z"/>',
 'stop': '<rect x="6" y="6" width="12" height="12" rx="2"/>',
 'flip': '<path d="M12 3v18M8 7H4v10h4M16 7h4v10h-4"/>',
 'zoom': '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5M11 8v6M8 11h6"/>',
 'check': '<path d="M5 12l5 5 9-10"/>',
 'pdf': '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>',
 'off': '<path d="M3 3l18 18M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 5-2.7M2 9a15 15 0 0 1 4.4-2.6M19 13a10 10 0 0 0-2-1.4M22 9a15 15 0 0 0-8-3.9"/>',
 'seal': '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
 'book': '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 19V5"/>',
 'cards': '<rect x="3" y="7" width="13" height="14" rx="2"/><path d="M8 3h11a2 2 0 0 1 2 2v11"/>',
 'chat': '<path d="M4 5h16v11H9l-5 4z"/>',
 'manual': '<path d="M12 6c-2-2-6-2-8-1v14c2-1 6-1 8 1 2-2 6-2 8-1V5c-2-1-6-1-8 1zM12 6v14"/>',
 'draft': '<path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4"/>',
 'play': '<path d="M7 4l12 8-12 8z"/>',
 'next': '<path d="M5 4l10 8-10 8zM19 5v14"/>',
 'back': '<path d="M19 4L9 12l10 8zM5 5v14"/>',
 'pause': '<path d="M8 5v14M16 5v14"/>',
 'reveal': '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
 'restart': '<path d="M4 4v6h6M20 12a8 8 0 1 1-2.3-5.7L4 10"/>',
 'swap': '<path d="M7 4L3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7"/>',
 'vote': '<path d="M4 12l3 3 6-7M14 15h6M14 9h6"/>',
 'x': '<path d="M6 6l12 12M18 6L6 18"/>',
 'skip': '<path d="M5 5l10 7-10 7zM18 5v14"/>',
 'all': '<circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M3 20a6 6 0 0 1 12 0M15 20a5 5 0 0 1 7 0"/>',
}
def ic(n, s=20): return f'<svg class="i" width="{s}" height="{s}" viewBox="0 0 24 24">{ICONS[n]}</svg>'
HEAD = '''<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>{title}</title>
<link href="https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@400;500;700;900&family=ZCOOL+XiaoWei&display=swap" rel="stylesheet">
<link rel="stylesheet" href="ph.css"><style>
.i{{flex:none}}
.cap{{position:absolute;left:0;top:0;z-index:50;background:#000;color:#D9B26F;font:500 12px "Noto Sans SC";padding:4px 10px;border-bottom-right-radius:8px}}
.orig{{filter:var(--orig)}}
{css}</style></head><body>'''
