"""Edge-TTS 合成与播放。

用法：python edge_speak.py <voice>，待朗读文本从 stdin 读取（UTF-8）。

文本走 stdin 而不是命令行：命令行有长度上限，而且任务管理器能直接看到参数，
公开屏上的口播内容不应当出现在进程列表里。
"""

import ctypes
import os
import sys
import asyncio
import io
import tempfile
import time


import json


def run_worker():
    import edge_tts

    async def worker_main():
        sem = asyncio.Semaphore(4)
        write_lock = asyncio.Lock()

        async def handle_one(req_id, text, voice):
            async with sem:
                try:
                    comm = edge_tts.Communicate(text, voice)
                    buf = bytearray()
                    async for chunk in comm.stream():
                        if chunk["type"] == "audio":
                            buf.extend(chunk["data"])
                    if not buf:
                        payload = {"id": req_id, "ok": False, "error": "empty audio"}
                    else:
                        import base64
                        payload = {
                            "id": req_id,
                            "ok": True,
                            "mp3_base64": base64.b64encode(bytes(buf)).decode("ascii"),
                        }
                except Exception as ex:
                    payload = {"id": req_id, "ok": False, "error": type(ex).__name__}

                line = json.dumps(payload, ensure_ascii=False) + "\n"
                async with write_lock:
                    sys.stdout.buffer.write(line.encode("utf-8"))
                    sys.stdout.buffer.flush()

        loop = asyncio.get_running_loop()
        tasks = set()
        while True:
            raw = await loop.run_in_executor(None, sys.stdin.buffer.readline)
            if not raw:
                break
            line = raw.decode("utf-8", errors="replace").strip()
            if not line:
                continue
            try:
                req = json.loads(line)
            except Exception:
                continue
            req_id = str(req.get("id", ""))
            text = str(req.get("text", ""))
            voice = str(req.get("voice", "zh-CN-YunxiNeural"))
            if not text.strip():
                continue
            task = asyncio.create_task(handle_one(req_id, text, voice))
            tasks.add(task)
            task.add_done_callback(tasks.discard)

        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)

    asyncio.run(worker_main())


def main():
    if len(sys.argv) >= 2 and sys.argv[1] == "--worker":
        run_worker()
        return

    if len(sys.argv) < 2:
        sys.stderr.write("usage: edge_speak.py <voice>  # 文本从 stdin 读取\n")
        sys.exit(2)

    voice = sys.argv[1]
    text = sys.stdin.buffer.read().decode("utf-8", errors="replace")

    if not text.strip():
        sys.exit(0)

    import edge_tts
    import soundfile as sf
    # WinMM MCI can play longer wave files than PlaySound's documented ~100 KB limit.
    # Stop still works by the parent killing this process while the synchronous play waits.

    def cleanup_stale_wavs():
        cutoff = time.time() - 24 * 60 * 60
        temp_dir = tempfile.gettempdir()
        for name in os.listdir(temp_dir):
            if not name.startswith("localdm-edge-") or not name.endswith(".wav"):
                continue
            path = os.path.join(temp_dir, name)
            try:
                if os.path.isfile(path) and os.path.getmtime(path) < cutoff:
                    os.remove(path)
            except OSError:
                pass

    def play_wav(data, sample_rate):
        path = None
        alias = f"localdm_{os.getpid()}"
        winmm = None
        opened = False
        try:
            handle, path = tempfile.mkstemp(prefix="localdm-edge-", suffix=".wav")
            os.close(handle)
            sf.write(path, data, sample_rate, format="WAV", subtype="PCM_16")

            winmm = ctypes.WinDLL("winmm")
            send = winmm.mciSendStringW
            send.argtypes = [ctypes.c_wchar_p, ctypes.c_wchar_p, ctypes.c_uint, ctypes.c_void_p]
            send.restype = ctypes.c_uint

            result = send(f'open "{path}" type waveaudio alias {alias}', None, 0, None)
            if result:
                raise RuntimeError(f"MCI open failed ({result})")
            opened = True

            result = send(f"play {alias} wait", None, 0, None)
            if result:
                raise RuntimeError(f"MCI playback failed ({result})")
        finally:
            if opened and winmm is not None:
                try:
                    winmm.mciSendStringW(f"close {alias}", None, 0, None)
                except Exception:
                    pass
            if path is not None:
                try:
                    os.remove(path)
                except OSError:
                    pass

    async def run():
        comm = edge_tts.Communicate(text, voice)
        buf = bytearray()
        async for chunk in comm.stream():
            if chunk["type"] == "audio":
                buf.extend(chunk["data"])

        if not buf:
            sys.exit(1)

        # float32 而不是默认的 float64：整段旁白的峰值内存直接减半。
        data, fs = sf.read(io.BytesIO(buf), dtype="float32")
        play_wav(data, fs)

    try:
        cleanup_stale_wavs()
        asyncio.run(run())
    except Exception as e:  # noqa: BLE001 - 任何失败都要让上层知道并降级
        sys.stderr.write(str(e))
        sys.exit(1)


if __name__ == "__main__":
    main()
