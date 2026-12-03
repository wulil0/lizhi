#!/usr/bin/env bash
# 发布 lizhi.wulill.cyou（原 lz.wulill.bond；新域名从外网接通后旧地址整站 301 过来）。用法：在项目根目录执行
#   deploy/deploy-lz.sh            构建，传到新的发布目录，原子切换过去，再探测线上
#   deploy/deploy-lz.sh --nginx    同上，并上传 nginx 配置、启用站点、检查后重载（新域名接通才开旧域名的 301）
#   deploy/deploy-lz.sh --rollback 切回上一个发布目录（不构建、不上传）
#
# 服务器上：/var/www/lz-releases/<发布时间>/ 是每一次发布，/var/www/lz 是指向当前那一次的软链接。
# 切换用“建新软链接 + mv -T 覆盖”，是一次 rename，访客不会看到半套文件。
# 上一版 index.html 引用的指纹文件（app.<hash>.js 等）会硬链接进新目录：发布那一刻还开着旧页面的人，
# 照样拿得到和旧页面配套的脚本。保留最近 5 次发布，更早的删掉。
set -euo pipefail
cd "$(dirname "$0")/.."
SERVER="${LIZHI_SERVER:-root@111.91.21.52}"
KEY="${LIZHI_KEY:-$HOME/.ssh/id_ed25519}"
SITE=lizhi.wulill.cyou   # 新域名
OLD=lz.wulill.bond       # 旧域名：新域名从外网打得开以后整站 301 到新域名，之前照常提供页面
REL=/var/www/lz-releases
ssh_() { ssh -i "$KEY" "$SERVER" "$@"; }
# 新域名从外网（经过 Cloudflare）打得开、返回的就是这个站：首页 200 且标题对
new_live() { curl -s --max-time 15 "https://$SITE/" | grep -q '<title>李志 · 唱片柜</title>'; }

