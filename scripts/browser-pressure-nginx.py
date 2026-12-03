#!/usr/bin/env python3
"""Measure connection-slot exhaustion separately from Metis/Node memory."""
import asyncio
import json
import shutil
import tempfile
import time
from pathlib import Path


async def upstream(reader, writer):
    try:
        headers = await reader.readuntil(b"\r\n\r\n")
        if b"upgrade: websocket" in headers.lower():
            writer.write(b"HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n")
            await writer.drain()
            await reader.read()
        else:
            writer.write(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nOK")
            await writer.drain()
    except (OSError, EOFError):
        pass
    finally:
        writer.close()
        await writer.wait_closed()


async def probe(server_port, upstream_port, limit, requested=150):
    with tempfile.TemporaryDirectory(prefix="metis-ingress-probe-") as root:
        config = Path(root) / "nginx.conf"
        config.write_text(f"""worker_processes 1;
pid {root}/test.pid;
error_log {root}/error.log notice;
events {{ worker_connections {limit}; }}
http {{
    access_log off;
    server {{
        listen 127.0.0.1:{server_port};
        location / {{
            proxy_pass http://127.0.0.1:{upstream_port};
            proxy_http_version 1.1;
            proxy_set_header Upgrade $http_upgrade;
            proxy_set_header Connection $http_connection;
        }}
    }}
}}
""")
        nginx = await asyncio.create_subprocess_exec(shutil.which("nginx") or "/usr/sbin/nginx",
          "-p", root, "-c", str(config), "-g", "daemon off;",
          stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.PIPE)
        clients = []

        async def hit(upgrade):
            writer = None
            try:
                reader, writer = await asyncio.wait_for(asyncio.open_connection("127.0.0.1", server_port), 1)
                flag = b"Upgrade: websocket\r\nConnection: Upgrade\r\n" if upgrade else b"Connection: close\r\n"
                writer.write(b"GET / HTTP/1.1\r\nHost: fixture.invalid\r\n"+flag+b"\r\n")
                await writer.drain()
                headers = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), .5)
                status = int(headers.split()[1])
                if status == 101:
                    clients.append(writer)
                    writer = None
                return status
            except (OSError, EOFError, asyncio.TimeoutError):
                return 0
            finally:
                if writer:
                    writer.close()
                    await writer.wait_closed()

        try:
            for _ in range(50):
                if await hit(False) == 200:
                    break
                await asyncio.sleep(.05)
            else:
                detail = ""
                if nginx.returncode is not None:
                    _, stderr = await nginx.communicate()
                    detail = stderr.decode(errors="replace").strip()
                raise RuntimeError("The isolated nginx did not come up: " + detail)
            attempts = [await hit(True) for _ in range(requested)]
            health = []
            for _ in range(20):
                start = time.monotonic()
                health.append((await hit(False), (time.monotonic() - start) * 1000))
            error_log = (Path(root) / "error.log").read_text()
            return dict(worker_connections=limit, wanted_upgrades=requested, live_upgrades=attempts.count(101),
                        health_200=sum(status == 200 for status,_ in health),
                        health_total=len(health), health_ms_p95=round(sorted(t for _,t in health)[18],1),
                        limit_errors=error_log.count("worker_connections are not enough"))
        finally:
            for writer in clients:
                writer.close()
            if nginx.returncode is None:
                nginx.terminate()
            try:
                await asyncio.wait_for(nginx.communicate(), 5)
            except asyncio.TimeoutError:
                nginx.kill()
                await nginx.communicate()


async def main():
    # The proxy binds two dedicated high loopback ports; no production traffic.
    async with await asyncio.start_server(upstream, "127.0.0.1", 39186):
        reports = [await probe(39185, 39186, limit) for limit in (256, 768)]
        print(json.dumps(reports, indent=2))


if __name__ == "__main__":
    asyncio.run(main())
