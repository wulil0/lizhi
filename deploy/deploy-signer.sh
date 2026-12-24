#!/usr/bin/env bash
# 发布签名服务 lizhi-signer（lizhi.wulill.bond 和 lizhi.wulill.cyou 共用）。用法：在项目根目录执行
#   deploy/deploy-signer.sh             试跑 → 备份 → 替换 → 自检，自检失败自动换回旧版
#   deploy/deploy-signer.sh --rollback  换回最近一次备份
#
# 步骤：
# 1. 把 deploy/signer/ 下的脚本和单元传到服务器上新建的临时目录（只有 root 能进），结束时删掉；
# 2. 在 8894 端口用同样的加固配置起一个临时实例，深度健康检查（真去 OBS 读 1 字节），
#    再从清单里挑一首歌签名、做 Range 请求，必须拿到 206；
# 3. 通过后备份旧文件（.bak-<时间>），装新文件，重启，再自检；其中任何一步不成功就恢复备份、重启并自检。手动回滚后也自检。
set -euo pipefail
cd "$(dirname "$0")/.."
SERVER="${LIZHI_SERVER:-root@111.91.21.52}"
KEY="${LIZHI_KEY:-$HOME/.ssh/id_ed25519}"
ssh_() { ssh -i "$KEY" "$SERVER" "$@"; }

# 自检：健康（含 OBS 深度检查）+ 清单里一首歌签名后 Range 读 1 字节
read -r -d '' PROBE <<'PROBE' || true
#!/bin/bash
port=$1
for i in $(seq 1 20); do curl -sf "http://127.0.0.1:$port/api/health" >/dev/null && break; sleep 0.5; done
h=$(curl -s "http://127.0.0.1:$port/api/health?deep=1"); echo "  health: $h"
echo "$h" | grep -q '"ok": true' || exit 1
key=$(curl -s "http://127.0.0.1:$port/api/manifest" | python3 -c 'import json,sys; m=json.load(sys.stdin); t=next(t for a in m["albums"].values() for t in a.get("tracks",[]) if t.get("audio")); a=t["audio"]; print(a if isinstance(a,str) else a.get("flac") or next(iter(a.values())))')
url=$(curl -s "http://127.0.0.1:$port/api/sign?key=$(python3 -c 'import urllib.parse,sys;print(urllib.parse.quote(sys.argv[1]))' "$key")")
code=$(curl -s -o /dev/null -w '%{http_code}' -r 0-0 "$url")
echo "  sign+range: $key → $code"
[ "$code" = 206 ]
PROBE

if [[ "${1:-}" == "--rollback" ]]; then
  ssh_ 'set -e; py=$(ls -1 /usr/local/bin/lizhi-signer.py.bak-* | sort | tail -n1); unit=$(ls -1 /etc/systemd/system/lizhi-signer.service.bak-* | sort | tail -n1)
    cp -p "$py" /usr/local/bin/lizhi-signer.py; cp -p "$unit" /etc/systemd/system/lizhi-signer.service
    systemctl daemon-reload; systemctl restart lizhi-signer; sleep 1; systemctl is-active lizhi-signer; echo "已换回 $py"'
  ssh_ 'bash -s 8893' <<<"$PROBE" || { echo "换回以后自检没通过，去服务器上看 journalctl -u lizhi-signer"; exit 1; }
  exit 0
fi

python3 -m unittest tests/test_signer.py 2>/dev/null || { echo "单元测试没通过，不发布"; exit 1; }
T=$(ssh_ 'mktemp -d /tmp/lizhi-signer.XXXXXXXX')
[[ "$T" == /tmp/lizhi-signer.* ]] || { echo "服务器上没建成临时目录"; exit 1; }
trap 'ssh_ "rm -rf -- $T"' EXIT
scp -q -i "$KEY" deploy/signer/lizhi-signer.py deploy/signer/lizhi-signer.service "$SERVER:$T/"
ssh_ "cat > $T/probe.sh" <<<"$PROBE"

echo "试跑新版本（8894 端口，同样的加固配置）……"
ssh_ "T=$T"'; set -e
  cleanup() { systemctl stop lizhi-signer-test 2>/dev/null || true; rm -f /run/systemd/system/lizhi-signer-test.service /usr/local/lib/lizhi-signer.test.py; systemctl daemon-reload; }
  trap cleanup EXIT   # 试跑成不成功都不留东西
  python3 -m py_compile "$T/lizhi-signer.py"
  install -m 755 "$T/lizhi-signer.py" /usr/local/lib/lizhi-signer.test.py
  sed -e "s#/usr/local/bin/lizhi-signer.py#/usr/local/lib/lizhi-signer.test.py#" -e "s#^Environment=PYTHONDONTWRITEBYTECODE=1#&\nEnvironment=LIZHI_SIGNER_PORT=8894#" \
    "$T/lizhi-signer.service" > /run/systemd/system/lizhi-signer-test.service
  systemctl daemon-reload; systemctl restart lizhi-signer-test
  ok=0; bash "$T/probe.sh" 8894 && ok=1
  journalctl -u lizhi-signer-test -n 6 --no-pager -o cat | sed "s/^/  log: /"
  [ $ok = 1 ] || { echo "试跑没通过，线上没有改动"; exit 1; }'

echo "替换线上版本……"
ssh_ "T=$T"'; set -e; ts=$(date +%Y%m%d-%H%M%S)
  cp -p /usr/local/bin/lizhi-signer.py /usr/local/bin/lizhi-signer.py.bak-$ts
  cp -p /etc/systemd/system/lizhi-signer.service /etc/systemd/system/lizhi-signer.service.bak-$ts
  if install -m 755 "$T/lizhi-signer.py" /usr/local/bin/lizhi-signer.py &&
    install -m 644 "$T/lizhi-signer.service" /etc/systemd/system/lizhi-signer.service &&
    systemctl daemon-reload && systemctl restart lizhi-signer && bash "$T/probe.sh" 8893; then echo "  新版本已上线（备份 .bak-$ts）"
  else
    echo "  没装成或自检没通过，换回旧版"
    cp -p /usr/local/bin/lizhi-signer.py.bak-$ts /usr/local/bin/lizhi-signer.py
    cp -p /etc/systemd/system/lizhi-signer.service.bak-$ts /etc/systemd/system/lizhi-signer.service
    systemctl daemon-reload; systemctl restart lizhi-signer || true
    bash "$T/probe.sh" 8893 && echo "  旧版已恢复正常" || echo "  换回以后自检也没通过，去服务器上看 journalctl -u lizhi-signer"
    exit 1
  fi'

echo "公网核对："
for site in lizhi.wulill.bond lizhi.wulill.cyou; do
  echo "  $site → $(curl -s -o /dev/null -w '%{http_code}' "https://$site/api/manifest") 清单，$(curl -s "https://$site/api/health")"
done
