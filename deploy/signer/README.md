# lizhi-signer · 签名服务

lizhi.wulill.bond 和 lizhi.wulill.cyou 共用的小服务：给播放器签发华为云 OBS 的临时音频地址，转发曲目清单。两个站的 nginx 都把 `/api/` 转到 `127.0.0.1:8893`。只用 Python 标准库。

| 文件 | 服务器上的位置 | 用途 |
|---|---|---|
| `lizhi-signer.py` | `/usr/local/bin/lizhi-signer.py` | 服务本身 |
| `lizhi-signer.service` | `/etc/systemd/system/lizhi-signer.service` | systemd 单元（非 root、沙箱） |

## 接口

| 地址 | 返回 |
|---|---|
| `GET /api/manifest` | 曲目清单（OBS 上的 `lizhi-site/manifest.json`），JSON。缓存 60 秒；过期后先返回 24 小时内的旧清单，同时在后台拉新的；拉取失败后隔 15 秒再试 |
| `GET /api/sign?key=<路径>` | 纯文本的签名地址，2 小时有效；同一个 key 1 小时内返回同一条。只允许 `李志/`、`lizhi-mp3/` 开头和 `manifest.json`，其他 403 |
| `GET /api/health` | `{"ok": true, "manifest_age_s": 12, "stale": false, "sign_cache": 37}`；清单不可用时 503 |
| `GET /api/health?deep=1` | 另外用签名地址去 OBS 读 1 字节（结果缓存 30 秒），多一个 `"obs": true/false` |

出错时给访客的只有简短文字（`manifest unavailable`、`internal error`），细节在日志里。

## 怎么工作

- **签名**：OBS 兼容 S3，服务按 AWS SigV4 查询串签名的算法在进程内直接算（虚拟主机寻址、区域 `us-east-1`、只签 `host` 头），和以前用 `rclone link` 生成的地址格式一样，但不再启动外部进程：一次不到 1 毫秒，也不额外占内存。
- **密钥**：读 rclone 配置 `[obs]` 一节的 `access_key_id`、`secret_access_key`、`endpoint`。systemd 用 `LoadCredential` 把 `/root/.config/rclone/rclone.conf` 只读地交给服务，服务读 `$CREDENTIALS_DIRECTORY/rclone.conf`；换了 OBS 密钥只要改 rclone 配置并重启服务。
- **限流**：签名缓存最多 4096 条，过期淘汰；同时处理的请求最多 32 个，满了直接回 503；清单同时只有一个请求去拉。
- **清单更新**：在 OBS 上换了清单以后，过期后的第一个请求拿到的还是旧的，后台刷新完成后的请求才是新的；想马上生效就重启服务。
- **运行身份**：`DynamicUser`，每次启动分配一个临时用户；文件系统只读、看不到 `/home` 和 `/root`、没有特权；内存上限 96M。`systemd-analyze security lizhi-signer` 评分 1.1（OK）。

## 日志

每个请求一行，不记签名地址：

```bash
journalctl -u lizhi-signer -f
```

```text
200 /api/sign key=李志/被禁忌的游戏/黑色信封.flac new 0.5ms
manifest refreshed 77799 bytes in 2075ms
manifest refresh failed after 10003ms: TimeoutError(...)
```

## 发布与回滚

```bash
deploy/deploy-signer.sh
```

先跑单元测试（`tests/test_signer.py`），再把新版本放在 8894 端口、用同样的沙箱试跑：深度健康检查，并从清单里挑一首歌签名、做 Range 请求，必须拿到 206。通过后备份旧文件（`.bak-<时间>`）、替换、重启，再自检一次，其中任何一步不成功都自动换回旧版。最后核对两个站的公网 `/api/health`。

```bash
deploy/deploy-signer.sh --rollback
```

换回最近一次备份，再做同样的自检。2026-12-01 之前以 root 运行、调用 rclone 的旧版本备份在 `/usr/local/bin/lizhi-signer.py.bak-20261201-011756`（单元文件同名后缀）。

## 还没有的

- 告警：服务器上没有通知渠道。`/api/health?deep=1` 可以接到外部监控（返回 503 即异常）。
