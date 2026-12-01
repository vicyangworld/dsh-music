# spotify-sync（插件内置版）

把 Spotify 账号的「喜欢的歌曲」（Liked Songs）增量同步到本地 `~/Music/spotify-liked/`（m4a，带封面与标签），供 dsh-music 的「我喜欢」入库流程使用。
和用户机器上可能已有的技能版 `~/.agents/skills/spotify-sync/scripts/sync.py` **完全兼容**：同一把锁、同一份 `manifest.json`、同一个输出目录，两版可以互换。

## 文件

| 文件 | 作用 |
| --- | --- |
| `sync.py` | 同步主程序：刷新 token → 拉全部 Liked Songs → 按 uri 增量下载新歌（YouTube Music 音源 itag 140，ffmpeg 原流拷贝） |
| `auth.py` | 一次性授权（Authorization Code + PKCE）：浏览器登录 → 本机回调 → 保存 `refresh_token`（0600，scope 仅 `user-library-read`） |

## 依赖

- python3 ≥ 3.8（只用标准库）
- [yt-dlp](https://github.com/yt-dlp/yt-dlp)（`pip install -U yt-dlp` / `brew install yt-dlp`）；YouTube 的 JS 挑战还需要 **deno**（`brew install deno` / `sudo apt install deno`）
- ffmpeg / ffprobe（`brew install ffmpeg` / `sudo apt install ffmpeg`）

工具查找顺序：环境变量（`SPOTIFY_SYNC_YTDLP` / `SPOTIFY_SYNC_FFMPEG` / `SPOTIFY_SYNC_FFPROBE`）→ `config.json`（`yt_dlp` / `ffmpeg` / `ffprobe`）→ `PATH` → `~/.local/bin`、`/opt/homebrew/bin`、`/usr/local/bin`、`/usr/bin`、`~/.cargo/bin`、`/snap/bin` → `python3 -m yt_dlp`（仅 yt-dlp）。
桌面应用启动的进程 PATH 往往很短，所以不能只依赖 PATH；`--check` 可以看实际解析到了哪里。

## 用法

```bash
python3 -I sync.py --check        # 检查依赖与凭据文件是否就位（一行 JSON，不联网）
python3 -I auth.py                # 首次：授权（自动开浏览器；加 --no-browser 只打印链接）
python3 -I sync.py --status       # 只读：云端/本地/缺失/上次同步
python3 -I sync.py                # 同步 + 下载新增
python3 -I sync.py --no-download  # 只刷新 manifest
```

退出码：`0` 成功 · `2` 依赖缺失（会打印安装提示）· `3` 撞锁（上一轮还在跑，锁龄 1 小时内不抢）· `4` 授权失效或缺失（重新跑 `auth.py`）· `1` 其他异常。

## 首次授权

1. 在 [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard) 免费新建一个 App，Redirect URI 填 `http://127.0.0.1:8888/callback`。
2. 把 Client ID 写进 `~/.config/spotify-sync/config.json` 的 `"client_id"`（或环境变量 `SPOTIFY_CLIENT_ID`，或 `auth.py --client-id XXX`）。
3. 运行 `auth.py`，在浏览器里登录并同意「读取你的曲库」。
4. 成功后 `client_id` / `redirect_uri` 会写回 `config.json`，`sync.py` 刷新 token 时用同一个 client_id。

不填 client_id 时沿用公开的 Exportify client_id（`9950ac751e34487dbbe027c4fd7f8e99`）；它的 redirect URI 由该应用所有者登记，不保证能回到本机，所以推荐用自己的 App。
插件设置页的「完成 Spotify 授权」按钮会直接跑这套流程（`--no-browser`，由页面打开授权链接）。

## 配置 `~/.config/spotify-sync/config.json`（全部可省略）

```json
{
  "client_id": "…",
  "redirect_uri": "http://127.0.0.1:8888/callback",
  "yt_dlp": "/opt/homebrew/bin/yt-dlp",
  "ffmpeg": "/opt/homebrew/bin/ffmpeg",
  "ffprobe": "/opt/homebrew/bin/ffprobe",
  "workers": 3
}
```

环境变量：`SPOTIFY_SYNC_CONFIG_DIR`（默认 `~/.config/spotify-sync`）、`SPOTIFY_SYNC_OUT`（默认 `~/Music/spotify-liked`）、`SPOTIFY_SYNC_WORKERS`（默认 3，1–6）。

## 红线

- 不并发跑多条管线：`sync.lock` 存在且锁龄 < 1 小时直接退出（exit 3）；推荐下载与 Spotify 同步共用这把锁。
- 不查看 / 移动 / 删除 `~/.config/spotify-sync/refresh_token`；`sync.py` 只在刷新时把它交给 Spotify，Spotify 轮换时原位续写，`auth.py` 只在授权成功时写入。
- 音源上限为 YouTube Music（~128k AAC）；不引入其他音源。
- Spotify 取消喜欢不会删除本地文件，只在输出里报「移除 N」。
- 单曲结果 `OK / SKIP / MISMATCH / FAIL`；FAIL 清单同时写到 `~/Music/spotify-liked/errors.log`。大面积 403 多为 yt-dlp 过旧，升级后重跑即可。