if [[ "${1:-}" == "--rollback" ]]; then
  ssh_ "set -e; cur=\$(readlink -f /var/www/lz); prev=\$(ls -1d $REL/*/ | sed 's#/\$##' | sort | grep -B1 -x \"\$cur\" | head -n1)
    [ -n \"\$prev\" ] && [ \"\$prev\" != \"\$cur\" ] || { echo '没有更早的发布可以回滚'; exit 1; }
    ln -sfn \"\$prev\" /var/www/lz.next && mv -T /var/www/lz.next /var/www/lz && echo \"已回滚到 \$prev\""
  exit 0
fi

node scripts/build-lz.js
TS=$(date +%Y%m%d-%H%M%S)
NEW="$REL/$TS"

# 第一次：把原来的普通目录变成第一个发布，/var/www/lz 换成软链接
ssh_ "set -e; mkdir -p $REL
  if [ -d /var/www/lz ] && [ ! -L /var/www/lz ]; then mv /var/www/lz $REL/00000000-initial && ln -s $REL/00000000-initial /var/www/lz; fi"

CUR=$(ssh_ "readlink -f /var/www/lz 2>/dev/null || true")
rsync -az ${CUR:+--link-dest="$CUR"} -e "ssh -i $KEY" dist-lz/ "$SERVER:$NEW/"

ssh_ "set -e; cd $NEW
  cur='$CUR'
  if [ -n \"\$cur\" ] && [ -f \"\$cur/index.html\" ]; then
    for f in \$(grep -oE '/[a-z/]+\.[0-9a-f]{8}\.(css|js)' \"\$cur/index.html\" | sed 's#^/##'); do
      [ -e \"$NEW/\$f\" ] || { mkdir -p \"\$(dirname \"$NEW/\$f\")\"; cp -al \"\$cur/\$f\" \"$NEW/\$f\"; }
    done
  fi
  chown -R www-data:www-data $NEW
  ln -sfn $NEW /var/www/lz.next && mv -T /var/www/lz.next /var/www/lz
  ls -1d $REL/*/ | sed 's#/\$##' | sort | head -n -5 | while read -r old; do case \"\$old\" in $REL/?*) rm -rf -- \"\$old\";; esac; done"

if [[ "${1:-}" == "--nginx" ]]; then
  # 仓库里的配置是迁移完成后的样子：新域名提供页面，文件末尾一段把旧域名整站 301 过去。
  # 新域名还没从外网接通（比如 Cloudflare 解析还没指到这台服务器）时不能开 301，不然旧域名跟着打不开：
  # 这时去掉末尾那段，让新旧两个域名都直接提供页面（Cloudflare 的 SSL 模式是 Full，不校验源站证书的域名，共用一张证书即可）。
  # 新域名接通后再跑一次 --nginx 就会换成完整配置。
  conf=$(mktemp)
  if new_live; then
    cp deploy/$SITE.nginx.conf "$conf"; echo "新域名已接通：装完整配置，旧域名 $OLD 301 到 https://$SITE"
  else
    awk '/^# 旧地址：整站永久跳到新域名/ { exit } { print }' deploy/$SITE.nginx.conf \
      | sed "s/^    server_name $SITE;/    server_name $SITE $OLD;/" > "$conf"
    echo "新域名从外网还打不开：先不开 301，新旧两个域名都直接提供页面（Cloudflare 接通后再跑一次 --nginx）"
  fi
  # 旧域名原来单独的站点文件停用（留在 sites-available 里备查），现在全部由这一个文件管。检查不过就换回旧配置
  scp -i "$KEY" "$conf" "$SERVER:/etc/nginx/sites-available/$SITE.new"; rm -f "$conf"
  ssh_ "set -e; cd /etc/nginx/sites-available
    [ -f $SITE ] && cp -p $SITE $SITE.prev
    mv $SITE.new $SITE
    ln -sf /etc/nginx/sites-available/$SITE /etc/nginx/sites-enabled/$SITE
    old=\$(readlink /etc/nginx/sites-enabled/$OLD || true); rm -f /etc/nginx/sites-enabled/$OLD
    if nginx -t; then systemctl reload nginx
    else
      if [ -f $SITE.prev ]; then mv $SITE.prev $SITE; else rm -f /etc/nginx/sites-enabled/$SITE; fi
      [ -n \"\$old\" ] && ln -sf \"\$old\" /etc/nginx/sites-enabled/$OLD
      echo 'nginx 配置检查没通过，已换回旧配置'; exit 1
    fi"
fi

# 探测：首页和它引用的每个资源都是 200 且类型对；不存在的文件是 404。
# 新域名从外网打得开就测新域名，还打不开就测旧域名（这时旧域名还在直接提供页面）
echo "探测线上……"
fail=0
if new_live; then HOST=$SITE; else HOST=$OLD; echo "  ! 新域名 https://$SITE 从外网还打不开（Cloudflare 没转到这台服务器），先测旧域名"; fi
check() { # 地址 期望状态 期望类型前缀
  local got; got=$(curl -s -o /dev/null -w '%{http_code} %{content_type}' "https://$HOST$1")
  if [[ "$got" == "$2 $3"* ]]; then echo "  ✓ $HOST$1 → $got"; else echo "  ✗ $HOST$1 → ${got}（应为 $2 $3）"; fail=1; fi
}
check / 200 text/html
for f in $(grep -oE '/[a-z/]+\.[0-9a-f]{8}\.(css|js)' dist-lz/index.html); do
  [[ "$f" == *.css ]] && check "$f" 200 text/css || check "$f" 200 application/javascript
done
check /assets/covers/400/2014-1701.webp 200 image/webp
check /api/manifest 200 ""
check /no-such-page 404 text/html
check /assets/covers/400/no-such-cover.webp 404 text/html
if [[ $HOST == "$SITE" ]]; then
  # 旧域名应整站 301 到新域名，路径和参数原样带上；还是 200 说明完整配置还没装
  got=$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "https://$OLD/assets/x?a=1")
  if [[ "$got" == "301 https://$SITE/assets/x?a=1" ]]; then echo "  ✓ $OLD → $got"
  elif [[ "$got" == 404* || "$got" == 200* ]]; then echo "  ! $OLD 还没跳转（${got}）：跑一次 deploy/deploy-lz.sh --nginx 开启 301"
  else echo "  ✗ $OLD → ${got}（应为 301 到 https://$SITE/assets/x?a=1）"; fail=1; fi
fi
[[ $fail == 0 ]] && echo "已部署：https://${HOST}（${NEW}）" || { echo "探测有失败项，需要时用 deploy/deploy-lz.sh --rollback 回滚"; exit 1; }
