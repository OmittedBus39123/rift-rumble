#!/usr/bin/env python3
"""Rift Rumble server.

Serves the game files and relays online matches between friends.
Run:  python3 server.py          (port 8765)
      python3 server.py 9000     (custom port)
Friends on the same Wi-Fi open the "Network" address it prints.
Uses only the Python standard library.
"""
import asyncio
import base64
import hashlib
import json
import mimetypes
import os
import random
import socket
import string
import sys
from urllib.parse import unquote, urlsplit

ROOT = os.path.dirname(os.path.abspath(__file__))
# port: command line, else the cloud host's PORT setting (Render, Railway, Fly...), else 8765
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get('PORT', 8765))
WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
MAX_PLAYERS = 4
mimetypes.add_type('application/manifest+json', '.webmanifest')

rooms = {}
_next_id = 1


def lan_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(('10.255.255.255', 1))  # no packet is sent
        ip = s.getsockname()[0]
        s.close()
        return ip
    except OSError:
        return '127.0.0.1'


class Client:
    def __init__(self, writer):
        global _next_id
        self.id = _next_id
        _next_id += 1
        self.w = writer
        self.room = None
        self.name = 'Player'
        self.deck = []
        self.lock = asyncio.Lock()

    async def send(self, obj):
        data = json.dumps(obj, separators=(',', ':')).encode()
        n = len(data)
        hdr = bytearray([0x81])
        if n < 126:
            hdr.append(n)
        elif n < 65536:
            hdr.append(126)
            hdr += n.to_bytes(2, 'big')
        else:
            hdr.append(127)
            hdr += n.to_bytes(8, 'big')
        try:
            async with self.lock:
                self.w.write(bytes(hdr) + data)
                await self.w.drain()
        except (ConnectionError, RuntimeError):
            pass


async def read_message(reader):
    """Read one (possibly fragmented) WebSocket message. Returns (opcode, bytes)."""
    parts, first_op = [], None
    while True:
        b1, b2 = await reader.readexactly(2)
        op, fin = b1 & 0x0F, b1 & 0x80
        n = b2 & 0x7F
        if n == 126:
            n = int.from_bytes(await reader.readexactly(2), 'big')
        elif n == 127:
            n = int.from_bytes(await reader.readexactly(8), 'big')
        if n > 2_000_000:
            raise ValueError('frame too large')
        mask = await reader.readexactly(4) if b2 & 0x80 else b'\0\0\0\0'
        data = bytearray(await reader.readexactly(n))
        for i in range(n):
            data[i] ^= mask[i % 4]
        if op >= 8:  # control frame
            return op, bytes(data)
        if first_op is None:
            first_op = op
        parts.append(bytes(data))
        if fin:
            return first_op, b''.join(parts)


def roster(room):
    everyone = [room['host']] + room['clients']
    return {'t': 'roster', 'players': [{'id': c.id, 'name': c.name, 'deck': c.deck, 'host': c is room['host']} for c in everyone]}


async def broadcast(room, obj, skip=None):
    for c in [room['host']] + room['clients']:
        if c is not skip:
            await c.send(obj)


async def on_message(c, msg):
    t = msg.get('t')
    if t == 'ping':
        return await c.send({'t': 'pong'})
    if t == 'create' and not c.room:
        c.name = str(msg.get('name', 'Host'))[:16]
        c.deck = msg.get('deck', [])[:8]
        code = ''.join(random.choice(string.ascii_uppercase) for _ in range(4))
        while code in rooms:
            code = ''.join(random.choice(string.ascii_uppercase) for _ in range(4))
        room = {'code': code, 'host': c, 'clients': [], 'started': False}
        rooms[code] = room
        c.room = room
        await c.send({'t': 'created', 'code': code, 'id': c.id, 'ip': lan_ip(), 'port': PORT})
        await c.send(roster(room))
    elif t == 'join' and not c.room:
        room = rooms.get(str(msg.get('code', '')).upper().strip())
        if not room:
            return await c.send({'t': 'error', 'msg': 'No room with that code.'})
        if room['started']:
            return await c.send({'t': 'error', 'msg': 'That match has already started.'})
        if 1 + len(room['clients']) >= MAX_PLAYERS:
            return await c.send({'t': 'error', 'msg': 'That room is full.'})
        c.name = str(msg.get('name', 'Player'))[:16]
        c.deck = msg.get('deck', [])[:8]
        room['clients'].append(c)
        c.room = room
        await c.send({'t': 'joined', 'code': room['code'], 'id': c.id, 'hostId': room['host'].id})
        await broadcast(room, roster(room))
    elif t == 'relay' and c.room:
        room, to = c.room, msg.get('to')
        out = {'t': 'msg', 'from': c.id, 'msg': msg.get('msg')}
        if c is room['host']:
            targets = room['clients'] if to == 'all' else [x for x in room['clients'] if x.id == to]
        else:
            targets = [room['host']]
        for x in targets:
            await x.send(out)
    elif t == 'start' and c.room and c is c.room['host']:
        c.room['started'] = True
    elif t == 'reopen' and c.room and c is c.room['host']:
        c.room['started'] = False


async def leave(c):
    room = c.room
    if not room:
        return
    c.room = None
    if c is room['host']:
        rooms.pop(room['code'], None)
        for x in room['clients']:
            x.room = None
            await x.send({'t': 'hostleft'})
    else:
        if c in room['clients']:
            room['clients'].remove(c)
        await room['host'].send({'t': 'left', 'id': c.id})
        await broadcast(room, roster(room))


