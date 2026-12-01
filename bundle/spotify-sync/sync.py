#!/usr/bin/env python3
"""Spotify 收藏歌曲同步（dsh-music 插件内置版）：刷新 token → 拉全部 Liked Songs → 更新 manifest → 增量下载。

用法:
  sync.py                    # 同步 + 增量下载新歌
  sync.py --no-download      # 只更新 manifest.json，不下载
  sync.py --status           # 只读查看状态(云端数/本地数/缺失/上次同步)
  sync.py --check            # 只检查依赖(yt-dlp/ffmpeg/ffprobe)与凭据文件是否就位，输出一行 JSON，不联网

凭据: refresh_token 在 ~/.config/spotify-sync/refresh_token(600，scope 仅 user-library-read)，由 auth.py 写入；
      本脚本只在刷新时把它交给 Spotify，绝不打印。
输出: ~/Music/spotify-liked/(m4a，带封面标签)；manifest.json / errors.log 同目录。
依赖: python3 ≥ 3.8、yt-dlp(YouTube 需要 deno 解 JS 挑战)、ffmpeg / ffprobe。

与「技能版」(~/.agents/skills/spotify-sync/scripts/sync.py) 完全兼容：同一份锁、同一份 manifest、同一目录；
区别只是工具路径不再写死——按 config.json / 环境变量 / PATH / 常见目录 逐级查找，换机器不用改代码。
配置文件 ~/.config/spotify-sync/config.json(均可省略):
  { "yt_dlp": "...", "ffmpeg": "...", "ffprobe": "...", "out_dir": "...", "workers": 3,
    "client_id": "...", "redirect_uri": "http://127.0.0.1:8888/callback" }
退出码: 0 成功 · 2 用法/依赖缺失 · 3 撞锁(上一轮还在跑) · 4 授权失效(需重新 auth.py) · 1 其他异常
"""
import base64, hashlib, json, os, re, shutil, subprocess, sys, tempfile, time
import urllib.parse, urllib.request, urllib.error
from concurrent.futures import ThreadPoolExecutor, as_completed

CLIENT_ID_DEFAULT = "9950ac751e34487dbbe027c4fd7f8e99"  # Exportify 公开 client_id(已注册 saved-tracks 权限)
CFG = os.environ.get("SPOTIFY_SYNC_CONFIG_DIR") or os.path.join(os.path.expanduser("~"), ".config", "spotify-sync")
OUT = os.environ.get("SPOTIFY_SYNC_OUT") or os.path.join(os.path.expanduser("~"), "Music", "spotify-liked")
WORK = os.path.join(tempfile.gettempdir(), "spotify-sync-work")
LOCK = os.path.join(CFG, "sync.lock")
STATE = os.path.join(CFG, "last_sync.json")
TOKEN = os.path.join(CFG, "refresh_token")

NO_DOWNLOAD = "--no-download" in sys.argv
STATUS_ONLY = "--status" in sys.argv
CHECK_ONLY = "--check" in sys.argv

# ---------- 配置 / 依赖探测 ----------
def load_config():
    p = os.path.join(CFG, "config.json")
    try:
        with open(p, encoding="utf-8") as f:
            cfg = json.load(f)
        return cfg if isinstance(cfg, dict) else {}
    except Exception:
        return {}


CFG_JSON = load_config()
CLIENT_ID = os.environ.get("SPOTIFY_CLIENT_ID") or CFG_JSON.get("client_id") or CLIENT_ID_DEFAULT

COMMON_BIN_DIRS = [
    os.path.join(os.path.expanduser("~"), ".local", "bin"),
    "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin",
    os.path.join(os.path.expanduser("~"), ".cargo", "bin"), "/snap/bin",
]


