"""真实平台离线专项测试。仅使用临时浏览器配置和明确指定的专用模拟器。"""
import argparse
import functools
import http.server
import pathlib
import subprocess
import tempfile
import threading
import time
import uuid

TABLET = pathlib.Path(__file__).resolve().parents[1]
APP = "fi.localdm.localdm_tablet"


def run(*args):
    subprocess.run(args, cwd=TABLET, check=True)


def web_test(run_id):
    from playwright.sync_api import sync_playwright

    with tempfile.TemporaryDirectory(prefix="localdm-cache-web-") as directory:
        root = pathlib.Path(directory)
        output = root / "build"
        profile = root / "browser"
        run("flutter", "build", "web", "--no-web-resources-cdn",
            "--target=integration_test/offline_cache_web_persistence_test.dart",
            f"--dart-define=CACHE_TEST_RUN={run_id}", f"--output={output}")
        handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(output))
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        origin = f"http://127.0.0.1:{server.server_port}"
        resource_attempts = []

        def route_request(route):
            url = route.request.url
            # 仅允许加载测试应用本身；任何远程资源请求均不允许。
            if url.startswith(("data:", "blob:")) or (url.startswith(origin + "/") and "/tablet/" not in url):
                route.continue_()
            else:
                resource_attempts.append(url)
                route.abort()

        def check(page, expected):
            page.wait_for_function(
                "() => document.body && document.body.hasAttribute('data-localdm-cache-result')",
                timeout=90000)
            result = page.locator("body").get_attribute("data-localdm-cache-result")
            if result != expected:
                raise RuntimeError(f"expected {expected}, got {result}")
            print(result, flush=True)

        try:
            with sync_playwright() as playwright:
                # 持久化 profile：关闭整个浏览器后重新打开同源，而非复用应用实例。
                context = playwright.chromium.launch_persistent_context(str(profile), headless=True,
                    service_workers="block")
                try:
                    page = context.pages[0] if context.pages else context.new_page()
                    page.route("**/*", route_request)
                    page.goto(origin + "/?phase=prepare")
                    check(page, "PREPARE_OK")
                    page.evaluate("history.replaceState(null, '', '/?phase=restore')")
                    page.reload()
                    check(page, "RESTORE_OK")
                finally:
                    context.close()
                context = playwright.chromium.launch_persistent_context(str(profile), headless=True,
                    service_workers="block")
                try:
                    page = context.pages[0] if context.pages else context.new_page()
                    page.route("**/*", route_request)
                    page.goto(origin + "/?phase=restore")
                    check(page, "RESTORE_OK")
                finally:
                    context.close()
                if resource_attempts:
                    raise RuntimeError("unexpected network resources: " + str(resource_attempts))
        finally:
            server.shutdown()
            server.server_close()
            thread.join()
    print("WEB_PERSISTENCE_PASS", flush=True)


def android_test(run_id, serial):
    def adb(*args, check=True):
        return subprocess.run(("adb", "-s", serial, *args), cwd=TABLET,
            check=check, text=True, capture_output=True)

    if not serial.startswith("emulator-") or adb("shell", "getprop", "ro.kernel.qemu").stdout.strip() != "1":
        raise RuntimeError("use a dedicated Android test emulator, never a personal device")
    run("flutter", "build", "apk", "--debug",
        "--target=integration_test/offline_cache_native_persistence_test.dart",
        f"--dart-define=CACHE_TEST_RUN={run_id}")
    apk = TABLET / "build" / "app" / "outputs" / "flutter-apk" / "app-debug.apk"
    adb("install", "-r", str(apk))
    marker = f"LOCALDM_CACHE_TEST {run_id} "

    def wait_marker(expected):
        deadline = time.monotonic() + 90
        while time.monotonic() < deadline:
            lines = adb("logcat", "-d", "-s", "flutter:I").stdout.splitlines()
            results = [line.split(marker, 1)[1] for line in lines if marker in line]
            if any(value.startswith("FAIL:") for value in results):
                raise RuntimeError(str(results))
            if expected in results:
                print(expected, flush=True)
                return
            time.sleep(1)
        raise RuntimeError(f"missing {expected} marker")

    def stop():
        adb("shell", "am", "force-stop", APP)
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            if not adb("shell", "pidof", APP, check=False).stdout.strip():
                return
            time.sleep(0.2)
        raise RuntimeError("application process did not terminate")

    def launch():
        adb("shell", "am", "start", "-W", "-n", APP + "/.MainActivity")
        pid = adb("shell", "pidof", APP).stdout.strip()
        if not pid:
            raise RuntimeError("test application did not start")
        return pid

    try:
        stop()
        first_pid = launch()
        wait_marker("PREPARE_OK")
        stop()
        second_pid = launch()
        if first_pid == second_pid:
            raise RuntimeError("process identity did not change")
        wait_marker("RESTORE_OK")
    finally:
        stop()
    print("NATIVE_PERSISTENCE_PASS", flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("platform", choices=("web", "android"))
    parser.add_argument("--android-serial")
    parser.add_argument("--disposable-emulator", action="store_true",
        help="确认允许在专用模拟器上安装测试入口，不能用于个人平板")
    args = parser.parse_args()
    run_id = uuid.uuid4().hex
    if args.platform == "web":
        web_test(run_id)
    elif args.android_serial and args.disposable_emulator:
        android_test(run_id, args.android_serial)
    else:
        parser.error("android requires --android-serial and --disposable-emulator")


if __name__ == "__main__":
    main()
