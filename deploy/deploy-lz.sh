#!/usr/bin/env bash
# 发布 lz.wulill.bond。用法：在项目根目录执行
#   deploy/deploy-lz.sh            构建，传到新的发布目录，原子切换过去，再探测线上
#   deploy/deploy-lz.sh --nginx    同上，并上传 nginx 配置、启用站点、检查后重载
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
REL=/var/www/lz-releases
ssh_() { ssh -i "$KEY" "$SERVER" "$@"; }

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
  # 新配置检查不过就换回旧的，不留下一份会让下次重载失败的配置
  scp -i "$KEY" deploy/lz.wulill.bond.nginx.conf "$SERVER:/etc/nginx/sites-available/lz.wulill.bond.new"
  ssh_ 'set -e; cd /etc/nginx/sites-available
    [ -f lz.wulill.bond ] && cp -p lz.wulill.bond lz.wulill.bond.prev
    mv lz.wulill.bond.new lz.wulill.bond
    ln -sf /etc/nginx/sites-available/lz.wulill.bond /etc/nginx/sites-enabled/lz.wulill.bond
    if nginx -t; then systemctl reload nginx; else [ -f lz.wulill.bond.prev ] && mv lz.wulill.bond.prev lz.wulill.bond; echo "nginx 配置检查没通过，已换回旧配置"; exit 1; fi'
fi

# 探测：首页和它引用的每个资源都是 200 且类型对；不存在的文件是 404
echo "探测线上……"
fail=0
check() { # 地址 期望状态 期望类型前缀
  local got; got=$(curl -s -o /dev/null -w '%{http_code} %{content_type}' "https://lz.wulill.bond$1")
  if [[ "$got" == "$2 $3"* ]]; then echo "  ✓ $1 → $got"; else echo "  ✗ $1 → $got（应为 $2 $3）"; fail=1; fi
}
check / 200 text/html
for f in $(grep -oE '/[a-z/]+\.[0-9a-f]{8}\.(css|js)' dist-lz/index.html); do
  [[ "$f" == *.css ]] && check "$f" 200 text/css || check "$f" 200 application/javascript
done
check /assets/covers/400/2014-1701.webp 200 image/webp
check /api/manifest 200 ""
check /no-such-page 404 text/html
check /assets/covers/400/no-such-cover.webp 404 text/html
[[ $fail == 0 ]] && echo "已部署：https://lz.wulill.bond（${NEW}）" || { echo "探测有失败项，需要时用 deploy/deploy-lz.sh --rollback 回滚"; exit 1; }