def find_tool(name, env, cfg_key):
    """环境变量 → config.json → PATH → 常见目录；找不到返回 None。"""
    cands = [os.environ.get(env), CFG_JSON.get(cfg_key), shutil.which(name)]
    cands += [os.path.join(d, name) for d in COMMON_BIN_DIRS]
    for c in cands:
        if c and os.path.isfile(c) and os.access(c, os.X_OK):
            return c
    return None


def resolve_tools():
    return {
        "yt-dlp": find_tool("yt-dlp", "SPOTIFY_SYNC_YTDLP", "yt_dlp"),
        "ffmpeg": find_tool("ffmpeg", "SPOTIFY_SYNC_FFMPEG", "ffmpeg"),
        "ffprobe": find_tool("ffprobe", "SPOTIFY_SYNC_FFPROBE", "ffprobe"),
    }


TOOLS = resolve_tools()


def yt_dlp_cmd():
    """yt-dlp 可执行文件；找不到时退回 `python3 -m yt_dlp`（yt-dlp 以模块形式装在系统 site-packages 时仍可用）。"""
    if TOOLS["yt-dlp"]:
        return [TOOLS["yt-dlp"]]
    try:
        import importlib.util
        if importlib.util.find_spec("yt_dlp"):
            return [sys.executable, "-m", "yt_dlp"]
    except Exception:
        pass
    return None


YTDLP = yt_dlp_cmd()
FFMPEG, FFPROBE = TOOLS["ffmpeg"], TOOLS["ffprobe"]
HINTS = {
    "yt-dlp": "pip install -U yt-dlp（YouTube 还需要 deno）；macOS: brew install yt-dlp deno",
    "ffmpeg": "macOS: brew install ffmpeg；Debian/Ubuntu: sudo apt install ffmpeg",
    "ffprobe": "随 ffmpeg 一起安装（brew/apt install ffmpeg）",
}
try:
    WORKERS = max(1, min(6, int(os.environ.get("SPOTIFY_SYNC_WORKERS") or CFG_JSON.get("workers") or 3)))
except ValueError:
    WORKERS = 3


def die(code, msg):
    print(msg, flush=True)
    sys.exit(code)


def check_tools():
    missing = [n for n, p in (("yt-dlp", YTDLP), ("ffmpeg", FFMPEG), ("ffprobe", FFPROBE)) if not p]
    if STATUS_ONLY:
        return True  # --status 不需要工具
    if missing:
        for n in missing:
            print(f"未找到 {n}：{HINTS[n]}（也可在 {CFG}/config.json 或环境变量里指定路径）")
        return False
    return True


def token_ready():
    """凭据文件是否存在且非空——只看大小，不读内容。"""
    try:
        return os.path.isfile(TOKEN) and os.path.getsize(TOKEN) > 0
    except OSError:
        return False


def show_check():
    print(json.dumps({
        "tools": {"yt-dlp": " ".join(YTDLP) if YTDLP else None, "ffmpeg": FFMPEG, "ffprobe": FFPROBE},
        "ready": bool(YTDLP and FFMPEG and FFPROBE), "token": token_ready(),
        "out": OUT, "client_id": CLIENT_ID, "workers": WORKERS,
    }, ensure_ascii=False))
    return 0 if (YTDLP and FFMPEG and FFPROBE) else 2


