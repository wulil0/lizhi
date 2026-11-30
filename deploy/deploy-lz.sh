#!/usr/bin/env bash
# 构建并把 dist-lz/ 同步到服务器 /var/www/lz（lz.wulill.bond）。用法：在项目根目录执行 deploy/deploy-lz.sh
# 加 --nginx 时顺带上传 nginx 配置、启用站点并重载（第一次部署或改了 deploy/lz.wulill.bond.nginx.conf 时用）。
set -euo pipefail
cd "$(dirname "$0")/.."
SERVER="${LIZHI_SERVER:-root@111.91.21.52}"
KEY="${LIZHI_KEY:-$HOME/.ssh/id_ed25519}"
node scripts/build-lz.js
ssh -i "$KEY" "$SERVER" 'mkdir -p /var/www/lz'
rsync -az --delete -e "ssh -i $KEY" dist-lz/ "$SERVER:/var/www/lz/"
ssh -i "$KEY" "$SERVER" 'chown -R www-data:www-data /var/www/lz'
if [[ "${1:-}" == "--nginx" ]]; then
  scp -i "$KEY" deploy/lz.wulill.bond.nginx.conf "$SERVER:/etc/nginx/sites-available/lz.wulill.bond"
  ssh -i "$KEY" "$SERVER" 'ln -sf /etc/nginx/sites-available/lz.wulill.bond /etc/nginx/sites-enabled/lz.wulill.bond && nginx -t && systemctl reload nginx'
fi
echo "已部署：https://lz.wulill.bond"
