#!/usr/bin/env python3
"""Spotify 一次性授权（Authorization Code + PKCE）：浏览器登录 → 本机回调接收 code → 换取并保存 refresh_token。

用法:
  auth.py                       # 默认回调 http://127.0.0.1:8888/callback，自动打开浏览器
  auth.py --port 8888           # 换端口（Spotify 后台登记的 redirect URI 要完全一致）
  auth.py --client-id XXX       # 自己在 developer.spotify.com/dashboard 免费建的应用（推荐）
  auth.py --no-browser          # 不自动开浏览器，只打印授权链接（插件会接手在页面上打开）

准备（只需一次）: 在 Spotify 开发者后台新建应用，Redirect URI 填 http://127.0.0.1:8888/callback，
把 Client ID 写到 ~/.config/spotify-sync/config.json 的 "client_id"（或环境变量 SPOTIFY_CLIENT_ID，或 --client-id）。
不填 client_id 时沿用公开的 Exportify client_id（能否回调取决于该应用登记过的 redirect URI，不保证）。
授权成功后 client_id / redirect_uri 会写回 config.json，sync.py 刷新 token 时用同一个 client_id。

输出协议(供插件解析): 第一行 `AUTH_URL: <url>`；结束行 `AUTH_OK: 已保存 <path>` 或 `AUTH_ERROR: <原因>`
退出码: 0 成功 · 1 失败/超时 · 2 用法错误
红线: refresh_token 只写不读、不打印；文件权限 0600；scope 只申请 user-library-read。
"""
import base64, hashlib, http.server, json, os, secrets, sys, time, urllib.parse, urllib.error, urllib.request, webbrowser

CLIENT_ID_DEFAULT = "9950ac751e34487dbbe027c4fd7f8e99"  # Exportify 公开 client_id
CFG = os.environ.get("SPOTIFY_SYNC_CONFIG_DIR") or os.path.join(os.path.expanduser("~"), ".config", "spotify-sync")
CONFIG_PATH = os.path.join(CFG, "config.json")
TOKEN_PATH = os.path.join(CFG, "refresh_token")
SCOPE_DEFAULT = "user-library-read"
TIMEOUT_S = 600


def parse_args(argv):
    opts = {"port": 8888, "client-id": None, "redirect-uri": None, "scope": SCOPE_DEFAULT, "no-browser": False}
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == "--no-browser":
            opts["no-browser"] = True
        elif a in ("--port", "--client-id", "--redirect-uri", "--scope"):
            if i + 1 >= len(argv):
                print(f"AUTH_ERROR: 参数 {a} 缺少值", flush=True)
                sys.exit(2)
            opts[a[2:]] = argv[i + 1]
            i += 1
        else:
            print(f"AUTH_ERROR: 未知参数 {a}", flush=True)
            sys.exit(2)
        i += 1
    try:
        opts["port"] = int(opts["port"])
    except ValueError:
        print("AUTH_ERROR: --port 必须是整数", flush=True)
        sys.exit(2)
    return opts


def load_config():
    try:
        with open(CONFIG_PATH, encoding="utf-8") as f:
            cfg = json.load(f)
        return cfg if isinstance(cfg, dict) else {}
    except Exception:
        return {}


def save_config(patch):
    os.makedirs(CFG, mode=0o700, exist_ok=True)
    cfg = load_config()
    cfg.update(patch)
    with open(CONFIG_PATH, "w", encoding="utf-8") as f:
        json.dump(cfg, f, ensure_ascii=False, indent=1)


def b64url(b):
    return base64.urlsafe_b64encode(b).decode().rstrip("=")