# ---------- Spotify API ----------
def api(method, url, token, data=None, extra=None):
    headers = {"Content-Type": "application/x-www-form-urlencoded"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if extra:
        headers.update(extra)
    req = urllib.request.Request(url, data=data, method=method, headers=headers)
    return json.load(urllib.request.urlopen(req, timeout=30))


def get_access_token():
    try:
        with open(TOKEN, encoding="utf-8") as f:
            refresh = f.read().strip()
    except OSError:
        die(4, f"未找到授权凭据 {TOKEN}：先运行 auth.py 完成一次 Spotify 授权。")
    data = urllib.parse.urlencode({"grant_type": "refresh_token",
                                   "refresh_token": refresh,
                                   "client_id": CLIENT_ID}).encode()
    try:
        resp = api("POST", "https://accounts.spotify.com/api/token", "", data)  # token 端点不能带空 Bearer 头
    except urllib.error.HTTPError as e:
        body = ""
        try:
            body = e.read().decode("utf-8", "replace")[:200]
        except Exception:
            pass
        if e.code == 400 and "invalid_grant" in body:
            die(4, f"授权已失效（invalid_grant）：{TOKEN} 需重新授权——运行 auth.py。")
        die(1, f"刷新 token 失败 HTTP {e.code}：{body or e.reason}")
    if resp.get("refresh_token"):  # Spotify 可能轮换 refresh token，及时续存
        with open(TOKEN, "w", encoding="utf-8") as f:
            f.write(resp["refresh_token"])
        os.chmod(TOKEN, 0o600)
    return resp["access_token"]


def fetch_liked(token):
    items, offset, limit = [], 0, 50
    while True:
        page = api("GET", f"https://api.spotify.com/v1/me/tracks?limit={limit}&offset={offset}",
                   token, extra={"Accept-Language": "zh-CN,zh;q=0.9"})  # 中文艺名，与本地文件名一致
        items.extend(page["items"])
        if len(items) >= page["total"]:
            break
        offset += limit
    out, seen = [], set()
    for it in items:
        t = it.get("track") or {}
        if not t or t.get("is_local"):
            continue
        key = t.get("uri") or t.get("id")
        if not key or key in seen:
            continue
        seen.add(key)
        album = t.get("album") or {}
        imgs = album.get("images") or [{}]
        entry = {
            "uri": key,
            "title": (t.get("name") or "").strip(),
            "artist": ", ".join(a["name"] for a in t.get("artists", [])),
            "album": (album.get("name") or "").strip(),
            "duration_ms": int(t.get("duration_ms") or 0),
            "cover": imgs[0].get("url", ""),
        }
        # ISRC: 国际标准录音码，下游(dsh-music)用它到 MusicBrainz 精确锁定原版录音；没有就不写这个键
        isrc = (t.get("external_ids") or {}).get("isrc")
        if isrc:
            entry["isrc"] = isrc.strip().upper()
        out.append(entry)
    return out


# ---------- 状态/锁 ----------
def sanitize(name):
    return re.sub(r'[/\\:*?"<>|]', "_", name).strip()[:180]


def expected_names(tracks):
    """manifest 去重后的应有文件名(同名不同专辑只占一份)"""
    names = []
    seen = set()
    for x in tracks:
        n = sanitize(f'{x["artist"]} - {x["title"]}')
        if n not in seen:
            seen.add(n)
            names.append(n)
    return names


def local_files():
    if not os.path.isdir(OUT):
        return set()
    return {f[:-4] for f in os.listdir(OUT) if f.endswith((".m4a", ".opus"))}


def show_status():
    mpath = os.path.join(OUT, "manifest.json")
    tracks = json.load(open(mpath, encoding="utf-8")) if os.path.exists(mpath) else []
    have = local_files()
    missing = [n for n in expected_names(tracks) if n not in have]
    last = {}
    if os.path.exists(STATE):
        last = json.load(open(STATE))
    print(f"云端收藏: {len(tracks)} 首(去重后 {len(expected_names(tracks))})")
    print(f"本地文件: {len(have)} 个 @ {OUT}")
    print(f"缺失: {len(missing)}")
    for n in missing[:10]:
        print(f"  - {n}")
    if len(missing) > 10:
        print(f"  ...(共 {len(missing)})")
    if last:
        print(f"上次同步: {last.get('ts', '?')}  新增 {last.get('added', '?')} / "
              f"OK {last.get('ok', '?')} / FAIL {last.get('fail', '?')}")


def acquire_lock():
    os.makedirs(CFG, mode=0o700, exist_ok=True)  # 从未装过 spotify-sync 的机器：先把目录建好，只碰 sync.lock
    if os.path.exists(LOCK):
        age = time.time() - os.path.getmtime(LOCK)
        if age < 3600:
            print(f"已有同步在运行(锁龄 {int(age)}s)，退出。等上一轮结束后再试。")
            sys.exit(3)
    with open(LOCK, "w", encoding="utf-8") as f:
        f.write(str(os.getpid()))
    os.chmod(LOCK, 0o600)


def release_lock():
    try:
        os.remove(LOCK)
    except OSError:
        pass


# ---------- 增量下载 ----------
def probe_duration(path):
    try:
        r = subprocess.run([FFPROBE, "-v", "error", "-show_entries", "format=duration",
                            "-of", "default=noprint_wrappers:1:nokey=1", path],
                           capture_output=True, text=True, timeout=30)
        return float(r.stdout.strip())
    except Exception:
        return None


def download_cover(url):
    if not url:
        return None
    os.makedirs(os.path.join(WORK, "covers"), exist_ok=True)
    p = os.path.join(WORK, "covers", hashlib.md5(url.encode()).hexdigest() + ".jpg")
    if os.path.exists(p) and os.path.getsize(p) > 1000:
        return p
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "spotify-sync/1.0"})
        with urllib.request.urlopen(req, timeout=20) as resp, open(p, "wb") as f:
            f.write(resp.read())
        return p if os.path.getsize(p) > 1000 else None
    except Exception:
        return None


