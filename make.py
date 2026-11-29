# builds the site's index.html from the trainer build, adding app install, sharing and search tags
import re, sys
src = open(sys.argv[1], encoding='utf-8').read()
URL = 'https://shalevghosty.github.io/felt-lab/'
head = f'''<meta name="description" content="Free poker trainer: play No-Limit Hold'em against AI opponents from nits to pros, with preflop charts, Nash push/fold, ICM and a live coach. 8 languages, play money only.">
<meta name="theme-color" content="#0b0e13">
<link rel="manifest" href="manifest.webmanifest">
<link rel="icon" type="image/png" sizes="192x192" href="icons/icon-192.png">
<link rel="apple-touch-icon" href="icons/apple-touch-icon.png">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="FeltLab">
<link rel="canonical" href="{URL}">
<meta property="og:type" content="website">
<meta property="og:title" content="FeltLab Poker Trainer">
<meta property="og:description" content="Play Hold'em against AI players from nits to pros, with a coach at your shoulder. Free, 8 languages.">
<meta property="og:url" content="{URL}">
<meta property="og:image" content="{URL}og.png">
<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
'''
src = src.replace('<meta name="viewport" content="width=device-width,initial-scale=1">', '<meta name="viewport" content="width=device-width,initial-scale=1">\n' + head, 1)
reg = "<script>if('serviceWorker' in navigator&&location.protocol==='https:'&&!window.Capacitor&&location.hostname!=='localhost'){addEventListener('load',()=>{navigator.serviceWorker.register('sw.js').catch(()=>{});});}</script>\n</body>"
i = src.rfind('</body>'); src = src[:i] + reg + src[i+7:]
open('index.html', 'w', encoding='utf-8').write(src)
