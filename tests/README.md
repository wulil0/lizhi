# tests

| 路径 | 用途 |
|---|---|
| `lrc.test.js` | LRC 歌词解析单元测试 |
| `lz-engine.test.js` | lz 播放引擎（`lz/engine.js`）的回归测试：用假的 Audio 和可控延迟的请求复现快速切歌、从某句歌词起播、队列存盘、随机还原、空播放器加歌、失败重试与换格式、签名超时与加载中取消、提前签下一首、多标签页的喜欢合并、下架与重复的歌、本地数据损坏、歌词索引状态、清单格式校验 |
| `test_signer.py` | 签名服务（`deploy/signer/lizhi-signer.py`）的单元测试：用 AWS 文档的公开示例核对签名算法，路径白名单、缓存上限、清单合并请求、过期后先回旧清单再后台刷新、失败冷却、接口与错误不泄露细节、请求数上限 |
| `fixtures/` | 合成的测试数据：几段纯音（不是任何真实歌曲）、测试歌词、曲目清单，目录结构与线上对象存储约定一致 |
| `player-preview.html` | 开发用跳转页：写入播放器测试配置后跳到指定页面，方便本地或无头浏览器截图 |
| `obs_mock_server.py` | 模拟对象存储：静态文件 + CORS + Range，行为接近 OBS |
| `make_obs_root.py` | 用本机的一个专辑文件夹生成模拟对象存储目录（软链接 + manifest.json，不复制、不修改原文件） |

`tests/` 不会部署到服务器。

## 单元测试

```bash
node --test tests/*.test.js
```

```bash
python3 -m unittest tests/test_signer.py
```

## 用合成数据试播放器

本地预览（`python3 -m http.server 8765`）后，打开：

<http://localhost:8765/tests/player-preview.html>

会自动打开唱片页，点《被禁忌的游戏》即可播放。测试数据覆盖：FLAC 优先、仅 FLAC、FLAC 文件缺失时自动退回 MP3、歌词 offset、一行多个时间标签、没有歌词的曲目。

注意：`python3 -m http.server` 不支持 Range 请求，所以这种方式下进度条拖不动。要测拖动进度，用下面的模拟对象存储。

关闭测试配置：<http://localhost:8765/tests/player-preview.html?off=1>

## 用本机曲库试播放器（支持拖动进度）

```bash
python3 tests/make_obs_root.py "<专辑文件夹>" /tmp/obs-root 2004-jinji
```

```bash
python3 tests/obs_mock_server.py /tmp/obs-root 8790
```

然后打开 <http://localhost:8765/tests/player-preview.html?base=http://127.0.0.1:8790/&to=albums.html%232004-jinji>。

本机曲库只在本地使用，不要放进仓库，也不要部署。