BAD_WORDS = re.compile(r"cover|karaoke|remix|instrumental|parody|mashup|reaction|sped up|slowed|nightcore|"
                       r"翻唱|伴奏|纯音乐|歌词|卡拉|ktv|live|现场|弹奏|钢琴|吉他", re.I)


def pick_candidate(query, target_s, artist=""):
    """ytsearch5 → 先按 |时长−目标| ≤ 10s 筛出 plausible，再优先「标题/频道带歌手名且无翻唱字样」的，最后才按时长最近。"""
    r = subprocess.run(YTDLP + ["-J", "--flat-playlist", "--no-warnings", f"ytsearch5:{query}"],
                       capture_output=True, text=True, timeout=90)
    try:
        entries = [e for e in json.loads(r.stdout).get("entries", []) if e and e.get("id")]
    except Exception:
        entries = []
    if not entries:
        return None
    artist_tok = [a.strip().lower() for a in re.split(r"[,，/&x×]+", artist) if len(a.strip()) >= 2]

    def has_artist(e):
        text = f"{e.get('title') or ''} {e.get('channel') or ''}".lower()
        return any(tok in text for tok in artist_tok)

    def score(e):
        d = abs(float(e.get("duration") or 0) - target_s)
        plausible = d <= 10
        return (0 if plausible and has_artist(e) and not BAD_WORDS.search(e.get("title") or "") else
                1 if plausible and not BAD_WORDS.search(e.get("title") or "") else
                2 if plausible else 3, d)
    entries.sort(key=score)
    return entries[0]


