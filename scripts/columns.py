"""Keep the gallery pages in public/ from stretching across wide screens: python3 scripts/columns.py
The pages in public/print, space and digital came from the brand's lanes and size themselves by the window (vw). Above a
chosen width each now stops growing: its content is wrapped in .sb-col, centred, and every rule written in vw gets its value
at that width (public/<page>/column.css, written here). The widths put the content near the 1180 px column of the other pages.
The manual has its own column.css, written by hand, since it lays out pages rather than a flowing page."""
import os, re

PUB = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'public')
WIDTH = {'print': 1360, 'space': 1310, 'digital': 1260}   # content ≈ 1180 px after each page's own side margins


def top_rules(css):
    """Top-level rules of a stylesheet (not those inside @media and the like)."""
    out, i, depth, start = [], 0, 0, 0
    while i < len(css):
        c = css[i]
        if c == '{':
            depth += 1
        elif c == '}':
            depth -= 1
            if depth == 0:
                rule = css[start:i + 1].strip()
                if not rule.startswith('@'):
                    out.append(rule)
                start = i + 1
        i += 1
    return out


def column(name, width):
    path = os.path.join(PUB, name, 'index.html')
    s = open(path, encoding='utf-8').read()
    css = ' '.join(re.findall(r'<style[^>]*>(.*?)</style>', s, flags=re.S))
    fixed = [re.sub(r'(\d*\.?\d+)vw', lambda m: f'{float(m.group(1)) * width / 100:.1f}px', r) for r in top_rules(css) if re.search(r'\d(?:\.\d+)?vw', r)]
    open(os.path.join(PUB, name, 'column.css'), 'w', encoding='utf-8').write(
        f'/* Written by scripts/columns.py: above {width} px the page stops growing and stays centred. */\n'
        f'.sb-col{{max-width:{width}px;margin:0 auto}}\n'
        f'@media screen and (min-width:{width + 1}px){{\n' + '\n'.join(fixed) + '\n}\n')
    if 'column.css' not in s:
        s = s.replace('<link rel="stylesheet" href="../site-bar.css">', '<link rel="stylesheet" href="column.css"><link rel="stylesheet" href="../site-bar.css">', 1)
        bar_end = s.index('</nav></div>', s.index('<div class="sb">')) + len('</nav></div>')
        s = s[:bar_end] + '<div class="sb-col">' + s[bar_end:]
        s = s.replace('</body>', '</div></body>', 1)
        open(path, 'w', encoding='utf-8').write(s)
    print(name, width, len(fixed), 'rules fixed')


if __name__ == '__main__':
    for name, width in WIDTH.items():
        column(name, width)