async def serve_ws(reader, writer, headers):
    key = headers.get('sec-websocket-key', '')
    accept = base64.b64encode(hashlib.sha1((key + WS_GUID).encode()).digest()).decode()
    writer.write(('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
                  f'Sec-WebSocket-Accept: {accept}\r\n\r\n').encode())
    await writer.drain()
    c = Client(writer)
    try:
        while True:
            op, data = await read_message(reader)
            if op == 8:
                break
            if op == 9:  # ping -> pong
                writer.write(bytes([0x8A, len(data)]) + data)
                continue
            if op == 1:
                try:
                    msg = json.loads(data.decode())
                except ValueError:
                    continue
                if isinstance(msg, dict):
                    await on_message(c, msg)
    except (asyncio.IncompleteReadError, ConnectionError, ValueError):
        pass
    finally:
        await leave(c)
        writer.close()


def game_version():
    """Hash of every game file. Installed apps re-download the game when it changes."""
    h = hashlib.sha1()
    names = ['index.html', 'sw.js', 'manifest.webmanifest']
    for d in ('js', 'icons'):
        folder = os.path.join(ROOT, d)
        if os.path.isdir(folder):
            names += [os.path.join(d, f) for f in sorted(os.listdir(folder)) if not f.startswith('.')]
    for name in names:
        with open(os.path.join(ROOT, name), 'rb') as f:
            h.update(name.encode() + f.read())
    return h.hexdigest()[:12]


async def serve_file(writer, method, path):
    rel = unquote(urlsplit(path).path)
    if rel in ('', '/'):
        rel = '/index.html'
    full = os.path.normpath(os.path.join(ROOT, rel.lstrip('/')))
    parts = os.path.relpath(full, ROOT).split(os.sep)
    ok = full.startswith(ROOT + os.sep) and not any(p.startswith('.') for p in parts) and os.path.isfile(full)
    if not ok or os.path.basename(full) == 'server.py':
        body = b'Not found'
        writer.write(b'HTTP/1.1 404 Not Found\r\nContent-Length: 9\r\nConnection: close\r\n\r\n' + body)
        return
    with open(full, 'rb') as f:
        body = f.read()
    if full == os.path.join(ROOT, 'sw.js'):
        body = body.replace(b'__VERSION__', game_version().encode())
    ctype = mimetypes.guess_type(full)[0] or 'application/octet-stream'
    if ctype.startswith('text/') or ctype.endswith('javascript'):
        ctype += '; charset=utf-8'
    writer.write((f'HTTP/1.1 200 OK\r\nContent-Type: {ctype}\r\nContent-Length: {len(body)}\r\n'
                  'Cache-Control: no-store\r\nConnection: close\r\n\r\n').encode())
    if method != 'HEAD':
        writer.write(body)


async def handle(reader, writer):
    try:
        first = await asyncio.wait_for(reader.read(1), 10)
        if not first or first == b'\x16':
            # a TLS (https://) handshake: this server only speaks plain http, so hang up
            # right away and the browser falls back to http:// instead of erroring
            return writer.close()
        line = (first + await asyncio.wait_for(reader.readline(), 10)).decode('latin-1').strip()
        if not line:
            return writer.close()
        method, path, *_ = line.split(' ')
        headers = {}
        while True:
            h = (await reader.readline()).decode('latin-1')
            if h in ('\r\n', '\n', ''):
                break
            k, _, v = h.partition(':')
            headers[k.strip().lower()] = v.strip()
        if path.startswith('/ws') and headers.get('upgrade', '').lower() == 'websocket':
            return await serve_ws(reader, writer, headers)
        if path.startswith('/info'):
            body = json.dumps({'ip': lan_ip(), 'port': PORT}).encode()
            writer.write(b'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nCache-Control: no-store\r\n'
                         + f'Content-Length: {len(body)}\r\nConnection: close\r\n\r\n'.encode() + body)
        elif path.startswith('/log') and method == 'POST':
            n = min(int(headers.get('content-length', '0') or 0), 4000)
            body = (await reader.readexactly(n)).decode('utf-8', 'replace') if n else ''
            print('[client log]', body, flush=True)
            writer.write(b'HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n')
        elif method in ('GET', 'HEAD'):
            await serve_file(writer, method, path)
        else:
            writer.write(b'HTTP/1.1 405 Method Not Allowed\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
        await writer.drain()
        writer.close()
    except (ConnectionError, ValueError, asyncio.IncompleteReadError, asyncio.TimeoutError):
        writer.close()


async def main():
    try:
        server = await asyncio.start_server(handle, '0.0.0.0', PORT)
    except OSError as e:
        if e.errno in (48, 98):  # address already in use (macOS / Linux)
            print(f'Rift Rumble is already running on port {PORT}.')
            print(f'  Open http://localhost:{PORT}  (friends: http://{lan_ip()}:{PORT})')
            print(f'  To run a second copy, pick another port: python3 server.py {PORT + 1}')
            return
        raise
    print('Rift Rumble is running!')
    print(f'  On this computer:  http://localhost:{PORT}')
    print(f'  Friends on Wi-Fi:  http://{lan_ip()}:{PORT}')
    print('Press Ctrl+C to stop.')
    async with server:
        await server.serve_forever()


if __name__ == '__main__':
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