def process(item):
    q = f'{item["artist"]} - {item["title"]}'
    final = os.path.join(OUT, sanitize(q) + ".m4a")
    target_s = item["duration_ms"] / 1000.0
    if os.path.exists(final) and os.path.getsize(final) > 10000:
        return ("skip", q, "exists")
    try:
        cand = pick_candidate(q, target_s, item["artist"])
        if not cand:
            return ("fail", q, "no search results")
        base = os.path.join(WORK, cand["id"])
        for _ in range(2):
            subprocess.run(YTDLP + ["-f", "140/bestaudio[ext=m4a]/251/bestaudio/best",
                            "--no-playlist", "--no-warnings", "--quiet",
                            "-o", base + ".%(ext)s",
                            f"https://www.youtube.com/watch?v={cand['id']}"], timeout=240)
            got = [f for f in os.listdir(WORK) if f.startswith(cand["id"] + ".") and not f.endswith(".part")]
            if got:
                break
        else:
            return ("fail", q, "download failed")
        src = os.path.join(WORK, got[0])
        d = probe_duration(src)
        if not d:
            return ("fail", q, "downloaded file unreadable")
        cover = download_cover(item["cover"])
        cmd = [FFMPEG, "-y", "-v", "error", "-i", src]
        if cover:
            cmd += ["-i", cover, "-map", "1:v", "-c:v", "mjpeg", "-disposition:v", "attached_pic"]
        cmd += ["-map", "0:a", "-c:a", "copy",
                "-metadata", f"title={item['title']}",
                "-metadata", f"artist={item['artist']}",
                "-metadata", f"album={item['album']}"]
        if src.endswith((".opus", ".webm")):
            final_opus = os.path.join(OUT, sanitize(q) + ".opus")
            subprocess.run(cmd + [final_opus], check=True, timeout=60)
            os.remove(src)
            tag = "ok" if abs(d - target_s) <= 20 else "mismatch"
            return (tag, q, f"opus dur={d:.0f}s target={target_s:.0f}s")
        subprocess.run(cmd + [final], check=True, timeout=60)
        os.remove(src)
        tag = "ok" if abs(d - target_s) <= 20 else "mismatch"
        return (tag, q, f"dur={d:.0f}s target={target_s:.0f}s")
    except subprocess.TimeoutExpired:
        return ("fail", q, "timeout")
    except Exception as e:
        return ("fail", q, repr(e)[:120])


def main():
    if CHECK_ONLY:
        return show_check()
    os.makedirs(OUT, exist_ok=True)
    os.makedirs(WORK, exist_ok=True)
    if STATUS_ONLY:
        show_status()
        return
    if not check_tools():
        sys.exit(2)
    if not token_ready():
        die(4, f"未找到授权凭据 {TOKEN}：先运行 auth.py 完成一次 Spotify 授权。")

    acquire_lock()
    try:
        old = {}
        mpath = os.path.join(OUT, "manifest.json")
        if os.path.exists(mpath):
            old = {x.get("uri") or (x["title"] + "::" + x["artist"]): x
                   for x in json.load(open(mpath, encoding="utf-8"))}

        token = get_access_token()
        tracks = fetch_liked(token)
        with open(mpath, "w", encoding="utf-8") as f:
            json.dump(tracks, f, ensure_ascii=False, indent=1)

        new_keys = {x["uri"] for x in tracks}  # diff 用 uri，语言无关
        added = [x for x in tracks if x["uri"] not in old]
        removed = [k for k in old if k not in new_keys]
        print(f"云端收藏 {len(tracks)} 首 | 新增 {len(added)} | 移除 {len(removed)}")
        for x in added:
            print(f"  + {x['artist']} - {x['title']}")
        for k in removed:
            print(f"  - {k}")

        stats = {"ts": time.strftime("%Y-%m-%d %H:%M:%S"), "cloud": len(tracks),
                 "added": len(added), "removed": len(removed),
                 "ok": 0, "mismatch": 0, "skip": 0, "fail": 0}

        if NO_DOWNLOAD:
            print("--no-download:未执行下载。")
        elif not added:
            print("没有新增歌曲,跳过下载。")
        else:
            errors = []
            with ThreadPoolExecutor(WORKERS) as ex:
                futs = [ex.submit(process, x) for x in added]
                for i, fut in enumerate(as_completed(futs), 1):
                    tag, q, note = fut.result()
                    stats[tag] += 1
                    print(f"[{i}/{len(added)}] {tag.upper():8s} {q}  ({note})", flush=True)
                    if tag == "fail":
                        errors.append(f"{q} :: {note}")
            if errors:
                with open(os.path.join(OUT, "errors.log"), "w", encoding="utf-8") as f:
                    f.write("\n".join(errors))
            print(f"完成 {stats}")
        with open(STATE, "w", encoding="utf-8") as f:
            json.dump(stats, f)
    finally:
        release_lock()


if __name__ == "__main__":
    sys.exit(main())