def main():
    opts = parse_args(sys.argv[1:])
    cfg = load_config()
    client_id = opts["client-id"] or os.environ.get("SPOTIFY_CLIENT_ID") or cfg.get("client_id") or CLIENT_ID_DEFAULT
    redirect_uri = opts["redirect-uri"] or cfg.get("redirect_uri") or f"http://127.0.0.1:{opts['port']}/callback"
    parsed = urllib.parse.urlparse(redirect_uri)
    if parsed.hostname not in ("127.0.0.1", "localhost") or parsed.scheme != "http":
        print(f"AUTH_ERROR: 回调地址必须是本机 http://127.0.0.1:<port>/… 或 http://localhost:<port>/…（当前 {redirect_uri}）", flush=True)
        return 1
    port = parsed.port or opts["port"]
    callback_path = parsed.path or "/callback"

    verifier = b64url(secrets.token_bytes(64))
    challenge = b64url(hashlib.sha256(verifier.encode()).digest())
    state = secrets.token_urlsafe(24)
    auth_url = ("https://accounts.spotify.com/authorize?" + urllib.parse.urlencode({
        "client_id": client_id, "response_type": "code", "redirect_uri": redirect_uri,
        "scope": opts["scope"], "state": state,
        "code_challenge_method": "S256", "code_challenge": challenge,
    }))
    print(f"AUTH_URL: {auth_url}", flush=True)
    if not opts["no-browser"]:
        try:
            webbrowser.open(auth_url)
        except Exception:
            pass

    result = {"code": None, "error": None, "done": False}

    def exchange(code):
        """用授权码换 token；成功则保存 refresh_token(0600) 并把 client_id/redirect_uri 写回 config.json。返回错误文本或 None。"""
        data = urllib.parse.urlencode({
            "grant_type": "authorization_code", "code": code,
            "redirect_uri": redirect_uri, "client_id": client_id, "code_verifier": verifier,
        }).encode()
        req = urllib.request.Request("https://accounts.spotify.com/api/token", data=data, method="POST",
                                     headers={"Content-Type": "application/x-www-form-urlencoded"})
        try:
            resp = json.load(urllib.request.urlopen(req, timeout=30))
        except urllib.error.HTTPError as e:
            body = ""
            try:
                body = e.read().decode("utf-8", "replace")[:300]
            except Exception:
                pass
            return (f"换取 token 失败 HTTP {e.code}：{body or e.reason}"
                    "（常见原因：redirect URI 与 Spotify 后台登记的不一致，或 client_id 不对）")
        except Exception as e:
            return f"请求 Spotify 失败：{e!r}"[:200]
        refresh = resp.get("refresh_token")
        if not refresh:
            return "Spotify 没有返回 refresh_token"
        try:
            os.makedirs(CFG, mode=0o700, exist_ok=True)
            with open(TOKEN_PATH, "w", encoding="utf-8") as f:
                f.write(refresh)
            os.chmod(TOKEN_PATH, 0o600)
            save_config({"client_id": client_id, "redirect_uri": redirect_uri})
        except OSError as e:
            return f"保存凭据失败：{e!r}"[:200]
        return None

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *args):  # 不往 stderr 刷访问日志
            pass

        def reply(self, status, title, detail):
            body = (f"<!doctype html><meta charset=utf-8><title>Spotify 授权</title>"
                    f"<body style=\"font-family:-apple-system,system-ui,sans-serif;padding:40px;color:#eee;background:#121212\">"
                    f"<h2>{title}</h2><p style=\"max-width:560px\">{detail}</p></body>").encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            u = urllib.parse.urlparse(self.path)
            if u.path != callback_path:
                return self.reply(404, "未找到", "这不是授权回调地址。")
            q = urllib.parse.parse_qs(u.query)
            if q.get("state", [""])[0] != state:
                return self.reply(200, "❌ 授权未完成", "state 不匹配（不是这次授权的回调），请在原页面重试。")
            if "error" in q:
                result["error"] = f"Spotify 返回错误：{q.get('error_description', q['error'])[0]}"
                result["done"] = True
                return self.reply(200, "❌ 授权未完成", result["error"])
            code = q.get("code", [None])[0]
            if not code:
                return self.reply(200, "❌ 授权未完成", "没拿到授权码")
            err = exchange(code)
            if err:
                result["error"] = err
                result["done"] = True
                return self.reply(200, "❌ 授权未完成", err)
            result["code"] = code
            result["done"] = True
            return self.reply(200, "✅ 授权完成", "可以关闭此页，回到 DeepSeek Harness 点「重新检测」。")

    try:
        server = http.server.HTTPServer(("127.0.0.1", port), Handler)
    except OSError as e:
        print(f"AUTH_ERROR: 无法监听本机端口 {port}（{e}）；用 --port 换一个，并同步修改 Spotify 后台的 redirect URI", flush=True)
        return 1
    server.timeout = 1
    deadline = time.time() + TIMEOUT_S
    try:
        while not result["done"]:
            if time.time() > deadline:
                result["error"] = f"等待浏览器回调超时（{TIMEOUT_S}s），请重试"
                break
            server.handle_request()
    finally:
        server.server_close()

    if not result["code"]:
        print(f"AUTH_ERROR: {result['error'] or '没拿到授权码'}", flush=True)
        return 1
    print(f"AUTH_OK: 已保存 {TOKEN_PATH}（scope {opts['scope']}）", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
